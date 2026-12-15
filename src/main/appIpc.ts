import { ipcMain } from 'electron'
import { readFile } from 'fs/promises'
import { IPC } from '../shared/ipc'
import { setLocale } from '../shared/i18n'
import { getConfig, setConfig } from './config'

export function registerAppIpc(): void {
  // M1 hello：验证 renderer → main 往返链路
  ipcMain.handle(IPC.appPing, () => 'pong')

  // 探针：读取本地文件字节（仅 smoke 诊断用：NIKO_AUDIO_PROBE 真实音频导入计时）
  ipcMain.handle(IPC.readBytes, async (_e, p: string) => {
    const b = await readFile(p)
    return new Uint8Array(b)
  })

  // i18n：读取/保存界面语言偏好（renderer 启动时读取，切换时写回）
  ipcMain.handle(IPC.appGetLocale, async () => (await getConfig()).locale)
  ipcMain.handle(IPC.appSetLocale, async (_e, locale: unknown) => {
    const ok = locale === 'zh-cn' || locale === 'en' || locale === 'jp'
    if (!ok) return (await getConfig()).locale
    const cfg = await setConfig({ locale })
    if (cfg.locale === 'zh-cn' || cfg.locale === 'en' || cfg.locale === 'jp') {
      setLocale(cfg.locale)
    }
    return cfg.locale
  })

  // 应用级偏好（1.0.0 设置窗口重构）：整体读写 + 归一化（越界/缺失安全）
  ipcMain.handle(IPC.appPrefsGet, async () => (await getConfig()).prefs)
  ipcMain.handle(IPC.appPrefsSet, async (_e, patch: unknown) => {
    const prefs =
      patch && typeof patch === 'object'
        ? (patch as import('../shared/appSettings').AppPrefs)
        : undefined
    return (await setConfig({ prefs })).prefs
  })
}
