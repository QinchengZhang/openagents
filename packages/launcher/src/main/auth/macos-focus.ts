import { execFile } from "node:child_process"
import path from "node:path"
import { app, type BrowserWindow } from "electron"

export const FOCUS_EXISTING_ONLY = "--openagents-focus-existing-only"

/** Resolve only a main executable inside the currently running macOS bundle. */
export function runningMacBundle(executable: string): string | null {
  const macOS = path.dirname(executable)
  const contents = path.dirname(macOS)
  const bundle = path.dirname(contents)
  if (!path.isAbsolute(executable) || path.basename(macOS) !== "MacOS" ||
      path.basename(contents) !== "Contents" || path.extname(bundle) !== ".app") return null
  return bundle
}

/** If the browser still owns the foreground after a successful handoff, ask
 * LaunchServices to reopen this exact bundle with its current profile. A new
 * instance receiving FOCUS_EXISTING_ONLY exits before starting the launcher. */
export function recoverMacSignInFocus(win: BrowserWindow, stillSignedIn: () => boolean): void {
  if (!app.isPackaged) return
  const bundle = runningMacBundle(process.execPath)
  if (!bundle) return
  setTimeout(() => {
    if ((app as typeof app & { isQuitting?: boolean }).isQuitting || !app.hasSingleInstanceLock() ||
        win.isDestroyed() || !win.isVisible() || win.isMinimized() || win.isFocused() || !stillSignedIn()) return
    execFile("/usr/bin/open", ["-a", bundle, "--args", FOCUS_EXISTING_ONLY, `--user-data-dir=${app.getPath("userData")}`],
      { timeout: 3000 }, error => {
        if (error) console.warn("macOS workspace window activation failed:", error.code)
      })
  }, 400).unref?.()
}
