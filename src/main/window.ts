import { app, dialog, shell, BrowserWindow } from 'electron'
import { join } from 'path'
import { is } from '@electron-toolkit/utils'
import { t } from '../shared/i18n'

import icon from '../../resources/icon.png?asset'

export function createWindow({
  hidden = false,
  query
}: { hidden?: boolean; query?: Record<string, string> } = {}): BrowserWindow {
  const mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    title: 'NikoKaraokeVideoMaker',
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      // 导出编码期间即使窗口最小化/隐藏也不节流定时器（否则编码速度骤降）
      backgroundThrottling: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    if (!hidden) mainWindow.show()
  })

  // 渲染进程崩溃诊断（任何模式）：无头长跑（smoke-export 60min 内存验收）曾静默死亡——
  // 记录 reason 并立即退出（避免挂死；提交内存不足等由系统决定）
  mainWindow.webContents.on('render-process-gone', (_e, details) => {
    console.error('[main] render-process-gone:', details.reason, JSON.stringify(details))
    app.exit(1)
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // 关闭前未保存确认（用户反馈）：保存并退出 / 不保存直接退出 / 取消
  if (!hidden) {
    let allowClose = false
    mainWindow.on('close', (e) => {
      if (allowClose) return
      e.preventDefault()
      void (async () => {
        try {
          const dirty: unknown =
            await mainWindow.webContents.executeJavaScript('window.__isDirty()')
          if (dirty !== true) {
            allowClose = true
            mainWindow.close()
            return
          }
          const res = await dialog.showMessageBox(mainWindow, {
            type: 'warning',
            title: 'NikoKaraokeVideoMaker',
            message: t('closeGuard.title'),
            detail: t('closeGuard.detail'),
            buttons: [t('closeGuard.saveExit'), t('closeGuard.exitNoSave'), t('closeGuard.cancel')],
            defaultId: 0,
            cancelId: 2,
            noLink: true
          })
          if (res.response === 0) {
            const saved: unknown =
              await mainWindow.webContents.executeJavaScript('window.__saveAndClose()')
            if (saved === true) {
              allowClose = true
              mainWindow.close()
            }
          } else if (res.response === 1) {
            allowClose = true
            mainWindow.close()
          }
        } catch (error) {
          console.error('[close-guard] 失败，直接关闭:', error)
          allowClose = true
          mainWindow.close()
        }
      })()
    })
  }

  if (query) {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'), { query })
  } else if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return mainWindow
}
