import type { BrowserWindow } from "electron"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { execFile } from "node:child_process"
import { FOCUS_EXISTING_ONLY, recoverMacSignInFocus, runningMacBundle } from "./macos-focus"

const desktop = vi.hoisted(() => ({
  isPackaged: true, isQuitting: false, hasSingleInstanceLock: vi.fn(),
  getPath: () => "/Users/test/Library/Application Support/Preview",
}))
vi.mock("electron", () => ({ app: desktop }))
vi.mock("node:child_process", () => {
  const execFile = vi.fn()
  return { execFile, default: { execFile } }
})

const bundle = "/Applications/OpenAgents Test Build.app"
const exe = bundle + "/Contents/MacOS/OpenAgents"
const originalExe = process.execPath

describe("macOS sign-in activation", () => {
  const windowState = () => ({
    isDestroyed: () => false, isVisible: () => true,
    isMinimized: () => false, isFocused: () => false,
  })
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    Object.defineProperty(process, "execPath", { value: exe })
    desktop.isPackaged = true
    desktop.isQuitting = false
    desktop.hasSingleInstanceLock.mockReturnValue(true)
  })
  afterEach(() => {
    Object.defineProperty(process, "execPath", { value: originalExe })
    vi.useRealTimers()
  })

  it("reopens the current absolute .app for the existing profile only", () => {
    recoverMacSignInFocus(windowState() as BrowserWindow, () => true)
    expect(execFile).not.toHaveBeenCalled()
    vi.runAllTimers()
    expect(execFile).toHaveBeenCalledExactlyOnceWith("/usr/bin/open",
      ["-a", bundle, "--args", FOCUS_EXISTING_ONLY, `--user-data-dir=${desktop.getPath()}`],
      { timeout: 3000 }, expect.any(Function))
  })

  it("requires a real macOS executable path inside an application bundle", () => {
    expect(runningMacBundle(exe)).toBe(bundle)
    for (const invalid of ["/usr/local/bin/node", "Example.app/Contents/MacOS/Example", "/foo/Contents/MacOS/Example"]) {
      expect(runningMacBundle(invalid)).toBeNull()
    }
  })

  it("leaves a focused, hidden, minimized, closed or signed-out window alone", () => {
    for (const change of [{ isFocused: () => true }, { isVisible: () => false },
      { isMinimized: () => true }, { isDestroyed: () => true }]) {
      recoverMacSignInFocus({ ...windowState(), ...change } as BrowserWindow, () => true)
    }
    recoverMacSignInFocus(windowState() as BrowserWindow, () => false)
    vi.runAllTimers()
    expect(execFile).not.toHaveBeenCalled()
  })

  it("never asks LaunchServices to open a dev build or a quitting or unlocked instance", () => {
    const attempt = () => {
      recoverMacSignInFocus(windowState() as BrowserWindow, () => true)
      vi.runAllTimers()
    }
    desktop.isPackaged = false
    attempt()
    desktop.isPackaged = true
    desktop.isQuitting = true
    attempt()
    desktop.isQuitting = false
    desktop.hasSingleInstanceLock.mockReturnValue(false)
    attempt()
    expect(execFile).not.toHaveBeenCalled()
  })
})
