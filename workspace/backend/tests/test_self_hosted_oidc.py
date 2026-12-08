"""Self-hosted identity verification, account binding and owner claim."""
import base64
import hashlib
import json
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qs, urlsplit

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa

from app import firebase_auth
from app.models import OidcIdentity, User, Workspace, WorkspaceCollaborator, WorkspaceInvite, WorkspaceMembership
from app.routers import oidc
from app.services.hub_auth import acting_authorization


ISSUER = "https://identity.example/realms/workspace"
VERIFIER = "aBc2_" * 10
CHALLENGE = base64.urlsafe_b64encode(hashlib.sha256(VERIFIER.encode()).digest()).rstrip(b"=").decode()


@pytest.fixture
def provider(monkeypatch):
    # Some identity tests re-import config and firebase_auth to check defaults.
    monkeypatch.setattr(firebase_auth, "config", oidc.config)
    for name, value in {
        "OIDC_ISSUER": ISSUER, "OIDC_CLIENT_ID": "workspace", "OIDC_CLIENT_SECRET": "test-client",
        "WORKSPACE_SESSION_SECRET": "test-session-secret-for-workspace-sign-ins",
        "OIDC_REQUIRE_VERIFIED_EMAIL": True,
        "FRONTEND_BASE_URL": "https://workspace.example",
    }.items():
        monkeypatch.setattr(oidc.config, name, value)
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    key = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(private_key.public_key()))
    settings = {"claims": {}, "codes": {}, "issuer": ISSUER}

    def dispatch(request):
        path = request.url.path
        if path.endswith("/.well-known/openid-configuration"):
            return httpx.Response(200, json={
                "issuer": settings["issuer"], "authorization_endpoint": ISSUER + "/auth",
                "token_endpoint": ISSUER + "/token", "jwks_uri": ISSUER + "/keys",
            })
        if path.endswith("/keys"):
            return httpx.Response(200, json={"keys": [{**key, "kid": "local-key", "use": "sig"}]})
        if path.endswith("/token"):
            data = parse_qs(request.content.decode())
            assert data["redirect_uri"] == ["https://workspace.example/auth/oidc/callback"]
            assert data["code_verifier"] == [VERIFIER]
            assert request.headers["Authorization"] == "Basic " + base64.b64encode(b"workspace:test-client").decode()
            nonce = settings["codes"].pop(data["code"][0], None)
            if not nonce:
                return httpx.Response(400, json={"error": "invalid_grant"})
            now = int(time.time())
            claims = {
                "iss": ISSUER, "sub": "subject-1", "aud": "workspace", "nonce": nonce,
                "iat": now, "exp": now + 60, "email": "Owner@example.org",
                "email_verified": True, "name": "My account", **settings["claims"],
            }
            for field in settings.get("omit", []):
                claims.pop(field, None)
            token = jwt.encode(claims, settings.get("signing_key", private_key), algorithm="RS256",
                               headers={"kid": "local-key"})
            return httpx.Response(200, json={"id_token": token})
        raise AssertionError(path)

    real_client = httpx.Client
    monkeypatch.setattr(oidc.httpx, "Client", lambda **kw: real_client(transport=httpx.MockTransport(dispatch), **kw))
    return settings


def start(client, provider):
    resp = client.post("/v1/auth/oidc/start", json={"code_challenge": CHALLENGE})
    assert resp.status_code == 200
    data = resp.json()["data"]
    query = parse_qs(urlsplit(data["authorization_url"]).query)
    assert query["state"] == [data["state"]]
    assert query["response_type"] == ["code"]
    assert query["code_challenge"] == [CHALLENGE]
    assert query["code_challenge_method"] == ["S256"]
    expected_scope = "openid profile email" if oidc.config.OIDC_REQUIRE_VERIFIED_EMAIL else "openid profile"
    assert query["scope"] == [expected_scope]
    provider["codes"]["one-code"] = query["nonce"][0]
    return {"code": "one-code", "state": data["state"], "code_verifier": VERIFIER}


def exchange(client, body):
    return client.post("/v1/auth/oidc/exchange", json=body)


def test_claim_and_renew(client, db, provider):
    workspace = client.post("/v1/workspaces", json={"name": "Existing workspace"}).json()["data"]
    body = start(client, provider)
    session = exchange(client, body)
    assert session.status_code == 200
    assert session.headers["cache-control"] == "no-store"
    assert exchange(client, body).status_code == 401  # IdP consumed the authorization code
    data = session.json()["data"]
    assert (data["email"], data["display_name"]) == ("owner@example.org", "My account")
    renewed = client.post("/v1/auth/session/renew", headers={"Authorization": "Bearer " + data["session_token"]})
    auth = {"Authorization": "Bearer " + renewed.json()["data"]["session_token"]}
    claim = "/v1/workspaces/" + workspace["slug"] + "/claim"
    assert client.post(claim, headers=auth).status_code == 403
    assert client.post(claim, headers={**auth, "X-Workspace-Token": workspace["token"]}).status_code == 200
    binding = db.get(OidcIdentity, (ISSUER, "subject-1"))
    assert db.get(WorkspaceMembership, (workspace["workspaceId"], binding.user_id)).role == "owner"

    provider["claims"].update(sub="subject-2", email="other@example.org")
    other = exchange(client, start(client, provider)).json()["data"]
    assert client.get("/v1/workspaces/" + workspace["slug"],
                      headers={"Authorization": "Bearer " + other["session_token"]}).status_code in (401, 403)


