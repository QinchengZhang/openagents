import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it.each([
  ['oidc', true, '0', true],
  ['cloud', true, '1', false],
  ['oidc', false, '0', false],
  [undefined, false, '1', true],
] as const)('chooses desktop mode %s only with a host bridge (%s), web build flag %s', async (mode, bridge, webFlag, enabled) => {
  vi.resetModules();
  vi.stubEnv('NEXT_PUBLIC_SELF_HOSTED_OIDC', webFlag);
  vi.stubGlobal('window', { __OA_DESKTOP_AUTH_MODE__: mode, __oaHost__: bridge ? {} : undefined });
  const { SELF_HOSTED_OIDC } = await import('./oidc-mode');
  expect(SELF_HOSTED_OIDC).toBe(enabled);
});
