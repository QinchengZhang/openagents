import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createHash, webcrypto } from 'node:crypto';
import { startDesktopHandoff } from './desktop-handoff';
import { beginOidcLogin, finishOidcLogin, safeReturnPath } from './oidc-login';
import { claimWorkspace } from './account-api';

const api = 'http://127.0.0.1:18001';
const origin = 'http://127.0.0.1:13001';
const fetchMock = vi.fn();
const assign = vi.fn();
const storage = new Map<string, string>();

beforeEach(() => {
  storage.clear();
  fetchMock.mockReset();
  assign.mockReset();
  vi.stubEnv('NEXT_PUBLIC_API_URL', api);
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('localStorage', { getItem: () => null });
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('window', { location: { origin, href: origin + '/login?returnTo=%2Fclaim', assign } });
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
});

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

async function start(desktop?: Parameters<typeof beginOidcLogin>[0]) {
  fetchMock.mockResolvedValueOnce(Response.json({ data: {
    state: 'one-state', authorization_url: 'https://idp.example.test/authorize',
  } }));
  await beginOidcLogin(desktop);
  expect(assign).toHaveBeenCalledWith('https://idp.example.test/authorize');
}

it('binds the exchange to the initiating tab, sends the PKCE verifier once and restores the requested route', async () => {
  await start();
  const challenge = JSON.parse(fetchMock.mock.calls[0][1].body).code_challenge;
  const expiry = new Date(Date.now() + 120_000);
  fetchMock.mockResolvedValueOnce(Response.json({ data: {
    session_token: 'session', email: 'sam@example.test', display_name: 'Sam', expires_at: expiry,
  } }));
  const params = new URLSearchParams({ code: 'code', state: 'one-state' });
  const result = await finishOidcLogin(params);
  expect(result.returnTo).toBe('/claim');
  expect(result.session.displayName).toBe('Sam');
  const body = JSON.parse(fetchMock.mock.calls[1][1].body);
  expect(createHash('sha256').update(body.code_verifier).digest('base64url')).toBe(challenge);
  expect(fetchMock.mock.calls[1][0]).toBe(api + '/v1/auth/oidc/exchange');
  await expect(finishOidcLogin(params)).rejects.toThrow();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('asks the provider to reauthenticate after an explicit workspace sign-out', async () => {
  vi.stubGlobal('localStorage', { getItem: () => '1' });
  await start();
  expect(JSON.parse(fetchMock.mock.calls[0][1].body).prompt).toBe('login');
});

it('rejects another tab’s state before exchanging the code', async () => {
  await start();
  await expect(finishOidcLogin(new URLSearchParams({ state: 'different', code: 'unused' }))).rejects.toThrow();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it.each(['https://elsewhere.test', '//elsewhere.test', '/..//elsewhere.test', '/\\elsewhere.test', '/auth/oidc/callback', '/login'])(
  'keeps the post-login redirect local for %s', (target) => { expect(safeReturnPath(target)).toBe('/'); },
);

it('claims membership with both credentials in headers', async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ data: { slug: 'existing' } }));
  await claimWorkspace('existing', 'identity', 'workspace');
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toMatch(/\/v1\/workspaces\/existing\/claim$/);
  expect(init).toMatchObject({ method: 'POST', headers: {
    Authorization: 'Bearer identity', 'X-Workspace-Token': 'workspace',
  } });
});

it('restores a bound desktop request after Keycloak and rejects a changed loopback target', async () => {
  const state = 'X'.repeat(32);
  const desktop = '/auth/desktop';
  expect(safeReturnPath(desktop)).toBe('/');
  startDesktopHandoff('?port=54000&state=' + state);
  expect(safeReturnPath(desktop)).toBe(desktop);
  expect(safeReturnPath(desktop + '?port=53000&state=' + state)).toBe('/');
  window.location.href = origin + '/login?returnTo=%2Fauth%2Fdesktop';
  await start();
  expect(fetchMock.mock.calls[0][1].body).not.toContain(state);
  fetchMock.mockResolvedValueOnce(Response.json({ data: {
    session_token: 'session', email: 'sam@example.test', display_name: 'Sam', expires_at: new Date(Date.now() + 120000),
  } }));
  const params = new URLSearchParams({ code: 'test-code', state: 'one-state' });
  const returned = await finishOidcLogin(params);
  expect(returned.returnTo).toBe(desktop);
  expect(returned.approvedDesktop).toBeNull();
  await start();
  fetchMock.mockImplementationOnce(async () => {
    startDesktopHandoff('?port=54001&state=' + state);
    return Response.json({ data: {
      session_token: 'session', email: 'sam@example.test', expires_at: new Date(Date.now() + 120000),
    } });
  });
  await expect(finishOidcLogin(params)).rejects.toThrow('Desktop sign-in request changed');
});


it('binds pre-login desktop approval to this exact OIDC exchange', async () => {
  const state = 'Z'.repeat(32);
  const desktop = startDesktopHandoff('?port=54001&state=' + state + '&protocol=oidc-v1')!;
  window.location.href = origin + '/auth/desktop';
  await start(desktop);
  fetchMock.mockResolvedValueOnce(Response.json({ data: {
    session_token: 'new-session', email: 'sam@example.test', expires_at: new Date(Date.now() + 120000),
  } }));
  const result = await finishOidcLogin(new URLSearchParams({ code: 'code', state: 'one-state' }));
  expect(result.approvedDesktop).toEqual(desktop);
});
