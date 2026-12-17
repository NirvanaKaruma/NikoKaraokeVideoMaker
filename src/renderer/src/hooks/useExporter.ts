import { prepareThemeScenes } from '../components/scene/themeArt'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ProjectLayout } from '@shared/layout'
import { RESOLUTIONS } from '@shared/layout'
import type { SpectrumAnalyzer } from '@shared/spectrum'
import type { ExportStageHandle } from '../components/ExportStageHost'
import {
  encodeVideo,
  type ExportFrameMetrics,
  type ExportProgressInfo
} from '../export/exportVideo'
import { t } from '@shared/i18n'

export interface ExporterState extends ExportProgressInfo {
  error: string | null
  outputPath: string | null
  /** 编码阶段的最终统计消息（含 ms/帧） */
  encodeInfo: string | null
  /** P1a 计量：每帧分阶段 p50/p95（导出日志/smoke 报告透传） */
  metrics: ExportFrameMetrics | null
}

export interface UseExporterArgs {
  layout: ProjectLayout
  coverElement: import('./useProject').CanvasImageElement | null
  analyzer: SpectrumAnalyzer | null
  audioFile: File | null
  durationMs: number
  defaultName: string
  ffmpegAvailable: boolean
  /** 输出路径暂存（保存对话框结果 → 合并阶段使用） */
  outputPathRef: React.MutableRefObject<string>
}

/** Windows 路径比较：大小写不敏感、分隔符与结尾斜杠归一 */
export function sameFilePath(a: string, b: string): boolean {
  return (
    a.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() ===
    b.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  )
}

export const IDLE_EXPORT: ExporterState = {
  phase: 'idle',
  encoded: 0,
  total: 0,
  mergePercent: null,
  message: '',
  error: null,
  outputPath: null,
  encodeInfo: null,
  metrics: null
}

/** 窗口显示整数百分比、提示和预计剩余时间，首尾及阶段切换始终立即交付。 */
export function sameEncodingProgress(
  previous: ExportProgressInfo,
  next: ExportProgressInfo
): boolean {
  return (
    previous.phase === 'encoding' &&
    next.phase === 'encoding' &&
    next.total > 0 &&
    previous.total === next.total &&
    next.encoded > 0 &&
    next.encoded < next.total &&
    Math.round((previous.encoded * 100) / previous.total) ===
      Math.round((next.encoded * 100) / next.total) &&
    previous.message === next.message &&
    previous.eta === next.eta
  )
}

/**
 * 导出编排（T18/T19）：保存对话框 → 编码（进度/取消）→ 写临时纯视频 → ffmpeg 合并（进度/取消）。
 */
