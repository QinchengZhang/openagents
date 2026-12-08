import { clearDesktopHandoff, forwardToDesktop, pendingDesktopHandoff, sameDesktopHandoff, type DesktopHandoff } from './desktop-handoff';
import { loadWorkspaceSession, type WorkspaceSession } from './workspace-session';

/** Release exactly the session and desktop request approved by the user, once. */
export async function completeDesktopSignIn(request: DesktopHandoff, session: WorkspaceSession): Promise<boolean> {
  const stillCurrent = () => {
    const current = loadWorkspaceSession();
    return current?.token === session.token && current.oidcLoginId === session.oidcLoginId;
  };
  const pending = pendingDesktopHandoff();
  if (window.top !== window.self || !pending || !sameDesktopHandoff(pending, request) || !stillCurrent()) return false;
  clearDesktopHandoff();
  const { token, email, displayName, expiresAt } = session;
  await forwardToDesktop(request, { session: { token, email, displayName, expiresAt } }, stillCurrent);
  return true;
}
