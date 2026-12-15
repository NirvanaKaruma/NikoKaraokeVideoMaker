import { app, ipcMain } from 'electron'
import { createWriteStream, promises as fs } from 'fs'
import { join } from 'path'
import { spawn } from 'child_process'
import { pipeline } from 'stream/promises'
import { withAudioFile } from './audioInput'
import type { AudioInput } from '../shared/ffmpeg'
import { IPC } from '../shared/ipc'
import { getFFmpegPath, probeMediaDurationSec } from './ffmpeg'

/** 解码会话：token → 临时 PCM 文件（P0 重构后无子进程流控；dispose 清理） */
interface AudioDecodeSession {
  proc: import('child_process').ChildProcess | null
  tmpPath: string
  fh: import('fs/promises').FileHandle | null
  size: number
  sampleRate: number
  channels: number
  cancelled: boolean
  /** spawn 时同步注册的 'close' 承诺（dispose 等它——在途退出也无 TOCTOU 丢失） */
  closedP: Promise<number | null> | null
}
const audioDecodeSessions = new Map<string, AudioDecodeSession>()
/** 单块 PCM 字节数：4MB 分块拉取（渲染侧 transfer 进 Worker，块间让出事件循环） */
const PCM_CHUNK_BYTES = 4 * 1024 * 1024

// 在写入内存素材之前排序，防止先发起的慢请求反过来取消新素材。
let latestDecodeRequest = 0

const pcmTempPath = (token: string): string =>
  join(app.getPath('temp'), 'niko-audio-' + token + '.pcmf32le')

/**
 * P0 结构重构：ffmpeg f32le stdout → 临时 PCM 文件（Node pipeline 文档化背压——删除全部手写
 * 池化/pause/resume 流控，截断与块边界卡顿由构造消灭）。start 异步等待解码完成（IPC invoke 等待，
 * 渲染侧 UI 不受影响；60min ≈ 1.27GB 落盘、读毕即删）。新请求 kill 旧请求（重复导入不叠加）。
 */
