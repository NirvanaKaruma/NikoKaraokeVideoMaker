import { afterEach, expect, it, vi } from 'vitest'
import { IPC } from '../shared/ipc'
import { registerIpcHandlers } from './ipc'

const handle = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({ ipcMain: { handle }, app: {}, BrowserWindow: {}, dialog: {} }))

afterEach(() => {
  vi.unstubAllEnvs()
})

it('所有请求通道均且仅注册一次，进度通知不作为请求处理', () => {
  registerIpcHandlers()
  const events = new Set<string>([
    IPC.ffmpegDownloadProgress,
    IPC.exportMergeProgress,
    IPC.updaterDownloadProgress
  ])
  const requests = Object.values(IPC).filter((name) => !events.has(name))
  const names = handle.mock.calls.map(([name]) => name)
  expect(new Set(names).size).toBe(names.length)
  expect(names.sort()).toEqual(requests.sort())
  const ping = handle.mock.calls.find(([name]) => name === IPC.appPing)
  expect(ping?.[1]()).toBe('pong')
})

it('普通启动不注入测试选项，便携版可由环境变量传递导出配置', async () => {
  vi.stubEnv('NIKO_SMOKE', '')
  vi.resetModules()
  const normal = await import('./smoke/options')
  expect(normal.isSmokeMode).toBe(false)
  expect(normal.rendererQuery()).toBeUndefined()
  vi.stubEnv('NIKO_SMOKE', 'export:720p,1080p,4k@8')
  vi.stubEnv('NIKO_SMOKE_FX_RES', '1080p')
  vi.stubEnv('NIKO_SMOKE_FX_MODE', 'full')
  vi.resetModules()
  const smoke = await import('./smoke/options')
  expect(smoke.rendererQuery()).toEqual({
    smokeExport: '1',
    smokeFxRes: '1080p',
    smokeFxMode: 'full'
  })
  expect(smoke.parseSmokeExport()).toEqual({ resolutions: ['720p', '1080p', '4k'], durationSec: 8 })
  expect(smoke.parseSmokeExport('--smoke-export=')).toEqual({
    resolutions: ['720p'],
    durationSec: 35
  })
})
