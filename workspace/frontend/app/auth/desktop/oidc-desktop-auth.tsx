'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { completeDesktopSignIn } from '@/lib/oidc-desktop-session';
import { beginOidcLogin } from '@/lib/oidc-login';
import { accountLabel } from '@/lib/account-label';
import { clearDesktopHandoff, DESKTOP_AUTH_PATH, pendingDesktopHandoff, startDesktopHandoff, type DesktopHandoff } from '@/lib/desktop-handoff';
import { useT } from '@/lib/i18n';
import { loadWorkspaceSession, type WorkspaceSession } from '@/lib/workspace-session';

type Phase = 'loading' | 'sign-in' | 'confirm' | 'sending' | 'done' | 'invalid' | 'failed';

export default function OidcDesktopAuth() {
  const t = useT();
  const [phase, setPhase] = useState<Phase>('loading');
  const [request, setRequest] = useState<DesktopHandoff | null>(null);
  const [session, setSession] = useState<WorkspaceSession | null>(null);
  const sent = useRef(false);

  useEffect(() => {
    if (window.top !== window.self) { setPhase('invalid'); return; }
    let handoff: DesktopHandoff | null;
    try {
      if (window.location.search) {
        handoff = startDesktopHandoff(window.location.search);
        window.history.replaceState(window.history.state, '', DESKTOP_AUTH_PATH);
      } else handoff = pendingDesktopHandoff();
    } catch { handoff = null; }
    if (!handoff) { setPhase('invalid'); return; }
    const current = loadWorkspaceSession();
    setRequest(handoff);
    setSession(current);
    setPhase(current ? 'confirm' : 'sign-in');
  }, []);

  async function confirm() {
    if (sent.current || !request || window.top !== window.self) return;
    sent.current = true;
    setPhase('sending');
    try {
      if (session) {
        setPhase(await completeDesktopSignIn(request, session) ? 'done' : 'invalid');
      } else {
        const current = loadWorkspaceSession();
        if (current) {
          setSession(current);
          setPhase('confirm');
          sent.current = false;
          return;
        }
        await beginOidcLogin(request);
      }
    } catch { setPhase('failed'); }
  }

  return <main className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center">
    {(phase === 'confirm' || phase === 'sign-in') ? <>
      <h1 className="text-xl font-semibold">{t('oidc.desktopTitle')}</h1>
      <p className="max-w-md text-sm text-muted-foreground">{session ? t('oidc.desktopBody', { account: accountLabel(session, t('userMenu.account')) }) : t('oidc.desktopSignInBody')}</p>
      <div className="flex gap-3">
        <Button variant="outline" onClick={() => { clearDesktopHandoff(); window.location.replace('/'); }}>{t('common.cancel')}</Button>
        <Button onClick={confirm}>{t(session ? 'oidc.desktopAllow' : 'oidc.desktopSignIn')}</Button>
      </div>
    </> : <p role={phase === 'failed' || phase === 'invalid' ? 'alert' : 'status'}>
      {t(phase === 'done' ? 'auth.desktopReturn' : phase === 'invalid' ? 'auth.desktopLinkInvalid'
        : phase === 'failed' ? 'auth.desktopUnreachable' : 'auth.signingIn')}
    </p>}
  </main>;
}
