import { SELF_HOSTED_OIDC } from './oidc-mode';
import { getApiBaseUrl } from '@/lib/api-base';
// Workspace-issued login session — the Google-free path into the workspace.
//
// The normal login handoff turns openagents.org's Firebase custom token into a
// Firebase session in the browser (signInWithCustomToken) and keeps refreshing
// Firebase ID tokens. Both need Google's auth endpoints, which are blocked in
// mainland China, so those users could register but never get in. Instead the
// callback can hand the custom token to our own backend (POST /v1/auth/session),
// which performs the exchange server-side and returns a workspace session JWT.
// The rest of the app treats that JWT exactly like a Firebase ID token: it is
// the `Authorization: Bearer` value, and the backend accepts it as an identity.

const API_URL = getApiBaseUrl();
const STORAGE_KEY = SELF_HOSTED_OIDC ? 'oa_oidc_workspace_session' : 'oa_workspace_session';
const OIDC_SIGNED_OUT = 'oa_oidc_signed_out';

export interface WorkspaceSession {
  token: string;
  /** Stays stable across renewals of one OIDC browser sign-in. */
  oidcLoginId?: string;
  email: string;
  displayName: string | null;
  /** Unix seconds. */
  expiresAt: number;
}

/** Exchange a login-handoff custom token for a workspace session (server-side). */
export async function exchangeHandoffToken(customToken: string): Promise<WorkspaceSession> {
  const res = await fetch(`${API_URL}/v1/auth/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ custom_token: customToken }),
  });
  const session = await readSessionResponse(res);
  saveWorkspaceSession(session);
  return session;
}

export async function readSessionResponse(res: Response): Promise<WorkspaceSession> {
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.data?.session_token) {
    throw new Error(json?.message || `Sign-in failed (${res.status})`);
  }
  const session: WorkspaceSession = {
    token: json.data.session_token,
    email: json.data.email,
    displayName: json.data.display_name ?? null,
    expiresAt: Math.floor(new Date(json.data.expires_at).getTime() / 1000),
  };
  return session;
}

export function saveWorkspaceSession(session: WorkspaceSession): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  } catch {
    /* storage unavailable (private mode quota) — session lives for this page only */
  }
}

function readStoredSession(): WorkspaceSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as WorkspaceSession;
    return s?.token && s.email && Number.isFinite(s.expiresAt) ? s : null;
  } catch {
    return null;
  }
}

/** The stored session, or null if absent, malformed, or within a minute of expiry. */
export function loadWorkspaceSession(): WorkspaceSession | null {
  const s = readStoredSession();
  if (s && s.expiresAt - 60 >= Date.now() / 1000) return s;
  if (!SELF_HOSTED_OIDC) clearWorkspaceSession();
  return null;
}

/** Serialize sign-in, sign-out, and renewal across tabs. A late renewal can
 * only replace or invalidate the exact credential that it sent to the API. */
export async function updateOidcWorkspaceSession(next: WorkspaceSession | null, source?: WorkspaceSession | null): Promise<boolean> {
  const update = () => {
    // A desktop login approved before SSO may only complete automatically if
    // another tab has not signed in while the user was at the provider.
    if (source === null && loadWorkspaceSession()) return false;
    if (source) {
      const stored = readStoredSession();
      if (stored?.token !== source.token || stored.oidcLoginId !== source.oidcLoginId) return false;
    }
    if (next) localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    else localStorage.removeItem(STORAGE_KEY);
    if (!source) {
      if (next) localStorage.removeItem(OIDC_SIGNED_OUT);
      else localStorage.setItem(OIDC_SIGNED_OUT, '1');
    }
    return true;
  };
  return navigator.locks ? navigator.locks.request(STORAGE_KEY, update) : update();
}

export function oidcRequiresFreshLogin(): boolean {
  return localStorage.getItem(OIDC_SIGNED_OUT) === '1';
}

/** Other documents receive storage events on sign-in, renewal, logout, and origin-wide clear. */
export function watchOidcWorkspaceSession(onChange: () => void): () => void {
  const changed = (event: StorageEvent) => {
    if (event.storageArea === localStorage && (event.key === null || event.key === STORAGE_KEY)) onChange();
  };
  window.addEventListener('storage', changed);
  return () => window.removeEventListener('storage', changed);
}

export function clearWorkspaceSession(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

/** Renew once less than this is left; a session lasts 30 days by default. */
const RENEW_WITHIN_SECONDS = 7 * 24 * 60 * 60;

/** Whether a session in use should be traded for a fresh one now. */
export function sessionNeedsRenewal(session: WorkspaceSession, now = Date.now() / 1000): boolean {
  return session.expiresAt - now < RENEW_WITHIN_SECONDS;
}

/**
 * Trade a still-valid session for one with a full lifetime (POST
 * /v1/auth/session/renew), as the desktop app does, so a session in use never
 * lapses. Returns the new session, or null when the server refuses it
 * (expired, past its maximum age, or not ours): the stored session is cleared
 * then and the person has to sign in again. A network failure throws and
 * leaves the stored session alone.
 */
export async function renewWorkspaceSession(session: WorkspaceSession): Promise<WorkspaceSession | null> {
  const res = await fetch(`${API_URL}/v1/auth/session/renew`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${session.token}` },
  });
  const json = await res.json().catch(() => null);
  if (res.status === 401 || res.status === 403) {
    if (SELF_HOSTED_OIDC) {
      if (!await updateOidcWorkspaceSession(null, session)) throw new Error('Session changed during renewal');
    } else clearWorkspaceSession();
    return null;
  }
  if (!res.ok || !json?.data?.session_token) throw new Error(`Session renewal failed (${res.status})`);
  const renewed: WorkspaceSession = {
    ...(session.oidcLoginId && { oidcLoginId: session.oidcLoginId }),
    token: json.data.session_token,
    email: json.data.email || session.email,
    displayName: json.data.display_name ?? session.displayName,
    expiresAt: Math.floor(new Date(json.data.expires_at).getTime() / 1000),
  };
  if (SELF_HOSTED_OIDC) {
    if (!await updateOidcWorkspaceSession(renewed, session)) throw new Error('Session changed during renewal');
  } else saveWorkspaceSession(renewed);
  return renewed;
}
