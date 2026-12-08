// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { OpenAgentsAuthProvider, useOpenAgentsAuth } from './openagents-auth-context';
import type { WorkspaceSession } from './workspace-session';

vi.mock('./oidc-mode', () => ({ SELF_HOSTED_OIDC: true }));
const host = vi.hoisted(() => ({ signIn: vi.fn(), signOut: vi.fn(), onSession: vi.fn() }));
vi.mock('./desktop-host', () => ({ desktopHost: () => host }));
afterEach(() => { localStorage.clear(); vi.unstubAllGlobals(); });

it('restores the launcher session and lets main handle refresh, sign-in and sign-out', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const session = { token: 'private', email: 'a@oidc.invalid', displayName: 'Lin', expiresAt: Date.now() / 1000 + 7200 };
  localStorage.setItem('oa_oidc_workspace_session', JSON.stringify(session));
  let auth!: ReturnType<typeof useOpenAgentsAuth>;
  const root = createRoot(document.createElement('div'));
  function View() { auth = useOpenAgentsAuth(); return null; }
  try {
    await act(async () => root.render(React.createElement(OpenAgentsAuthProvider, null, React.createElement(View))));
    expect(auth.idToken).toBe('private');
    const push: (session: WorkspaceSession) => void = host.onSession.mock.calls[0][0];
    await act(async () => push({ ...session, token: 'renewed' }));
    expect(auth.idToken).toBe('renewed');
    await act(async () => auth.signOut());
    expect(host.signOut).toHaveBeenCalledOnce();
    await act(async () => auth.signIn());
    expect(host.signIn).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); }
});
