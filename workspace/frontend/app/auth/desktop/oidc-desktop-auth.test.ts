// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import OidcDesktopAuth from './oidc-desktop-auth';
import { pendingDesktopHandoff, startDesktopHandoff } from '@/lib/desktop-handoff';
import { updateOidcWorkspaceSession } from '@/lib/workspace-session';

vi.mock('@/lib/oidc-mode', () => ({ SELF_HOSTED_OIDC: true }));
vi.mock('@/lib/i18n', () => ({ useT: () => (key: string, params?: { account?: string }) => params?.account ?? key }));

const state = 'X'.repeat(32);
const query = '?port=54321&state=' + state;
const session = { token: 'workspace-token', email: 'person@oidc.invalid', displayName: 'Lin', expiresAt: 4e9 };
const request = vi.fn();
let root: Root;
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', request.mockReset());
  sessionStorage.clear();
  localStorage.clear();
  await updateOidcWorkspaceSession(session);
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

async function render(search: string) {
  window.history.replaceState(null, '', '/auth/desktop' + search);
  await act(async () => root.render(React.createElement(OidcDesktopAuth)));
}
async function confirm() {
  const allow = [...document.querySelectorAll('button')].find(button => button.textContent === 'oidc.desktopAllow');
  expect(allow).toBeTruthy();
  await act(async () => allow!.click());
}

it('shows the signed-in account and waits for confirmation before contacting the desktop', async () => {
  await render(query + '&protocol=oidc-v1');
  expect(document.body.textContent).toContain('Lin');
  expect(window.location.search).toBe('');
  expect(request).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(Response.json({ state })).mockResolvedValueOnce(Response.json({ ok: true }));
  await confirm();
  const url = 'http://127.0.0.1:54321/desktop-auth';
  expect(request.mock.calls[0][0]).toBe(url + '/challenge');
  expect(request.mock.calls[0][1]).not.toHaveProperty('body');
  const [endpoint, options] = request.mock.calls[1];
  expect(endpoint).toBe(url);
  expect(options).toMatchObject({ method: 'POST', redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer' });
  expect(JSON.parse(options.body)).toEqual({ state, session });
  expect(pendingDesktopHandoff()).toBeNull();
  expect(document.body.textContent).toContain('auth.desktopReturn');
});

it('supports an older launcher with an explicit POST and no query fallback', async () => {
  await render(query);
  request.mockRejectedValue(new TypeError('connection refused'));
  await confirm();
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0][0]).toBe('http://127.0.0.1:54321/desktop-auth');
  expect(request.mock.calls[0][1].method).toBe('POST');
  expect(window.location.pathname).toBe('/auth/desktop');
  expect(window.location.search).toBe('');
  expect(document.body.textContent).toContain('auth.desktopUnreachable');
});

it('withholds the credential if the loopback challenge does not match', async () => {
  await render(query + '&protocol=oidc-v1');
  request.mockResolvedValueOnce(Response.json({ state: 'different' }));
  await confirm();
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0][1]).not.toHaveProperty('body');
});

it.each(['?port=443&state=' + state, '?port=54321&state=short', query + '&state=' + state, query + '&protocol=unknown'])(
  'rejects an invalid handoff before contacting a listener (%s)', async (search) => {
    await render(search);
    expect(document.body.textContent).toContain('auth.desktopLinkInvalid');
    expect(document.querySelector('button')).toBeNull();
    expect(request).not.toHaveBeenCalled();
  },
);

it('does not send the displayed account to a replaced listener', async () => {
  await render(query);
  startDesktopHandoff('?port=55123&state=' + state);
  await confirm();
  expect(request).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain('auth.desktopLinkInvalid');
});

it('does not transfer an account that switched after the confirmation appeared', async () => {
  await render(query);
  await updateOidcWorkspaceSession({ ...session, token: 'new-account' });
  await confirm();
  expect(request).not.toHaveBeenCalled();
});

it('asks a signed-out user to approve desktop access before starting SSO', async () => {
  localStorage.clear();
  await render(query + '&protocol=oidc-v1');
  expect(document.body.textContent).toContain('oidc.desktopSignInBody');
  const button = [...document.querySelectorAll('button')].find(b => b.textContent === 'oidc.desktopSignIn');
  expect(button).toBeTruthy();
  expect(request).not.toHaveBeenCalled();
});
