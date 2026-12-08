// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  loadWorkspaceSession, oidcRequiresFreshLogin, renewWorkspaceSession,
  updateOidcWorkspaceSession, watchOidcWorkspaceSession,
} from './workspace-session';

vi.mock('./oidc-mode', () => ({ SELF_HOSTED_OIDC: true }));

const original = { token: 'original', oidcLoginId: 'first-login', email: 'first@example.test', displayName: 'First', expiresAt: 4e9 };
const other = { ...original, token: 'second', oidcLoginId: 'second-login', email: 'second@example.test' };

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

it.each([200, 401, 403])('a late %i cannot overwrite or sign out the next account', async (status) => {
  await updateOidcWorkspaceSession(original);
  let respond!: (response: Response) => void;
  vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => { respond = resolve; }));
  const renewal = renewWorkspaceSession(original);
  await updateOidcWorkspaceSession(other);
  respond(Response.json({ data: {
    session_token: 'late-token', email: original.email, expires_at: new Date(Date.now() + 3600_000),
  } }, { status }));
  await expect(renewal).rejects.toThrow('Session changed');
  expect(loadWorkspaceSession()).toEqual(other);
});

it('a late renewal cannot recreate a signed-out workspace session', async () => {
  await updateOidcWorkspaceSession(original);
  let respond!: (response: Response) => void;
  vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => { respond = resolve; }));
  const renewal = renewWorkspaceSession(original);
  await updateOidcWorkspaceSession(null);
  respond(Response.json({ data: {
    session_token: 'late-token', email: original.email, expires_at: new Date(Date.now() + 3600_000),
  } }));
  await expect(renewal).rejects.toThrow('Session changed');
  expect(loadWorkspaceSession()).toBeNull();
  expect(oidcRequiresFreshLogin()).toBe(true);
  await updateOidcWorkspaceSession(other);
  expect(oidcRequiresFreshLogin()).toBe(false);
});

it('notifies another tab of session changes including sign-out and ignores unrelated storage', () => {
  const changed = vi.fn();
  const stop = watchOidcWorkspaceSession(changed);
  const notify = (key: string | null, storageArea: Storage) =>
    window.dispatchEvent(new StorageEvent('storage', { key, storageArea }));
  notify('oa_oidc_workspace_session', sessionStorage);
  notify('theme', localStorage);
  expect(changed).not.toHaveBeenCalled();
  notify('oa_oidc_workspace_session', localStorage);
  notify(null, localStorage);
  expect(changed).toHaveBeenCalledTimes(2);
  stop();
  notify(null, localStorage);
  expect(changed).toHaveBeenCalledTimes(2);
});

it('preserves the browser login id when rotating the token for this account', async () => {
  await updateOidcWorkspaceSession(original);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ data: {
    session_token: 'fresh', email: original.email, expires_at: new Date(Date.now() + 3600_000),
  } })));
  const next = await renewWorkspaceSession(original);
  expect(next?.oidcLoginId).toBe(original.oidcLoginId);
  expect(loadWorkspaceSession()).toEqual(next);
  expect(oidcRequiresFreshLogin()).toBe(false);
});

it('does not overwrite an account that signed in while another tab was at the desktop SSO prompt', async () => {
  await updateOidcWorkspaceSession(original);
  expect(await updateOidcWorkspaceSession(other, null)).toBe(false);
  expect(loadWorkspaceSession()).toEqual(original);
});
