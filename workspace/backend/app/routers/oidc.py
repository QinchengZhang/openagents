"""Self-hosted OIDC authorization code sign-in, with browser-bound S256 PKCE."""
import base64
import hashlib
import re
import secrets
import time
from datetime import datetime, timezone
from typing import Literal
from urllib.parse import quote_plus, urlencode, urlsplit

import httpx
import jwt
from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.access import get_or_create_user_by_email
from app.config import config
from app.database import get_db
from app.firebase_auth import is_oidc_internal_email, mint_workspace_session
from app.models import OidcIdentity, User
from app.response import ResponseCode, json_response, success_response


router = APIRouter(prefix="/v1/auth/oidc", tags=["Auth"])
_STATE_ISSUER = "openagents-oidc-transaction"


class StartRequest(BaseModel):
    prompt: Literal["login"] | None = None
    code_challenge: str = Field(pattern=r"^[A-Za-z0-9_-]{43}$", min_length=43, max_length=43)


class ExchangeRequest(BaseModel):
    code: str = Field(min_length=1, max_length=4096)
    state: str = Field(min_length=1, max_length=8192)
    code_verifier: str = Field(pattern=r"^[A-Za-z0-9._~-]+$", min_length=43, max_length=128)


def _web_url(value):
    if not isinstance(value, str):
        raise ValueError("Missing OIDC endpoint")
    url = urlsplit(value)
    local_http = url.scheme == "http" and url.hostname in {"localhost", "127.0.0.1", "::1"}
    if not url.hostname or url.username is not None or url.fragment or not (url.scheme == "https" or local_http):
        raise ValueError("Invalid OIDC endpoint")
    return value


def _configured():
    return bool(config.OIDC_ISSUER and config.OIDC_CLIENT_ID and config.OIDC_CLIENT_SECRET
                and config.WORKSPACE_SESSION_SECRET)


def _callback():
    return _web_url(config.FRONTEND_BASE_URL.rstrip("/") + "/auth/oidc/callback")


def _metadata(client):
    issuer = _web_url(config.OIDC_ISSUER)
    response = client.get(issuer.rstrip("/") + "/.well-known/openid-configuration")
    response.raise_for_status()
    document = response.json()
    if not isinstance(document, dict) or document.get("issuer") != issuer:
        raise ValueError("Unexpected issuer in discovery")
    return document


def _unavailable():
    return json_response(ResponseCode.INTERNAL_ERROR, "OIDC sign-in is unavailable", status_code=503)


@router.post("/start")
def start(body: StartRequest):
    if not _configured():
        return _unavailable()
    try:
        callback = _callback()
        with httpx.Client(timeout=8.0) as client:
            endpoint = _web_url(_metadata(client).get("authorization_endpoint"))
    except (httpx.HTTPError, ValueError):
        return _unavailable()

    now = int(time.time())
    nonce = secrets.token_urlsafe(32)
    state = jwt.encode({
        "iss": _STATE_ISSUER, "aud": config.OIDC_CLIENT_ID, "issuer": config.OIDC_ISSUER,
        "nonce": nonce, "challenge": body.code_challenge, "iat": now, "exp": now + 600,
    }, config.WORKSPACE_SESSION_SECRET, algorithm="HS256")
    parameters = {
        "client_id": config.OIDC_CLIENT_ID, "redirect_uri": callback, "response_type": "code",
        "scope": "openid profile email" if config.OIDC_REQUIRE_VERIFIED_EMAIL else "openid profile",
        "state": state, "nonce": nonce,
        "code_challenge": body.code_challenge, "code_challenge_method": "S256",
    }
    if body.prompt is not None:
        parameters["prompt"] = body.prompt
    query = urlencode(parameters)
    separator = "&" if urlsplit(endpoint).query else "?"
    return JSONResponse(success_response({"authorization_url": endpoint + separator + query, "state": state}),
                        headers={"Cache-Control": "no-store"})


def _read_state(body):
    state = jwt.decode(body.state, config.WORKSPACE_SESSION_SECRET, algorithms=["HS256"],
                       issuer=_STATE_ISSUER, audience=config.OIDC_CLIENT_ID,
                       options={"require": ["exp", "iat", "issuer", "challenge", "nonce"]})
    digest = hashlib.sha256(body.code_verifier.encode("ascii")).digest()
    challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")
    if state["issuer"] != config.OIDC_ISSUER or not secrets.compare_digest(challenge, state["challenge"]):
        raise ValueError("Invalid transaction")
    return state