async function startAudioDecode(
  sender: Electron.IpcMainInvokeEvent,
  path: string,
  request: number
): Promise<{
  ok: boolean
  token?: string
  path?: string
  byteLength?: number
  sampleRate?: number
  channels?: number
  error?: string
}> {
  const ff = await getFFmpegPath()
  if (!ff) return { ok: false, error: 'no-ffmpeg' }
  if (request !== latestDecodeRequest) return { ok: false, error: 'cancelled' }
  // 新会话开始前也要释放旧文件句柄，否则正在分块读取的临时文件会留在磁盘。
  await Promise.all(Array.from(audioDecodeSessions.keys(), disposeAudioDecode))
  if (request !== latestDecodeRequest) return { ok: false, error: 'cancelled' }
  const token = sender.sender.id + '-' + crypto.randomUUID()
  const tmpPath = pcmTempPath(token)
  const session: AudioDecodeSession = {
    proc: null,
    tmpPath,
    fh: null,
    size: 0,
    sampleRate: 44100,
    channels: 2,
    cancelled: false,
    closedP: null
  }
  audioDecodeSessions.set(token, session)
  const proc = spawn(
    ff,
    [
      '-hide_banner',
      '-nostdin',
      '-i',
      path,
      '-vn',
      '-f',
      'f32le',
      '-acodec',
      'pcm_f32le',
      '-ar',
      '44100',
      '-ac',
      '2',
      'pipe:1'
    ],
    { windowsHide: true }
  )
  session.proc = proc
  let errTail = ''
  proc.stderr.on('data', (d: Buffer) => {
    errTail = String(d).slice(-500)
  })
  const closeP = new Promise<number | null>((res) => {
    proc.once('error', (error) => {
      errTail = error.message
    })
    proc.once('close', res)
  })
  session.closedP = closeP
  try {
    await pipeline(proc.stdout, createWriteStream(tmpPath, { flags: 'w' }))
    const code = await closeP
    if (session.cancelled) {
      await fs.unlink(tmpPath).catch(() => undefined)
      audioDecodeSessions.delete(token)
      return { ok: false, error: 'cancelled' }
    }
    if (code !== 0) {
      await fs.unlink(tmpPath).catch(() => undefined)
      audioDecodeSessions.delete(token)
      return { ok: false, error: errTail || 'decode-failed' }
    }
    const st = await fs.stat(tmpPath)
    session.size = st.size
    return {
      ok: true,
      token,
      path: tmpPath,
      byteLength: session.size,
      sampleRate: session.sampleRate,
      channels: session.channels
    }
  } catch (err) {
    session.cancelled = true
    if (proc.exitCode === null) proc.kill()
    await closeP
    await fs.unlink(tmpPath).catch(() => undefined)
    audioDecodeSessions.delete(token)
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

/** 按偏移分块读取已解码 PCM（文件句柄会话内缓存；EOF 由 offset+bytesRead ≥ size 判定） */
async function readPcmChunk(
  token: string,
  offset: number,
  length: number
): Promise<{ ok: boolean; bytes?: ArrayBuffer; eof?: boolean; error?: string }> {
  const s = audioDecodeSessions.get(token)
  if (!s) return { ok: false, error: 'gone' }
  try {
    const fh = s.fh ?? (s.fh = await fs.open(s.tmpPath, 'r'))
    const want = Math.max(0, Math.min(PCM_CHUNK_BYTES, length, s.size - offset))
    if (want <= 0) return { ok: true, bytes: new ArrayBuffer(0), eof: true }
    const bytes = new ArrayBuffer(want)
    const buf = new Uint8Array(bytes)
    // 短读不能拆散一个交错声道帧。常规路径只分配一次，直接交给 IPC。
    let used = 0
    while (used < want) {
      const { bytesRead } = await fh.read(buf, used, want - used, offset + used)
      if (!bytesRead) return { ok: false, error: 'incomplete-pcm' }
      used += bytesRead
    }
    return { ok: true, bytes, eof: offset + used >= s.size }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

/**
 * 读毕/中断清理：关句柄、删临时文件、移除会话（幂等）。
 * ⚠ Windows：子进程未退出前写入流仍持有临时文件 → 必须先 kill 并 await 'close' 再 unlink，
 * 否则 unlink 静默失败留下孤儿文件（decode 中取消的必然路径）。
 */
async function disposeAudioDecode(token: string): Promise<void> {
  const s = audioDecodeSessions.get(token)
  if (!s) return
  s.cancelled = true
  if (s.proc && s.proc.exitCode === null) {
    s.proc.kill()
    if (s.closedP) await s.closedP.catch(() => null)
  }
  await s.fh?.close().catch(() => undefined)
  s.fh = null
  await fs.unlink(s.tmpPath).catch(() => undefined)
  audioDecodeSessions.delete(token)
}

/** 解码中断：kill 子进程（等退出）+ 删临时文件 + 清会话（渲染侧切换音频/新建项目时调用） */
async function cancelAudioDecode(token: string): Promise<void> {
  await disposeAudioDecode(token)
}

export function registerAudioIpc(): void {
  ipcMain.handle(IPC.audioDecodeStart, async (e, input: AudioInput) => {
    if (!input) return { ok: false, error: 'bad-path' }
    const request = ++latestDecodeRequest
    return withAudioFile(input, join(app.getPath('temp'), 'niko-export'), (path) =>
      startAudioDecode(e, path, request)
    )
  })

  ipcMain.handle(IPC.audioDecodeRead, (_e, token: string, offset: number, length: number) =>
    readPcmChunk(String(token), Number(offset) || 0, Number(length) || PCM_CHUNK_BYTES)
  )

  ipcMain.handle(IPC.audioDecodeDispose, (_e, token: string) => disposeAudioDecode(String(token)))

  ipcMain.handle(IPC.audioDecodeCancel, (_e, token: string) => cancelAudioDecode(String(token)))

  // 0.7.0 超长音频护栏：导入前探测容器头时长（不解码；ffmpeg 不可用/解析失败 → null 由调用方走原路径）
  ipcMain.handle(IPC.audioProbeDuration, async (_e, path: string): Promise<number | null> => {
    if (typeof path !== 'string' || !path) return null
    try {
      const ffmpegPath = await getFFmpegPath()
      if (!ffmpegPath) return null
      return await probeMediaDurationSec(ffmpegPath, path)
    } catch {
      return null
    }
  })
}