export function useExporter(args: UseExporterArgs): {
  state: ExporterState
  stageRequest: { width: number; height: number } | null
  onStageReady: (h: ExportStageHandle) => void
  start: () => Promise<void>
  cancel: () => void
  reset: () => void
} {
  const [state, setState] = useState<ExporterState>(IDLE_EXPORT)
  const [stageRequest, setStageRequest] = useState<{ width: number; height: number } | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const mergeIdRef = useRef<string | null>(null)
  const argsRef = useRef(args)

  useEffect(() => {
    argsRef.current = args
  })

  const update = useCallback((patch: Partial<ExporterState>) => {
    setState((s) => ({ ...s, ...patch }))
  }, [])

  const continuePipeline = useCallback(
    async (handle: ExportStageHandle) => {
      const a = argsRef.current
      const layout = a.layout
      const resolution =
        RESOLUTIONS.find((r) => r.id === layout.export.resolutionId) ?? RESOLUTIONS[1]
      const abort = abortRef.current
      if (!abort) return
      let pendingVideo: string | null = null
      try {
        // 1) 编码纯视频（renderer；1.0.0 T7b 流式写盘 = diskName 提供时直落盘，moov 尾置）
        let previous: ExportProgressInfo | undefined
        const result = await encodeVideo({
          layout,
          analyzer: a.analyzer,
          durationMs: a.durationMs,
          resolution,
          stage: handle,
          signal: abort.signal,
          diskName: (layout.texts.songTitle.text || 'video') + '-' + Date.now(),
          onProgress: (p) => {
            if (previous && sameEncodingProgress(previous, p)) return
            previous = p
            update({
              ...p,
              error: null,
              encodeInfo:
                p.phase === 'encoding' && p.encoded === p.total && p.total > 0
                  ? p.message
                  : undefined
            })
          }
        })
        pendingVideo = result.streamPath
        if (abortRef.current !== abort) return
        // 合并只需要编码文件，先卸载大画布。
        setStageRequest(null)
        if (result.metrics) update({ metrics: result.metrics })
        if (!result.buffer && !result.streamPath) {
          update({ phase: 'cancelled', message: t('exporter.exportCancelled') })
          setStageRequest(null)
          return
        }
        if (abort.signal.aborted) {
          update({ phase: 'cancelled', message: t('exporter.exportCancelled') })
          setStageRequest(null)
          return
        }
        // 2) 纯视频：流式已落盘 → 直接给合并器路径；否则内存缓冲写临时文件（main）
        update({ phase: 'merging', mergePercent: 0, message: t('exporter.prepareMerge') })
        const videoPath =
          result.streamPath ??
          (await window.api.exportApi.saveVideo(
            result.buffer ?? new ArrayBuffer(0),
            'video-' + Date.now() + '.mp4'
          ))
        pendingVideo = videoPath
        // 3) 只有内存素材需要传字节。主进程在合并任务内负责落盘和释放。
        if (!a.audioFile) throw new Error(t('exporter.noAudioPath'))
        const audio = window.api.getFilePath(a.audioFile) || {
          name: a.audioFile.name,
          bytes: await a.audioFile.arrayBuffer()
        }
        abort.signal.throwIfAborted()
        // 4) ffmpeg 合并
        const mergeId = crypto.randomUUID()
        mergeIdRef.current = mergeId
        update({ phase: 'merging', mergePercent: 0, message: t('exporter.merging') })
        const off = window.api.exportApi.onMergeProgress((p) => {
          if (abort.signal.aborted) return
          update({ phase: 'merging', mergePercent: p.percent, message: p.message })
        })
        try {
          const res = await window.api.exportApi.merge({
            mergeId,
            videoPath,
            audio,
            outputPath: a.outputPathRef.current ?? '',
            durationMs: a.durationMs,
            audioEngine: {
              leadMs: layout.audio.leadMs,
              fadeInSec: layout.audio.fadeInSec,
              fadeOutSec: layout.audio.fadeOutSec
            }
          })
          pendingVideo = null // 主进程已在合并结束时释放
          abort.signal.throwIfAborted()
          if (!res.ok) throw new Error(res.error ?? t('exporter.mergeFailed'))
        } finally {
          off()
          if (mergeIdRef.current === mergeId) mergeIdRef.current = null
        }
        // 保留编码阶段的真实帧数（包含前导），不要按原曲时长重新估算。
        update({
          phase: 'done',
          encoded: result.metrics?.frames ?? previous?.total ?? 0,
          total: result.metrics?.frames ?? previous?.total ?? 0,
          mergePercent: 100,
          message: t('exporter.exportDone', { path: a.outputPathRef.current ?? '' })
        })
      } catch (e) {
        if (abortRef.current !== abort) return
        if (abort.signal.aborted) {
          update({ phase: 'cancelled', message: t('exporter.exportCancelled') })
        } else {
          const msg = e instanceof Error ? e.message : String(e)
          update({ phase: 'error', error: msg, message: t('exporter.exportFailed') })
        }
      } finally {
        // 编码已完成但音频读取失败、取消或 IPC 异常时，合并任务可能还没有接管视频。
        if (pendingVideo)
          await window.api.exportApi.discardVideo(pendingVideo).catch(() => undefined)
        if (abortRef.current === abort) setStageRequest(null)
      }
    },
    [update]
  )

  const onStageReady = useCallback(
    (h: ExportStageHandle) => {
      void continuePipeline(h)
    },
    [continuePipeline]
  )

  const start = useCallback(async () => {
    const a = argsRef.current
    if (!a.ffmpegAvailable) {
      setState({ ...IDLE_EXPORT, phase: 'error', error: t('exporter.noFfmpeg') })
      return
    }
    if (!a.audioFile || !a.analyzer) {
      setState({ ...IDLE_EXPORT, phase: 'error', error: t('exporter.needAudio') })
      return
    }
    const resolution =
      RESOLUTIONS.find((r) => r.id === a.layout.export.resolutionId) ?? RESOLUTIONS[1]
    const outputPath = await window.api.exportApi.pickOutput(
      a.defaultName || t('exporter.unnamedSong')
    )
    if (!outputPath) return
    // 输出路径与音频源文件相同 → ffmpeg 无法原地覆盖输入（合并必然失败），提前拦截给出可读提示
    if (a.audioFile) {
      const audioPath = window.api.getFilePath(a.audioFile)
      if (audioPath && sameFilePath(outputPath, audioPath)) {
        setState({
          ...IDLE_EXPORT,
          phase: 'error',
          error: t('exporter.sameFile')
        })
        return
      }
    }
    const abort = new AbortController()
    abortRef.current = abort
    a.outputPathRef.current = outputPath
    setState({ ...IDLE_EXPORT, phase: 'preparing', message: t('exporter.preparing'), outputPath })
    try {
      await prepareThemeScenes(a.layout)
    } catch (error) {
      if (!abort.signal.aborted && abortRef.current === abort)
        update({ phase: 'error', error: String(error) })
      return
    }
    if (abort.signal.aborted || abortRef.current !== abort) return
    setStageRequest({ width: resolution.width, height: resolution.height })
  }, [update])

  const cancel = useCallback(() => {
    abortRef.current?.abort()
    if (mergeIdRef.current) {
      void window.api.exportApi.cancelMerge(mergeIdRef.current)
    }
    update({ phase: 'cancelled', message: t('exporter.exportCancelled') })
  }, [update])

  const reset = useCallback(() => {
    setState(IDLE_EXPORT)
  }, [])

  return { state, stageRequest, onStageReady, start, cancel, reset }
}
