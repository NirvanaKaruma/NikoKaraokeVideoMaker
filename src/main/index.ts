import { app, BrowserWindow } from 'electron'
import { electronApp, optimizer } from '@electron-toolkit/utils'
import { setLocale } from '../shared/i18n'
import { getConfig } from './config'
import {
  smokeDownloadArg,
  isSmokeVisual,
  isSmokeExport,
  isSmokeTime,
  isSmokeDetect,
  isSmokeMode,
  rendererQuery
} from './smoke/options'
import { scheduleSmoke, runStandaloneSmoke } from './smoke/runSmoke'
import { createWindow } from './window'
import { registerIpcHandlers } from './ipc'

if (isSmokeVisual || isSmokeExport || isSmokeTime) {
  // 无头自测：无用户手势也允许音频上下文运行
  app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
}

app.whenReady().then(async () => {
  if (isSmokeDetect || smokeDownloadArg) return runStandaloneSmoke()
  // 应用用户模型 ID（Windows 通知/任务栏分组）
  electronApp.setAppUserModelId('com.niko.karaoke')

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  registerIpcHandlers()
  // i18n：启动时按持久化偏好设置全局语言（默认 zh-cn，异步完成不影响 UI）
  void getConfig().then((cfg) => {
    if (cfg.locale === 'zh-cn' || cfg.locale === 'en' || cfg.locale === 'jp') setLocale(cfg.locale)
  })

  const mainWindow = createWindow({ hidden: isSmokeMode, query: rendererQuery() })
  if (isSmokeMode) scheduleSmoke(mainWindow)
  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0)
      createWindow({ hidden: isSmokeMode, query: rendererQuery() })
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
