'use client';
import { useEffect, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import { completeDesktopSignIn } from '@/lib/oidc-desktop-session';
import { finishOidcLogin } from '@/lib/oidc-login';
import { SELF_HOSTED_OIDC } from '@/lib/oidc-mode';
import { updateOidcWorkspaceSession } from '@/lib/workspace-session';
import { Button } from '@/components/ui/button';

export default function OidcCallbackPage() {
  const t = useT();
  const started = useRef(false);
  const [phase, setPhase] = useState<'working' | 'failed' | 'desktop-done'>('working');
  useEffect(() => {
    if (!SELF_HOSTED_OIDC || started.current) return;
    started.current = true;
    const params = new URLSearchParams(window.location.search);
    window.history.replaceState(window.history.state, '', window.location.pathname);
    void finishOidcLogin(params).then(async ({ session, returnTo, approvedDesktop }) => {
      if (approvedDesktop) {
        if (await updateOidcWorkspaceSession(session, null)) {
          const done = await completeDesktopSignIn(approvedDesktop, session);
          setPhase(done ? 'desktop-done' : 'failed');
          return;
        }
        // A different tab signed in during SSO. Show that account for approval.
      } else await updateOidcWorkspaceSession(session);
      window.location.replace(returnTo);
    }).catch(() => setPhase('failed'));
  }, []);

  return <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-8">
    {phase === 'failed' || !SELF_HOSTED_OIDC ? <>
      <h1 role="alert" className="text-xl font-semibold">{t('auth.signInFailed')}</h1>
      <Button asChild><a href="/login">{t('auth.backToSignIn')}</a></Button>
    </> : <p role="status">{t(phase === 'desktop-done' ? 'auth.desktopReturn' : 'auth.signingIn')}</p>}
  </main>;
}