@pytest.mark.parametrize("claims", [
    {"email_verified": False}, {"email_verified": "true"}, {"email": "visitor@guest.invalid"},
    {"email": "spoof@OIDC.INVALID"},
    {"iss": "https://other.example"}, {"aud": "another-client"}, {"nonce": "a-different-login"},
    {"aud": ["workspace", "other"]}, {"aud": ["workspace", "other"], "azp": "workspace"}, {"azp": "other"}, {"exp": 1},
])
def test_invalid_claims_do_not_create_accounts(client, db, provider, claims):
    provider["claims"].update(claims)
    assert exchange(client, start(client, provider)).status_code == 401
    assert db.query(User).count() == 0


def test_untrusted_signing_key(client, provider):
    provider["signing_key"] = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    assert exchange(client, start(client, provider)).status_code == 401


def test_state_is_bound_to_verifier_and_expires(client, provider):
    body = start(client, provider)
    assert exchange(client, {**body, "code_verifier": "x" * 43}).status_code == 401
    assert exchange(client, {**body, "state": "unrelated"}).status_code == 401
    fields = jwt.decode(body["state"], options={"verify_signature": False})
    expired = jwt.encode({**fields, "exp": int(time.time()) - 2}, oidc.config.WORKSPACE_SESSION_SECRET)
    assert exchange(client, {**body, "state": expired}).status_code == 401
    assert list(provider["codes"]) == ["one-code"]


def test_subject_and_email_collisions_fail_closed(client, db, provider):
    first = exchange(client, start(client, provider))
    assert first.status_code == 200
    assert exchange(client, start(client, provider)).status_code == 200
    provider["claims"].update(email="new@example.org")
    assert exchange(client, start(client, provider)).status_code == 409
    provider["claims"].update(sub="different-subject", email="owner@example.org")
    assert exchange(client, start(client, provider)).status_code == 409
    db.add(User(email="existing@example.org", firebase_uid="existing-firebase"))
    db.commit()
    provider["claims"].update(email="existing@example.org")
    assert exchange(client, start(client, provider)).status_code == 409


def test_discovery_issuer_must_match(client, provider):
    provider["issuer"] = "https://another-issuer.example"
    assert client.post("/v1/auth/oidc/start", json={"code_challenge": CHALLENGE}).status_code == 503


def test_oidc_switch_invalidates_old_login_trust(client, provider, monkeypatch):
    with monkeypatch.context() as patch:
        patch.setattr(oidc.config, "OIDC_ISSUER", "")
        old, _ = firebase_auth.mint_workspace_session({"email": "owner@example.org"})
    assert firebase_auth.verify_workspace_session(old) is None
    assert firebase_auth.renew_workspace_session(old) is None
    assert client.post("/v1/auth/session", json={"custom_token": "other-provider"}).status_code == 401


def test_prompt_only_requests_fresh_login_after_explicit_logout(client, provider):
    def authorization_params(**extra):
        response = client.post("/v1/auth/oidc/start", json={"code_challenge": CHALLENGE, **extra})
        assert response.status_code == 200
        return parse_qs(urlsplit(response.json()["data"]["authorization_url"]).query)

    assert "prompt" not in authorization_params()
    assert authorization_params(prompt="login")["prompt"] == ["login"]
    assert client.post("/v1/auth/oidc/start", json={"code_challenge": CHALLENGE, "prompt": "none"}).status_code == 422


def test_deleted_identity_session_cannot_recreate_or_use_reassigned_email(client, db, provider):
    session = exchange(client, start(client, provider)).json()["data"]
    old = {"Authorization": "Bearer " + session["session_token"]}
    user = db.query(User).filter_by(email=session["email"]).one()
    db.delete(user)
    db.commit()

    assert client.get("/v1/account/workspaces", headers=old).status_code == 401
    assert db.query(User).filter_by(email=session["email"]).first() is None
    provider["claims"]["sub"] = "replacement-subject"
    replacement = exchange(client, start(client, provider)).json()["data"]
    current = {"Authorization": "Bearer " + replacement["session_token"]}
    workspace = client.post("/v1/workspaces", json={"name": "Replacement's workspace"}).json()["data"]
    path = "/v1/workspaces/" + workspace["slug"]
    assert client.post(path + "/claim", headers={**current, "X-Workspace-Token": workspace["token"]}).status_code == 200
    assert client.get(path, headers=current).status_code == 200
    assert client.get(path, headers=old).status_code in (401, 403)
    assert client.get("/v1/account/workspaces", headers=old).status_code == 401
    assert client.delete("/v1/account", headers=old).status_code == 401
    assert client.post("/v1/auth/session/renew", headers=old).status_code == 401


