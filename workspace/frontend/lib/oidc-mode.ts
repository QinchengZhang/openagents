import { desktopHost } from './desktop-host';

// The launcher selects the account source before its workspace bundle loads.
// Standalone web deployments select it at build time.
const desktopMode = desktopHost()
  ? (window as Window & { __OA_DESKTOP_AUTH_MODE__?: 'oidc' | 'cloud' }).__OA_DESKTOP_AUTH_MODE__
  : undefined;

export const SELF_HOSTED_OIDC = desktopMode === 'oidc' || (
  desktopMode !== 'cloud' && process.env.NEXT_PUBLIC_SELF_HOSTED_OIDC === '1'
);