def _id_claims(body, nonce):
    with httpx.Client(timeout=8.0) as client:
        metadata = _metadata(client)
        # RFC 6749 §2.3.1 encodes the two credentials before forming HTTP Basic.
        response = client.post(_web_url(metadata.get("token_endpoint")),
                               auth=(quote_plus(config.OIDC_CLIENT_ID), quote_plus(config.OIDC_CLIENT_SECRET)),
                               data={"grant_type": "authorization_code", "code": body.code,
                                     "redirect_uri": _callback(), "code_verifier": body.code_verifier})
        response.raise_for_status()
        id_token = response.json()["id_token"]
        header = jwt.get_unverified_header(id_token)
        if header.get("alg") != "RS256" or not isinstance(header.get("kid"), str):
            raise ValueError("Unexpected ID token signing method")
        response = client.get(_web_url(metadata.get("jwks_uri")))
        response.raise_for_status()
        keys = [key for key in response.json()["keys"] if isinstance(key, dict) and key.get("kid") == header["kid"]
                and key.get("use", "sig") == "sig" and key.get("kty") == "RSA"
                and key.get("alg", "RS256") == "RS256"]
    if len(keys) != 1:
        raise ValueError("No matching ID token signing key")
    key = jwt.PyJWK.from_dict(keys[0], algorithm="RS256").key
    claims = jwt.decode(id_token, key, algorithms=["RS256"], issuer=config.OIDC_ISSUER,
                        audience=config.OIDC_CLIENT_ID, options={"require": [
                            "exp", "iat", "iss", "aud", "sub", "nonce",
                        ]})
    if claims["iss"] != config.OIDC_ISSUER or claims["nonce"] != nonce:
        raise ValueError("Unverified identity")
    if claims["aud"] not in (config.OIDC_CLIENT_ID, [config.OIDC_CLIENT_ID]):
        raise ValueError("Unexpected ID token audience")
    if "azp" in claims and claims["azp"] != config.OIDC_CLIENT_ID:
        raise ValueError("Unexpected authorized party")
    subject = claims["sub"]
    if not isinstance(subject, str) or not 0 < len(subject) <= 255 or "\0" in subject:
        raise ValueError("Invalid subject")
    if config.OIDC_REQUIRE_VERIFIED_EMAIL:
        email = claims.get("email")
        if claims.get("email_verified") is not True or not isinstance(email, str):
            raise ValueError("Verified email required")
        email = email.strip().lower()
        if (len(email) > 320 or email.endswith("@guest.invalid") or is_oidc_internal_email(email)
                or not re.fullmatch(r"[^@\s\x00-\x1f\x7f]+@[^@\s\x00-\x1f\x7f]+", email)):
            raise ValueError("Invalid email")
        claims["email"] = email
    else:
        # Workspace permissions, invitations and conversations use a local email key.
        # Only the signed issuer/subject may select that key in username-only mode.
        claims.pop("email", None)
        claims.pop("email_verified", None)
    return claims


class IdentityConflict(Exception):
    """A subject or email belongs to another identity."""


def _bind_user(db, claims):
    verified_email = claims.get("email")
    key = (claims["iss"], claims["sub"])
    binding = db.get(OidcIdentity, key)
    if binding is not None:
        user = db.get(User, binding.user_id)
        if verified_email and not is_oidc_internal_email(user.email) and user.email != verified_email:
            raise IdentityConflict
    else:
        # Invitation-only placeholders have no validated identity yet. Never
        # implicitly bind a previously authenticated account by email alone.
        address = verified_email
        if address is None:
            digest = hashlib.sha256("\0".join(key).encode()).hexdigest()
            address = f"{digest}@oidc.invalid"
        user = get_or_create_user_by_email(db, address)
        db.refresh(user, with_for_update=True)
        current = db.scalar(select(OidcIdentity).where(OidcIdentity.user_id == user.id))
        if current:
            if (current.issuer, current.subject) != key:
                raise IdentityConflict
        elif user.last_login_at or user.firebase_uid or user.apple_sub:
            raise IdentityConflict
        else:
            db.add(OidcIdentity(issuer=key[0], subject=key[1], user_id=user.id))
    now = datetime.now(timezone.utc)
    user.last_login_at = now
    if verified_email == user.email:
        user.email_verified_at = user.email_verified_at or now
    if not user.display_name:
        for field in ("name", "preferred_username"):
            value = claims.get(field)
            if isinstance(value, str):
                value = value.replace("\0", "").strip()[:256]
                if value:
                    user.display_name = value
                    break
    db.commit()
    return user


@router.post("/exchange")
def exchange(body: ExchangeRequest, db: Session = Depends(get_db)):
    if not _configured():
        return _unavailable()
    try:
        state = _read_state(body)
        claims = _id_claims(body, state["nonce"])
    except (jwt.PyJWTError, ValueError, TypeError, KeyError):
        return json_response(ResponseCode.UNAUTHORIZED, "OIDC sign-in was rejected; start a new sign-in")
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code in {400, 401, 403}:
            return json_response(ResponseCode.UNAUTHORIZED, "The provider rejected the sign-in")
        return _unavailable()
    except httpx.HTTPError:
        return _unavailable()

    try:
        user = _bind_user(db, claims)
    except (IdentityConflict, IntegrityError):
        db.rollback()
        return json_response(ResponseCode.CONFLICT, "This identity or email is already bound to another account")
    token, exp = mint_workspace_session({
        "user_id": str(user.id), "oidc_issuer": claims["iss"], "oidc_subject": claims["sub"],
        "email": user.email, "display_name": user.display_name, "email_verified": claims.get("email") == user.email,
    })
    return JSONResponse(success_response({
        "session_token": token, "expires_at": datetime.fromtimestamp(exp, tz=timezone.utc).isoformat(),
        "email": user.email, "display_name": user.display_name,
    }), headers={"Cache-Control": "no-store"})
