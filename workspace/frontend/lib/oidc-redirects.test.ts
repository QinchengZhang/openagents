import { afterEach, expect, it, vi } from 'vitest';
import { goToCentralLogin, goToCentralLogout } from './auth-redirects';

vi.mock('./oidc-mode', () => ({ SELF_HOSTED_OIDC: true }));

afterEach(() => vi.unstubAllGlobals());

it('sends invite and account sign-ins to the local login page', () => {
  const location = {
    href: 'https://team.example.test/invite/abc', hostname: 'team.example.test',
    pathname: '/invite/abc', search: '', hash: '', replace: vi.fn(),
  };
  vi.stubGlobal('window', { location });
  goToCentralLogin(undefined, { forceCentral: true });
  expect(location.replace).toHaveBeenCalledWith('/login?returnTo=%2Finvite%2Fabc');
  expect(location.href).toBe('https://team.example.test/invite/abc');
});

it('ends the workspace session on this origin', async () => {
  const location = { href: 'https://team.example.test/', hostname: 'team.example.test' };
  vi.stubGlobal('window', { location });
  const signOut = vi.fn().mockResolvedValue(undefined);
  await goToCentralLogout(signOut);
  expect(signOut).toHaveBeenCalledOnce();
  expect(location.href).toBe('https://team.example.test/');
});
