// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import OidcCallbackPage from './page';
import { startDesktopHandoff } from '@/lib/desktop-handoff';
import { loadWorkspaceSession } from '@/lib/workspace-session';

const finish = vi.hoisted(() => vi.fn());
vi.mock('@/lib/oidc-login', () => ({ finishOidcLogin: finish }));
vi.mock('@/lib/oidc-mode', () => ({ SELF_HOSTED_OIDC: true }));
vi.mock('@/lib/i18n', () => ({ useT: () => (key: string) => key }));
afterEach(() => { localStorage.clear(); sessionStorage.clear(); vi.unstubAllGlobals(); });

it('automatically returns the fresh workspace session after the desktop request was explicitly approved before SSO', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const state = 'B'.repeat(32);
  const request = startDesktopHandoff('?port=54000&protocol=oidc-v1&state=' + state);
  const session = { token: 'fresh', oidcLoginId: 'new-browser-login', email: 'test@oidc.invalid', displayName: 'Lin', expiresAt: 4e9 };
  finish.mockResolvedValueOnce({ session, returnTo: '/auth/desktop', approvedDesktop: request });
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ state })).mockResolvedValueOnce(Response.json({ ok: true }));
  vi.stubGlobal('fetch', fetch);
  window.history.replaceState(null, '', '/auth/oidc/callback?code=stub&state=oidc-state');
  const container = document.createElement('div');
  const root = createRoot(container);
  try {
    await act(async () => root.render(React.createElement(React.StrictMode, null, React.createElement(OidcCallbackPage))));
    expect(container.textContent).toBe('auth.desktopReturn');
    expect(container.querySelector('button')).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0][0]).toBe('http://127.0.0.1:54000/desktop-auth/challenge');
    expect(fetch.mock.calls[1][0]).toBe('http://127.0.0.1:54000/desktop-auth');
    expect(JSON.parse(fetch.mock.calls[1][1].body).session.token).toBe('fresh');
    expect(window.location.search).toBe('');
    expect(loadWorkspaceSession()).toEqual(session);
  } finally { await act(async () => root.unmount()); }
});
