import { SELF_HOSTED_OIDC } from './oidc-mode';

/** Username-only OIDC accounts use this reserved domain as an internal membership key. */
export function isOidcAccountKey(value: string): boolean {
  return SELF_HOSTED_OIDC && value.toLowerCase().endsWith('@oidc.invalid');
}

/** The account identifier to display in places that usually show an email address. */
export function accountLabel(account: { email: string; displayName?: string | null }, fallback: string): string {
  if (!isOidcAccountKey(account.email)) return account.email;
  const name = account.displayName?.trim();
  return name && !isOidcAccountKey(name) ? name : fallback;
}
