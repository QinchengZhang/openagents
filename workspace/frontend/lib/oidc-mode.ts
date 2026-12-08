// Public build flag shared by the sign-in gate and the account routes.
export const SELF_HOSTED_OIDC = process.env.NEXT_PUBLIC_SELF_HOSTED_OIDC === '1';
