import { execFile } from "node:child_process"
import type { BrowserWindow } from "electron"

// Resolve the running Electron main process directly. A name, bundle ID or
// open -a can select a different installation and can launch a new process.
const ACTIVATE_PARENT = `
ObjC.import("AppKit")
ObjC.bindFunction("getppid", ["int", []])
function run(args) {
  const pid = Number(args[0])
  if ($.getppid() !== pid) return
  const target = $.NSRunningApplication.runningApplicationWithProcessIdentifier(pid)
  if (!target.isNil()) target.activateWithOptions(2)
}`

/** The browser can stay active after BrowserWindow.show()/focus(). Once its
 * callback has settled, make one activation request for that same sign-in. */
export function recoverMacSignInFocus(win: BrowserWindow, stillSignedIn: () => boolean): void {
  setTimeout(() => {
    if (win.isDestroyed() || !win.isVisible() || win.isMinimized() || win.isFocused() || !stillSignedIn()) return
    execFile("/usr/bin/osascript", ["-l", "JavaScript", "-e", ACTIVATE_PARENT, String(process.pid)],
      { timeout: 2000 }, error => {
        if (error) console.warn("macOS workspace window activation failed:", error.code)
      })
  }, 400).unref?.()
}