def test_username_only_login_claim_and_renew_without_email(client, db, provider, monkeypatch):
    monkeypatch.setattr(oidc.config, "OIDC_REQUIRE_VERIFIED_EMAIL", False)
    provider["omit"] = ["email", "email_verified", "name"]
    provider["claims"]["preferred_username"] = "alice"
    workspace = client.post("/v1/workspaces", json={"name": "Unclaimed workspace"}).json()["data"]
    session = exchange(client, start(client, provider)).json()["data"]
    assert session["display_name"] == "alice"
    assert session["email"].endswith("@oidc.invalid")
    user = db.query(User).filter_by(email=session["email"]).one()
    assert user.email_verified_at is None
    auth = {"Authorization": "Bearer " + session["session_token"]}
    path = "/v1/workspaces/" + workspace["slug"]
    assert client.post(path + "/claim", headers=auth).status_code == 403
    assert client.post(path + "/claim", headers={**auth, "X-Workspace-Token": workspace["token"]}).status_code == 200
    renewed = client.post("/v1/auth/session/renew", headers=auth).json()["data"]["session_token"]
    claims = firebase_auth.verify_identity_claims(renewed)
    assert claims["user_id"] == user.id
    assert claims["email_verified"] is False
    assert client.get(path + "/me", headers={"Authorization": "Bearer " + renewed}).json()["data"]["role"] == "owner"
    hub = client.get(path + "/me", headers={"Authorization": acting_authorization(user)})
    assert hub.json()["data"]["role"] == "owner"

    # New grants via a real email cannot be inherited later, even after switching modes.
    monkeypatch.setattr(oidc.config, "OIDC_REQUIRE_VERIFIED_EMAIL", True)
    assert firebase_auth.verify_workspace_session(renewed) is None
    assert firebase_auth.renew_workspace_session(renewed) is None
    assert exchange(client, start(client, provider)).status_code == 401
    provider["omit"] = []
    strict = exchange(client, start(client, provider)).json()["data"]
    assert strict["email"] == session["email"]
    assert firebase_auth.verify_workspace_session(strict["session_token"])["user_id"] == user.id
    assert db.query(User).one().email_verified_at is None


@pytest.mark.parametrize("provider_verified", [False, True])
def test_username_only_ignores_provider_address_for_permissions(client, db, provider, monkeypatch, provider_verified):
    monkeypatch.setattr(oidc.config, "OIDC_REQUIRE_VERIFIED_EMAIL", False)
    email = "other-person@example.org"
    workspace = client.post("/v1/workspaces", json={"name": "Existing grants"}).json()["data"]
    wid = workspace["workspaceId"]
    db.get(Workspace, wid).creator_email = email
    invited = User(email=email)
    db.add(invited)
    db.flush()
    db.add_all([
        WorkspaceMembership(workspace_id=wid, user_id=invited.id, role="owner"),
        WorkspaceCollaborator(workspace_id=wid, email=email, role="editor"),
        WorkspaceInvite(workspace_id=wid, email=email, token="address-bound-invite",
                        expires_at=datetime.now(timezone.utc) + timedelta(days=1)),
    ])
    db.commit()
    provider["claims"].update(email=email, email_verified=provider_verified)
    signed_in = exchange(client, start(client, provider)).json()["data"]
    auth = {"Authorization": "Bearer " + signed_in["session_token"]}
    identity = db.get(OidcIdentity, (ISSUER, "subject-1"))
    assert identity.user_id != invited.id
    assert db.get(User, identity.user_id).email_verified_at is None
    assert signed_in["email"].endswith("@oidc.invalid")
    path = "/v1/workspaces/" + workspace["slug"]
    assert client.get(path, headers=auth).status_code in (401, 403)
    assert client.post(path + "/claim", headers={**auth, "X-Workspace-Token": workspace["token"]}).status_code == 403
    assert client.post("/v1/invites/address-bound-invite/accept", headers=auth).status_code == 403
    listed = client.get("/v1/account/workspaces", headers=auth).json()["data"]
    assert all(item["workspaceId"] != wid for item in listed)
    assert db.get(WorkspaceMembership, (wid, identity.user_id)) is None
    provider["claims"]["sub"] = "subject-2"
    other = exchange(client, start(client, provider)).json()["data"]
    assert other["email"] != signed_in["email"]


def test_existing_bound_account_survives_switch_to_usernames(client, db, provider, monkeypatch):
    original = exchange(client, start(client, provider)).json()["data"]
    user_id = firebase_auth.verify_workspace_session(original["session_token"])["user_id"]
    monkeypatch.setattr(oidc.config, "OIDC_REQUIRE_VERIFIED_EMAIL", False)
    assert firebase_auth.verify_workspace_session(original["session_token"]) is None
    provider["claims"].update(email="someone-else@example.org", email_verified=False)
    current = exchange(client, start(client, provider)).json()["data"]
    assert current["email"] == original["email"]
    claims = firebase_auth.verify_workspace_session(current["session_token"])
    assert claims["user_id"] == user_id
    assert claims["email_verified"] is False
    assert db.query(User).one().email == original["email"]
