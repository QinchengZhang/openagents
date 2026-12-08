import { afterEach, expect, it, vi } from 'vitest';
import { accountLabel } from './account-label';

const settings = vi.hoisted(() => ({ enabled: true }));
vi.mock('./oidc-mode', () => ({ get SELF_HOSTED_OIDC() { return settings.enabled; } }));
afterEach(() => { settings.enabled = true; });

const internal = 'subject-123@oidc.invalid';

it('shows the Keycloak username when the account has only an internal key', () => {
  expect(accountLabel({ email: internal, displayName: 'lin' }, '账号')).toBe('lin');
});

it.each([undefined, '', internal])('uses a localized fallback for missing or internal names', (name) => {
  expect(accountLabel({ email: internal, displayName: name }, '账号')).toBe('账号');
});

it('preserves the email label for accounts that have an address', () => {
  expect(accountLabel({ email: 'lin@example.com', displayName: 'Lin' }, '账号')).toBe('lin@example.com');
});

it('preserves the existing email label in hosted and desktop builds', () => {
  settings.enabled = false;
  expect(accountLabel({ email: internal, displayName: 'lin' }, 'Account')).toBe(internal);
});
