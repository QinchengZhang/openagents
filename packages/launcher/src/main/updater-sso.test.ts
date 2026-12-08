// @vitest-environment node
import { expect, it, vi } from "vitest"

const { handlers, autoUpdater } = vi.hoisted(() => ({
  handlers: new Map<string, () => unknown>(),
  autoUpdater: {
    checkForUpdates: vi.fn(),
    downloadUpdate: vi.fn(),
    setFeedURL: vi.fn(),
    quitAndInstall: vi.fn(),
  },
}))

vi.mock("electron", () => ({
  app: { isPackaged: true, getVersion: () => "1.1.20" },
  ipcMain: { handle: (name: string, handler: () => unknown) => handlers.set(name, handler) },
}))
vi.mock("electron-updater", () => ({ default: { autoUpdater } }))

import {
  applyUpdateFeedUrl,
  checkForUpdatesOnStartup,
  getUpdaterState,
  installDownloadedUpdate,
  refreshUpdatePreference,
  setupAutoUpdater,
} from "./updater"

it("directs the SSO edition to its release page even after changing update preferences", async () => {
  const releases = "https://github.com/QinchengZhang/openagents/releases"
  setupAutoUpdater({
    manualReleasesUrl: releases,
    getWindow: () => null,
    log: vi.fn(),
    isAutoUpdateEnabled: () => true,
    beforeInstall: async () => {},
    onDownloaded: vi.fn(),
  })
  applyUpdateFeedUrl("https://example.org/updates")
  refreshUpdatePreference()
  await checkForUpdatesOnStartup()
  await handlers.get("updater:check")!()
  await handlers.get("updater:download")!()
  expect(await handlers.get("updater:install")!()).toBe(false)
  expect(installDownloadedUpdate()).toBe(false)
  expect(getUpdaterState()).toMatchObject({
    manualUpdatesOnly: true, supported: false, autoDownload: false, downloadUrl: releases,
  })
  for (const method of Object.values(autoUpdater)) expect(method).not.toHaveBeenCalled()
})
