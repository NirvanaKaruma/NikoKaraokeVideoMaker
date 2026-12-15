import { isSmokeExport, smokeDir } from './smoke/options'
import { app, dialog, BrowserWindow, ipcMain } from 'electron'
import { promises as fs } from 'fs'
import { join } from 'path'
import { IPC } from '../shared/ipc'
import { t } from '../shared/i18n'
import {
  type MergeProgress,
  type MergeRequest,
  buildAudioFilter,
  mergeProgressPercent
} from '../shared/ffmpeg'
import { trackTempVideo, releaseTempVideo, withVideoOutput } from './tempVideo'
import { withAudioFile } from './audioInput'
import { getFFmpegPath, runFfmpeg } from './ffmpeg'

interface MergeInvoke extends MergeRequest {
  mergeId: string
}

/** 合并任务句柄（按 mergeId 取消） */
const mergeHandles = new Map<string, AbortController>()

export function registerExportIpc(): void {
  ipcMain.handle(IPC.exportPickOutput, async (e, defaultName: string) => {
    // 无头导出自测：直接落到 TEST-ARTIFACTS
    if (isSmokeExport) {
      const dir = join(smokeDir, 'TEST-ARTIFACTS')
      await fs.mkdir(dir, { recursive: true })
      return join(dir, (defaultName || 'smoke') + '.mp4')
    }
    const win = BrowserWindow.fromWebContents(e.sender)
    const opts = {
      title: t('dialogs.exportVideo'),
      defaultPath: (defaultName || '未命名歌曲') + '.mp4',
      filters: [{ name: t('dialogs.mp4Filter'), extensions: ['mp4'] }]
    }
    const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    return res.canceled ? null : (res.filePath ?? null)
  })

  ipcMain.handle(IPC.exportSaveVideo, async (_e, buffer: ArrayBuffer) => {
    const dir = join(app.getPath('temp'), 'niko-export')
    await fs.mkdir(dir, { recursive: true })
    const path = join(dir, 'niko-video-' + crypto.randomUUID() + '.mp4')
    await fs.writeFile(path, Buffer.from(buffer), { flag: 'wx' })
    return trackTempVideo(path)
  })

  ipcMain.handle(IPC.exportDiscardVideo, (_e, path: string) => releaseTempVideo(path))

  // 工程自测用的外部素材需要跨多次保存、打开，生命周期与单次解码或导出无关。
  ipcMain.handle(IPC.exportSaveAudio, async (_e, buffer: ArrayBuffer, name: string) => {
    const dir = join(app.getPath('temp'), 'niko-export')
    await fs.mkdir(dir, { recursive: true })
    const path = join(dir, name)
    await fs.writeFile(path, Buffer.from(buffer))
    return path
  })

  ipcMain.handle(IPC.exportMerge, async (e, req: MergeInvoke) => {
    const controller = new AbortController()
    const { signal } = controller
    mergeHandles.set(req.mergeId, controller)
    try {
      const ffmpegPath = await getFFmpegPath()
      if (!ffmpegPath) return { ok: false, error: t('ffmpeg.noAvailable') }
      signal.throwIfAborted()
      return await withAudioFile(req.audio, join(app.getPath('temp'), 'niko-export'), (audioPath) =>
        mergeMedia(e.sender, ffmpegPath, req, audioPath, signal)
      )
    } finally {
      mergeHandles.delete(req.mergeId)
      // 合并前准备失败或中途取消时也要释放已编码的临时视频。
      await releaseTempVideo(req.videoPath)
    }
  })

  ipcMain.handle(IPC.exportMergeCancel, (_e, mergeId: string) => {
    mergeHandles.get(mergeId)?.abort()
    return true
  })
}

async function mergeMedia(
  sender: Electron.WebContents,
  ffmpegPath: string,
  req: MergeInvoke,
  audioPath: string,
  signal: AbortSignal
): Promise<{ ok: boolean; error?: string }> {
  signal.throwIfAborted()
  // 兜底：输出文件 = 音频源文件 → ffmpeg 无法原地覆盖输入，直接给出可读错误
  const same = (a: string, b: string): boolean =>
    a.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() ===
    b.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  if (same(req.outputPath, audioPath)) {
    return { ok: false, error: t('ffmpeg.mergeFailSameFile') }
  }
  try {
    return await withVideoOutput(req.outputPath, signal, async (pending) => {
      signal.throwIfAborted()
      // 0.7.0 音频工程：淡入淡出（歌曲本体）→ 前导 adelay+apad；全 0 时不追加 -af（与 0.6.5 一致）
      const audioFilter = req.audioEngine
        ? buildAudioFilter(
            req.audioEngine.leadMs,
            req.audioEngine.fadeInSec,
            req.audioEngine.fadeOutSec,
            req.durationMs / 1000
          )
        : ''
      const args = [
        '-y',
        '-i',
        req.videoPath,
        '-i',
        audioPath,
        '-map',
        '0:v:0',
        '-map',
        '1:a:0',
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        ...(audioFilter ? ['-af', audioFilter] : []),
        // 两路输入都有限。视频按帧取整，不能用较短的音轨截断最后一个视频包。
        '-movflags',
        '+faststart',
        '-progress',
        'pipe:1',
        '-nostats',
        pending
      ]
      const run = runFfmpeg(ffmpegPath, args, {
        onStdoutLine: (line) => {
          const percent = mergeProgressPercent(line, req.durationMs, req.audioEngine?.leadMs)
          if (percent !== null && !sender.isDestroyed() && !signal.aborted) {
            const progress: MergeProgress = { percent, message: t('ffmpeg.mergeProgress') }
            sender.send(IPC.exportMergeProgress, progress)
          }
        }
      })
      signal.addEventListener('abort', run.kill, { once: true })
      const res = await run.promise
      signal.removeEventListener('abort', run.kill)
      signal.throwIfAborted()
      if (res.code !== 0) {
        const tail = (res.stderr || res.stdout).slice(-600)
        const stderr = res.stderr || ''
        const mapFfmpegError = (s: string): string => {
          if (/same as Input|cannot edit existing files in-place/.test(s)) {
            return t('ffmpeg.mergeFailSameFile')
          }
          if (/Permission denied|Access is denied/.test(s)) {
            return t('ffmpeg.mergeFailPermission')
          }
          if (/No space left on device/.test(s)) {
            return t('ffmpeg.mergeFailDisk')
          }
          if (/does not contain any stream|Stream map.*matches no streams/.test(s)) {
            return t('ffmpeg.mergeFailNoStream')
          }
          return ''
        }
        const hint = mapFfmpegError(stderr)
        return { ok: false, error: hint || t('ffmpeg.mergeFailGeneric', { tail }) }
      }
      return { ok: true }
    })
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY')
      return { ok: false, error: t('ffmpeg.mergeFailPermission') }
    if (code === 'ENOSPC') return { ok: false, error: t('ffmpeg.mergeFailDisk') }
    throw error
  }
}
