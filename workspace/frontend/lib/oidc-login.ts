import { DESKTOP_AUTH_PATH, pendingDesktopHandoff, sameDesktopHandoff, type DesktopHandoff } from './desktop-handoff';
import { getApiBaseUrl } from './api-base';
import { oidcRequiresFreshLogin, readSessionResponse } from './workspace-session';

const PENDING = 'oa_oidc_pending';

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Keep return paths on this app and out of authentication callbacks. */
export function safeReturnPath(raw: string | null): string {
  if (!raw?.startsWith('/') || raw.startsWith('//') || /[\\\s]/.test(raw)) return '/';
  const target = new URL(raw, window.location.origin);
  if (raw === DESKTOP_AUTH_PATH && pendingDesktopHandoff()) return DESKTOP_AUTH_PATH;
  if (target.origin !== window.location.origin || target.pathname.startsWith('//') ||
      target.pathname === '/login' || target.pathname.startsWith('/auth/')) return '/';
  return target.pathname + target.search + target.hash;
}

export async function beginOidcLogin(approvedDesktop?: DesktopHandoff) {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const response = await fetch(`${getApiBaseUrl()}/v1/auth/oidc/start`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      code_challenge: base64url(new Uint8Array(digest)),
      ...(oidcRequiresFreshLogin() ? { prompt: 'login' } : {}),
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const { data } = await response.json();
  if (!response.ok || !data?.state || !data.authorization_url) throw new Error('OIDC sign-in is unavailable');
  const current = new URL(window.location.href);
  const returnTo = safeReturnPath(current.pathname === '/login'
    ? current.searchParams.get('returnTo') : current.pathname + current.search + current.hash);
  const desktop = returnTo === DESKTOP_AUTH_PATH ? pendingDesktopHandoff() : undefined;
  if (approvedDesktop && !sameDesktopHandoff(approvedDesktop, desktop)) throw new Error('Desktop sign-in request changed');
  sessionStorage.setItem(PENDING, JSON.stringify({ verifier, state: data.state, returnTo, desktop, desktopApproved: !!approvedDesktop }));
  window.location.assign(data.authorization_url);
}

export async function finishOidcLogin(params: URLSearchParams) {
  const raw = sessionStorage.getItem(PENDING);
  const pending = raw ? JSON.parse(raw) : null;
  if (!pending?.state || params.get('state') !== pending.state) throw new Error('Sign-in state mismatch');
  sessionStorage.removeItem(PENDING);
  const code = params.get('code');
  if (!code || params.has('error')) throw new Error('Sign-in was cancelled');
  const response = await fetch(`${getApiBaseUrl()}/v1/auth/oidc/exchange`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, state: pending.state, code_verifier: pending.verifier }),
    signal: AbortSignal.timeout(30_000),
  });
  const session = await readSessionResponse(response);
  if (pending.returnTo === DESKTOP_AUTH_PATH && !sameDesktopHandoff(pending.desktop, pendingDesktopHandoff())) {
    throw new Error('Desktop sign-in request changed or expired');
  }
  return {
    session: { ...session, oidcLoginId: crypto.randomUUID() },
    returnTo: safeReturnPath(pending.returnTo),
    approvedDesktop: pending.returnTo === DESKTOP_AUTH_PATH && pending.desktopApproved === true
      ? pendingDesktopHandoff() : null,
  };
}
