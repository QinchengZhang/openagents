import type { BrowserWindow } from "electron"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { execFile } from "node:child_process"
import { recoverMacSignInFocus } from "./macos-focus"

vi.mock("node:child_process", () => {
  const execFile = vi.fn()
  return { execFile, default: { execFile } }
})

describe("macOS sign-in activation", () => {
  const windowState = () => ({
    isDestroyed: () => false, isVisible: () => true,
    isMinimized: () => false, isFocused: () => false,
  })
  beforeEach(() => { vi.useFakeTimers(); vi.clearAllMocks() })
  afterEach(() => vi.useRealTimers())

  it("requests activation for the existing main process once the browser callback settles", () => {
    recoverMacSignInFocus(windowState() as BrowserWindow, () => true)
    expect(execFile).not.toHaveBeenCalled()
    vi.runAllTimers()
    expect(execFile).toHaveBeenCalledExactlyOnceWith("/usr/bin/osascript",
      ["-l", "JavaScript", "-e", expect.stringContaining("runningApplicationWithProcessIdentifier(pid)"), String(process.pid)],
      { timeout: 2000 }, expect.any(Function))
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
})
