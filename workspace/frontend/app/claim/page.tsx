'use client';
import { accountLabel } from '@/lib/account-label';
import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { claimWorkspace } from '@/lib/account-api';
import { redirectToLogin } from '@/lib/auth-redirects';
import { useT } from '@/lib/i18n';
import { SELF_HOSTED_OIDC } from '@/lib/oidc-mode';
import { useOpenAgentsAuth } from '@/lib/openagents-auth-context';
import { resolveWorkspaceToken } from '@/lib/workspace-token';

export default function ClaimWorkspacePage() {
  const { user, idToken, loading } = useOpenAgentsAuth();
  const router = useRouter();
  const t = useT();
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!SELF_HOSTED_OIDC) router.replace('/');
    else if (!loading && !idToken) redirectToLogin();
  }, [loading, idToken, router]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !idToken || !token.trim()) return;
    setBusy(true);
    setError('');
    try {
      const value = token.trim();
      const slug = await resolveWorkspaceToken(value);
      await claimWorkspace(slug, idToken, value);
      setToken('');
      router.replace('/' + encodeURIComponent(slug));
    } catch (e) {
      setError(e instanceof Error && e.message === 'invalid' ? t('workspaceGate.invalidToken') : t('oidc.claimFailed'));
      setBusy(false);
    }
  }
  if (!SELF_HOSTED_OIDC || loading || !user || !idToken) return null;
  return <main className="flex min-h-screen items-center justify-center bg-background p-6">
    <form onSubmit={submit} className="flex w-full max-w-sm flex-col gap-4">
      <h1 className="text-xl font-semibold">{t('oidc.claimWorkspace')}</h1>
      <p className="text-sm text-muted-foreground">{t('oidc.claimAs', { email: accountLabel(user, t('userMenu.account')) })}</p>
      <label htmlFor="claim-token">{t('workspaceGate.tokenLabel')}</label>
      <Input id="claim-token" type="password" autoComplete="off" value={token} required
        onChange={(event) => setToken(event.target.value)} disabled={busy} />
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="submit" disabled={busy || !token.trim()}>{t(busy ? 'oidc.claiming' : 'oidc.claimWorkspace')}</Button>
      <Button variant="outline" asChild><a href="/">{t('workspaceGate.goHome')}</a></Button>
    </form>
  </main>;
}
