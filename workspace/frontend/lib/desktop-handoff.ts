// Login handoff for the desktop launcher.
//
// The launcher signs people in on this site's own pages, in a view inside the
// app — so the ordinary flow (central login → /auth/callback → back here) is
// what runs, and there is nothing desktop-specific about it except one thing:
// the session has to be one the app can KEEP. A Firebase session lives in the
// page; a workspace session (POST /v1/auth/session) is 30 days, minted
// server-side, and readable by the app that hosts the view. So a sign-in
// recognised as the launcher's takes that exchange first, wherever it happens.
//
// The loopback half below is for the accounts that cannot sign in inside an
// app at all: Google and GitHub refuse to authenticate in an embedded view, so
// those go out to the real browser, which has no way back into the app except
// a port it can post to.
//
// The launcher opens /auth/desktop?port=&state= here. That page is an ordinary
// page on this origin, which matters: the central login treats `returnTo` as
// the destination to land on AFTER it has minted a custom token and bounced
// through /auth/callback, so pointing returnTo at the callback itself skips the
// token entirely. Landing on a normal page keeps the whole flow on the path the
// web app already uses every day.
//
// What travels to the launcher is a workspace session (POST /v1/auth/session):
// 30 days, minted server-side, no Google round-trip — so the desktop app stays
// signed in, mainland China included. A Firebase ID token would not do: it
// lapses in an hour and its refresh token never leaves the browser.

export interface DesktopHandoff {
  port: number;
  state: string;
  protocol?: 'oidc-v1';
}

/** Where the launcher sends people to start a browser sign-in. */
export const DESKTOP_AUTH_PATH = '/auth/desktop';

/**
 * The user agent the desktop app appends to this view's own (see the launcher's
 * workspace-host). Present only inside the app, never in a browser.
 */
const LAUNCHER_UA_TAG = 'OpenAgentsLauncher';

/** Whether this page is running inside the desktop app's own view. */
export function isLauncherView(): boolean {
  return (
    typeof navigator !== 'undefined' && navigator.userAgent.includes(LAUNCHER_UA_TAG)
  );
}

/**
 * Whether the sign-in in progress belongs to the desktop app — either because
 * it is happening inside it, or because it is a browser round trip on its
 * behalf. Both need the session the app can keep.
 */
export function isDesktopSignIn(returnTo: string | null): boolean {
  return isLauncherView() || isDesktopReturn(returnTo);
}

/** Anything above the privileged range; the launcher binds an ephemeral port. */
const MIN_PORT = 1024;
const MAX_PORT = 65535;

/** Read the loopback target out of /auth/desktop's own query. */
export function parseDesktopHandoff(search: string): DesktopHandoff | null {
  const params = new URLSearchParams(search);
  const port = Number(params.get('port'));
  const state = params.get('state');
  if (!Number.isInteger(port) || port < MIN_PORT || port > MAX_PORT) return null;
  if (!state) return null;
  return { port, state };
}

/**
 * Whether a login handoff is on its way back to the desktop app.
 *
 * The callback page asks this: a sign-in bound for the launcher must be
 * exchanged server-side for a workspace session even where Firebase is
 * perfectly reachable, because that is the only credential the app can keep.
 *
 * Same-origin is part of the question, not a detail: this answer decides that
 * the callback may redirect straight to `returnTo`, and a path check alone
 * would take https://elsewhere.example/auth/desktop for our own page.
 */
export function isDesktopReturn(returnTo: string | null): boolean {
  if (!returnTo) return false;
  try {
    const url = new URL(returnTo, window.location.origin);
    return url.origin === window.location.origin && url.pathname === DESKTOP_AUTH_PATH;
  } catch {
    return false;
  }
}

const OIDC_HANDOFF = 'oa_oidc_desktop_handoff';
const HANDOFF_TTL = 5 * 60 * 1000;

function validOidcHandoff(request: DesktopHandoff): boolean {
  return Number.isInteger(request.port) && request.port >= MIN_PORT && request.port <= MAX_PORT
    && typeof request.state === 'string' && /^[A-Za-z0-9_-]{32}$/.test(request.state)
    && (request.protocol === undefined || request.protocol === 'oidc-v1');
}

/** Capture only the launcher's parameters. The browser keeps this state separate
 * from the OIDC state so neither the IdP nor the login URL receives it. */
export function startDesktopHandoff(search: string): DesktopHandoff | null {
  clearDesktopHandoff();
  const params = new URLSearchParams(search);
  if (params.getAll('port').length !== 1 || params.getAll('state').length !== 1 ||
      !/^[0-9]{4,5}$/.test(params.get('port') || '')) return null;
  const protocol = params.get('protocol');
  if (params.getAll('protocol').length > 1 || (protocol !== null && protocol !== 'oidc-v1')) return null;
  const request = parseDesktopHandoff(search);
  if (!request || !validOidcHandoff(request)) return null;
  if (protocol) request.protocol = 'oidc-v1';
  sessionStorage.setItem(OIDC_HANDOFF, JSON.stringify({ ...request, expires: Date.now() + HANDOFF_TTL }));
  return request;
}

export function pendingDesktopHandoff(): DesktopHandoff | null {
  try {
    const data = JSON.parse(sessionStorage.getItem(OIDC_HANDOFF) || 'null');
    if (data && validOidcHandoff(data) && data.expires > Date.now() && data.expires <= Date.now() + HANDOFF_TTL) {
      return { port: data.port, state: data.state, protocol: data.protocol };
    }
  } catch { /* storage is unavailable or stale */ }
  return null;
}

export function sameDesktopHandoff(first?: DesktopHandoff | null, second?: DesktopHandoff | null): boolean {
  return !!first && !!second && first.port === second.port && first.state === second.state && first.protocol === second.protocol;
}

export function clearDesktopHandoff() {
  sessionStorage.removeItem(OIDC_HANDOFF);
}

interface ForwardPayload {
  session: { token: string; email: string; displayName: string | null; expiresAt: number };
}

/** Only hand credentials to the loopback listener. A failed POST must never
 * turn into a navigation carrying the workspace token or follow a redirect. */
export async function forwardToDesktop(
  handoff: DesktopHandoff, payload: ForwardPayload, stillCurrent?: () => boolean,
): Promise<void> {
  if (!Number.isInteger(handoff.port) || handoff.port < MIN_PORT || handoff.port > MAX_PORT || !handoff.state) {
    throw new Error('Invalid desktop sign-in request');
  }
  const url = `http://127.0.0.1:${handoff.port}/desktop-auth`;
  const options: RequestInit = {
    mode: 'cors', cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(10_000),
  };
  if (handoff.protocol === 'oidc-v1') {
    const challenge = await fetch(url + '/challenge', options);
    if (!challenge.ok || (await challenge.json()).state !== handoff.state) throw new Error('Desktop sign-in request changed');
  }
  if (stillCurrent && !stillCurrent()) throw new Error('The account changed during desktop sign-in');
  const response = await fetch(url, {
    ...options, method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ state: handoff.state, session: payload.session }),
  });
  if (!response.ok || (await response.json()).ok !== true) throw new Error('Launcher refused sign-in');
}
