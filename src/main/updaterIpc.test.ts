import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { UpdateSession } from './updaterIpc'
import { updateTarget } from './installUpdate'
import { app } from 'electron'

let dir: string
vi.mock('electron', () => ({
  app: {
    getVersion: () => '1.2.0',
    getPath: () => dir,
    isPackaged: true,
    relaunch: vi.fn(),
    quit: vi.fn()
  }
}))
const bytes = 'demo'
const digest = createHash('sha256').update(bytes).digest('hex')
function asset(kind: string): {
  name: string
  digest: string
  size: number
  browser_download_url: string
} {
  const name = 'niko-karaoke-video-maker-1.2.1-' + kind + '.exe'
  return {
    name,
    digest: 'sha256:' + digest,
    size: bytes.length,
    browser_download_url:
      'https://github.com/NirvanaKaruma/NikoKaraokeVideoMaker/releases/download/v1.2.1/' + name
  }
}
const setup = asset('setup'),
  portable = asset('portable')
const request = vi.fn()
const sender = Object.assign(new EventEmitter(), {
  isDestroyed: () => false,
  send: vi.fn(),
  executeJavaScript: vi.fn(async () => true)
})
let session: UpdateSession
function respond(assets = [portable, setup], tag_name = 'v1.2.1'): void {
  request.mockResolvedValueOnce(Response.json({ tag_name, assets, body: 'a'.repeat(550) }))
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'niko-update-'))
  vi.stubGlobal('fetch', request)
  for (const key of ['NIKO_LAUNCHER', 'NIKO_STAGED', 'NIKO_DIGEST']) vi.stubEnv(key, undefined)
  vi.stubEnv('PORTABLE_EXECUTABLE_FILE', undefined)
  vi.stubEnv('PORTABLE_EXECUTABLE_DIR', undefined)
  session = new UpdateSession(sender as unknown as Electron.WebContents)
})
afterEach(() => {
  sender.emit('destroyed')
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  request.mockReset()
  rmSync(dir, { recursive: true, force: true })
})

it('安装版严格选择 setup，关闭时清理未应用的文件', async () => {
  respond()
  request.mockResolvedValueOnce(new Response(bytes))
  expect(await session.check()).toMatchObject({ assetName: setup.name, notes: 'a'.repeat(500) })
  expect(await session.download()).toEqual({ ok: true })
  expect(request.mock.calls[1][0]).toBe(setup.browser_download_url)
  expect(readdirSync(dir)[0]).toMatch(/-setup\.exe$/)
  sender.emit('destroyed')
  expect(readdirSync(dir)).toEqual([])
})
it('便携版不能回退到安装版，且只识别原始启动器目录', async () => {
  vi.stubEnv('PORTABLE_EXECUTABLE_FILE', join(dir, '中文 & % test.exe'))
  expect(() => updateTarget(process.env)).toThrow('invalid-launcher')
  vi.stubEnv('PORTABLE_EXECUTABLE_DIR', dir)
  respond([setup])
  expect(await session.check()).toMatchObject({ hasUpdate: true, error: 'no-asset' })
  expect((await session.download()).ok).toBe(false)
  respond([setup, portable])
  expect((await session.check()).downloadUrl).toBe(portable.browser_download_url)
})
it.each(['v1.2.1-beta', 'v1.2.0', 'v1.1.1'])('不下载测试版、同版或旧版 %s', async (tag) => {
  respond([setup], tag)
  expect((await session.check()).hasUpdate).toBe(false)
  expect((await session.download()).ok).toBe(false)
})
it('无摘要、错误链接、错误版本的产物不能下载', async () => {
  for (const item of [
    { ...setup, digest: '' },
    { ...setup, browser_download_url: 'https://example.org/other.exe' },
    { ...setup, name: 'other-setup.exe' }
  ]) {
    respond([item])
    expect((await session.check()).ok).toBe(false)
    expect((await session.download()).ok).toBe(false)
  }
  expect(request).toHaveBeenCalledTimes(3)
})
it('流式下载校验长度与摘要，清理失败文件并允许重试，重复点击不会创建第二个任务', async () => {
  respond()
  await session.check()
  for (const [data, error] of [
    ['de', 'size-mismatch'],
    ['demox', 'size-mismatch'],
    ['test', 'sha256-mismatch']
  ]) {
    request.mockResolvedValueOnce(new Response(data))
    expect((await session.download()).error).toBe(error)
    expect(readdirSync(dir)).toEqual([])
  }
  request.mockResolvedValueOnce(new Response(bytes))
  const running = session.download()
  expect((await session.download()).ok).toBe(false)
  expect((await running).ok).toBe(true)
  expect(readdirSync(dir)).toHaveLength(1)
  respond([setup], 'v1.2.0')
  await session.check()
  expect(readdirSync(dir)).toEqual([])
})
it.runIf(process.platform === 'win32')('取消保存后可重试，下载后篡改则拒绝启动', async () => {
  expect((await session.apply()).ok).toBe(false)
  respond()
  request.mockResolvedValueOnce(new Response(bytes))
  await session.check()
  await session.download()
  sender.executeJavaScript.mockResolvedValueOnce(false)
  expect((await session.apply()).error).toBe('not-saved')
  writeFileSync(join(dir, readdirSync(dir)[0]), 'test')
  expect((await session.apply()).error).toBe('sha256-mismatch')
  expect(app.relaunch).not.toHaveBeenCalled()
  expect(app.quit).not.toHaveBeenCalled()
  expect(readdirSync(dir)).toEqual([])
})
it.runIf(process.platform === 'win32').each(['setup', 'portable'])(
  '校验通过仅启动对应类型的更新 %s',
  async (kind) => {
    const launcher = join(dir, 'Niko.exe')
    if (kind === 'portable') {
      vi.stubEnv('PORTABLE_EXECUTABLE_FILE', launcher)
      vi.stubEnv('PORTABLE_EXECUTABLE_DIR', dir)
    }
    respond()
    request.mockResolvedValueOnce(new Response(bytes))
    await session.check()
    await session.download()
    const file = join(dir, readdirSync(dir)[0])
    expect((await session.apply()).ok).toBe(true)
    expect(app.relaunch).toHaveBeenCalledOnce()
    if (kind === 'setup') {
      expect(app.relaunch).toHaveBeenCalledWith({ execPath: file, args: [] })
    } else {
      const opts = vi.mocked(app.relaunch).mock.calls[0][0]
      expect(opts?.execPath).toMatch(/powershell\.exe$/i)
      expect(opts?.args?.join(' ')).not.toContain(launcher)
      expect(process.env.NIKO_LAUNCHER).toBe(launcher)
      expect(process.env.NIKO_STAGED).toBe(file)
      expect(process.env.NIKO_DIGEST).toBe(digest)
    }
    expect(app.quit).toHaveBeenCalledOnce()
  }
)
