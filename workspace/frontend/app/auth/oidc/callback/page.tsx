'use client';
import { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import { finishOidcLogin } from '@/lib/oidc-login';
import { SELF_HOSTED_OIDC } from '@/lib/oidc-mode';
import { updateOidcWorkspaceSession } from '@/lib/workspace-session';
import { Button } from '@/components/ui/button';

export default function OidcCallbackPage() {
  const t = useT();
  const started = useRef(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!SELF_HOSTED_OIDC || started.current) return;
    started.current = true;
    const params = new URLSearchParams(window.location.search);
    window.history.replaceState(window.history.state, '', window.location.pathname);
    void finishOidcLogin(params).then(async ({ session, returnTo }) => {
      await updateOidcWorkspaceSession(session);
      window.location.replace(returnTo);
    }).catch(() => setFailed(true));
  }, []);

  return <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-8">
    {failed || !SELF_HOSTED_OIDC ? <>
      <h1 role="alert" className="text-xl font-semibold">{t('auth.signInFailed')}</h1>
      <Button asChild><a href="/login">{t('auth.backToSignIn')}</a></Button>
    </> : <p role="status">{t('auth.signingIn')}</p>}
  </main>;
}
