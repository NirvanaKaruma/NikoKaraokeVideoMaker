import { app, ipcMain } from 'electron'
import { createReadStream, promises as fs, unlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { pipeline } from 'node:stream/promises'
import { IPC } from '../shared/ipc'
import { parseRelease, type DownloadProgress, type UpdateCheckResult } from '../shared/updater'
import { launchUpdate, releaseAssetName, updateTarget, type UpdateTarget } from './installUpdate'
import { isSmokeMode } from './smoke/options'

const repo = 'NirvanaKaruma/NikoKaraokeVideoMaker'
interface Offer {
  target: UpdateTarget
  url: string
  digest: string
  size: number
}
type ActionResult = { ok: boolean; error?: string }

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** 一个窗口一次只处理一个操作，重新检查即废弃上次下载。渲染层不能指定下载或执行路径。 */
export class UpdateSession {
  private offer?: Offer
  private staged?: string
  private busy = false
  private readonly controller = new AbortController()

  constructor(private readonly sender: Electron.WebContents) {
    sender.once('destroyed', () => {
      this.controller.abort()
      this.clearFile()
    })
  }

  private clearFile(): void {
    if (!this.staged) return
    try {
      unlinkSync(this.staged)
    } catch (e) {
      console.warn('[updater]', message(e))
    }
    this.staged = undefined
  }

  async check(): Promise<UpdateCheckResult> {
    const current = app.getVersion()
    const failure = { ok: false, current, latest: current, hasUpdate: false }
    if (this.busy) return { ...failure, error: 'busy' }
    this.busy = true
    this.offer = undefined
    this.clearFile()
    try {
      const target = updateTarget(process.env)
      const response = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
        headers: {
          'User-Agent': 'niko-karaoke-video-maker-updater',
          Accept: 'application/vnd.github+json'
        },
        signal: AbortSignal.any([this.controller.signal, AbortSignal.timeout(15000)])
      })
      if (!response.ok) throw new Error('github-' + response.status)
      const result = parseRelease(await response.json(), current, target.kind)
      if (!result.downloadUrl) return result
      const name = releaseAssetName(result.latest, target.kind)
      const url = `https://github.com/${repo}/releases/download/v${result.latest}/${name}`
      if (
        result.assetName !== name ||
        result.downloadUrl !== url ||
        !result.sizeBytes ||
        result.sizeBytes <= 0
      )
        throw new Error('invalid-asset')
      if (!result.sha256 || !/^[a-f0-9]{64}$/i.test(result.sha256)) throw new Error('no-sha256')
      this.offer = { target, url, digest: result.sha256.toLowerCase(), size: result.sizeBytes }
      return result
    } catch (e) {
      return { ...failure, error: message(e) }
    } finally {
      this.busy = false
    }
  }

  async download(): Promise<ActionResult> {
    const offer = this.offer
    if (this.busy || !offer || this.staged) return { ok: false, error: 'no-offer' }
    this.busy = true
    let receivedBytes = 0
    let last = -1
    const notify = (phase: DownloadProgress['phase']): void => {
      const percent = Math.round((100 * receivedBytes) / offer.size)
      if (this.sender.isDestroyed() || (phase === 'downloading' && percent === last)) return
      last = percent
      this.sender.send(IPC.updaterDownloadProgress, {
        phase,
        percent,
        receivedBytes,
        totalBytes: offer.size
      })
    }
    try {
      notify('connecting')
      const res = await fetch(offer.url, {
        signal: AbortSignal.any([this.controller.signal, AbortSignal.timeout(15 * 60 * 1000)])
      })
      if (res.status !== 200 || !res.body) throw new Error('http-' + res.status)
      const dir =
        offer.target.kind === 'portable' ? dirname(offer.target.launcher) : app.getPath('temp')
      const file = join(
        dir,
        'niko-' + randomUUID() + (offer.target.kind === 'portable' ? '.pending' : '-setup.exe')
      )
      const hash = createHash('sha256')
      // 先独占创建再读取响应，否则首块就超长时 pipeline 可能早于 open 事件失败。
      const handle = await fs.open(file, 'wx')
      this.staged = file
      const output = handle.createWriteStream()
      await pipeline(
        res.body,
        async function* (source) {
          for await (const chunk of source) {
            receivedBytes += chunk.length
            if (receivedBytes > offer.size) throw new Error('size-mismatch')
            hash.update(chunk)
            notify('downloading')
            yield chunk
          }
        },
        output
      )
      notify('verifying')
      if (receivedBytes !== offer.size) throw new Error('size-mismatch')
      if (hash.digest('hex') !== offer.digest) throw new Error('sha256-mismatch')
      this.controller.signal.throwIfAborted()
      notify('done')
      return { ok: true }
    } catch (e) {
      this.clearFile()
      notify('error')
      return { ok: false, error: message(e) }
    } finally {
      this.busy = false
    }
  }

  async apply(): Promise<ActionResult> {
    if (!app.isPackaged || isSmokeMode || process.platform !== 'win32')
      return { ok: false, error: 'not-packaged' }
    const file = this.staged
    const offer = this.offer
    if (this.busy || !offer || !file) return { ok: false, error: 'not-ready' }
    this.busy = true
    try {
      // 保存取消、保存失败或导出进行中都保留现场，允许重新点击。
      if ((await this.sender.executeJavaScript('window.__prepareUpdate()')) !== true)
        return { ok: false, error: 'not-saved' }
      const hash = createHash('sha256')
      for await (const data of createReadStream(file)) hash.update(data)
      if (hash.digest('hex') !== offer.digest) throw new Error('sha256-mismatch')
      if ((await this.sender.executeJavaScript('window.__canUpdate()')) !== true)
        return { ok: false, error: 'not-saved' }
      launchUpdate(offer.target, file, offer.digest)
      this.staged = undefined
      this.offer = undefined
      app.quit()
      return { ok: true }
    } catch (e) {
      this.clearFile()
      return { ok: false, error: message(e) }
    } finally {
      this.busy = false
    }
  }
}

export function registerUpdaterIpc(): void {
  const sessions = new WeakMap<Electron.WebContents, UpdateSession>()
  function session(sender: Electron.WebContents): UpdateSession {
    let value = sessions.get(sender)
    if (!value) {
      value = new UpdateSession(sender)
      sessions.set(sender, value)
    }
    return value
  }
  ipcMain.handle(IPC.updaterCheck, (e) => session(e.sender).check())
  ipcMain.handle(IPC.updaterDownload, (e) => session(e.sender).download())
  ipcMain.handle(IPC.updaterApply, (e) => session(e.sender).apply())
}
