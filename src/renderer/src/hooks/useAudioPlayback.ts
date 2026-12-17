import { useCallback, useEffect, useRef, useState } from 'react'
import { previewFrameTime } from '@shared/frameTime'
import type { VisualizerConfig } from '@shared/layout'
import { createSpectrumAnalyzer, mixToMono, type SpectrumAnalyzer } from '@shared/spectrum'
import type { SmoothFxState } from '@shared/fx'
import { frameBars, seekFrameBars } from '@shared/frameAudio'
import { AUDIO_DURATION_REJECT_SEC, audioDurationPolicy } from '@shared/audioGuard'
import { placeholderBars } from '@shared/color'
import { t } from '@shared/i18n'
import { detectMusicStartSec } from '@shared/beatDetect'
import { decodePcmStream, type PcmAudio } from './decodePcmStream'

export type AudioStatus = 'empty' | 'loading' | 'ready' | 'error'

export interface PlaybackApi {
  status: AudioStatus
  error: string | null
  /** 音频本体时长（秒）——导出/编码用（不含前导） */
  duration: number
  /** 播放时间轴总长（音频 + 前导，秒）——进度/seek 显示用（所见即所得） */
  timelineDuration: number
  currentTime: number
  /** 播放头到达终点后，画布停在最后一个可导出的采样点。 */
  frameTime: number
  isPlaying: boolean
  /** 0–1 频谱柱高度（长度 = config.barCount）；无音频时为占位柱 */
  bars: number[]
  /** 共享频谱分析器（导出编码使用）；无音频时为 null */
  analyzer: SpectrumAnalyzer | null
  /** 超长音频警告（0.7.0：>40min 提示；null = 无警告） */
  warning: string | null
  play: () => void
  pause: () => void
  seek: (t: number) => void
  /** 1.2.0 音乐起点检测：返回「前奏空白秒数」（无音频/全静音 → 0） */
  detectMusicStart: () => number
}

/**
 * 音频播放 + 频谱驱动（M3/T14）。
 * - 解码：分块写入播放和分析缓冲，必要时使用 Web Audio 整文件解码
 * - 播放：AudioBufferSourceNode 手动控制（offset 记录实现暂停/续播/seek），播完停止
 * - 频谱：rAF 每帧 spectrumAt(currentTime) + 时间平滑；seek 后立即刷新
 */
export function useAudioPlayback(
  audioFile: File | null,
  config: VisualizerConfig,
  /** 播放中走命令式更新（绕过 React 每帧重渲染）；缺省回退 setBars */
  barsSink?: { current: ((bars: number[]) => void) | null },
  /** 播放中同步帧时间（动效：flow 相位等） */
  frameTSink?: { current: ((t: number) => void) | null },
  /** 播放中同步帧时间（动效：背景/主图/文本层每帧更新）；第二参 audioT 为音频轴（预览 = t） */
  layerFxSink?: { current: ((t: number, audioT?: number) => void) | null },
  /** 播放时间值盒（CanvasFX overlay 等 rAF 自绘组件读取最新 t） */
  timeBoxRef?: { current: number },
  /** 前导留白（0.7.0，ms）：播放时间轴含前导——前奏黑场/标题卡 + 音乐延后（与导出一致）；0 = 旧行为 */
  leadMs = 0,
  /** 预览音量（1.0.0 设置重构）：0–1；仅扬声器输出（频谱/导出不受影响）；运行时即时生效 */
  volume = 1,
  configAt?: (time: number) => VisualizerConfig,
  fps = 30
): PlaybackApi {
  const ctxRef = useRef<AudioContext | null>(null)
  const bufferRef = useRef<AudioBuffer | null>(null)
  const analyzerRef = useRef<SpectrumAnalyzer | null>(null)
  /** 解码后的 mono PCM（1.2.0 音乐起点检测；运行时只读不复制） */
  const monoRef = useRef<Float32Array | null>(null)
  const monoSrRef = useRef(0)
  const sourceRef = useRef<AudioBufferSourceNode | null>(null)
  /** 预览增益节点：src → gain → destination（0 音量时 src 仍跑——频谱不动；close 时释放） */
  const gainRef = useRef<GainNode | null>(null)
  const volumeRef = useRef(volume)
  const startedAtRef = useRef(0)
  const offsetRef = useRef(0)
  const playingRef = useRef(false)
  const manualStopRef = useRef(false)
  const smoothFxRef = useRef<SmoothFxState>({ prev: null, peak: null })
  const fpsRef = useRef(fps)
  const configAtRef = useRef(configAt)
  const configRef = useRef(config)
  /** 前导秒（ref 化：rAF/回调里读到最新值；0 = 无前导） */
  const leadSecRef = useRef(Math.max(0, leadMs) / 1000)
  // 预览音量生效（ref 化避免每次渲染重建 gain；播放中调音量即时改变响度）
  useEffect(() => {
    volumeRef.current = volume
    const g = gainRef.current
    if (g) g.gain.value = Math.min(1, Math.max(0, volume))
  }, [volume])
  const sinkRef = useRef(barsSink)
  const frameTSinkRef = useRef(frameTSink)
  const layerFxSinkRef = useRef(layerFxSink)
  const timeBoxRefStable = useRef(timeBoxRef)
  useEffect(() => {
    timeBoxRefStable.current = timeBoxRef
  }, [timeBoxRef])

  useEffect(() => {
    sinkRef.current = barsSink
  }, [barsSink])

  useEffect(() => {
    frameTSinkRef.current = frameTSink
  }, [frameTSink])

  useEffect(() => {
    layerFxSinkRef.current = layerFxSink
  }, [layerFxSink])

  const [status, setStatus] = useState<AudioStatus>('empty')
  const [error, setError] = useState<string | null>(null)
  const [warning, setWarning] = useState<string | null>(null)
  const [duration, setDuration] = useState(0)
  const [currentTime, setCurrentTime] = useState(0)
  const [isPlaying, setIsPlaying] = useState(false)
  const [bars, setBars] = useState<number[]>(() => placeholderBars(config.barCount))
  const [analyzer, setAnalyzer] = useState<SpectrumAnalyzer | null>(null)

  useEffect(() => {
    configRef.current = config
    configAtRef.current = configAt
    fpsRef.current = fps
  }, [config, configAt, fps])

  const ensureCtx = (): AudioContext | null => {
    if (!ctxRef.current) {
      try {
        ctxRef.current = new AudioContext()
      } catch {
        return null
      }
    }
    return ctxRef.current
  }

  /** 频率范围校验（与 spectrum.ts 同一钳制逻辑，供解码/配置同步共用） */
  const normalizeFreqRange = useCallback((freqMin: number, freqMax: number, sampleRate: number) => {
    const half = sampleRate > 0 ? sampleRate / 2 : 24000
    const lo = Math.max(1, Math.min(freqMin, half - 1))
    let hi = Math.min(half, Math.max(freqMax, lo + 1))
    if (hi <= lo) hi = Math.min(half, lo + 1)
    return { freqMin: lo, freqMax: hi }
  }, [])

  /** t = 播放时间轴（含前导，秒）；音频驱动量 = t − 前导（与导出 audioT 同口径，所见即所得） */
  const computeBars = useCallback((t: number, viaState: boolean) => {
    if (timeBoxRefStable.current) timeBoxRefStable.current.current = t
    const an = analyzerRef.current
    if (!an) return
    const configAtTime = configAtRef.current ?? (() => configRef.current)
    const arr = viaState
      ? seekFrameBars(an, configAtTime, t, leadSecRef.current, fpsRef.current, smoothFxRef.current)
      : frameBars(an, configAtTime(t), t - leadSecRef.current, smoothFxRef.current)
    if (viaState || !sinkRef.current?.current) {
      setBars(arr) // 命令式通道失效时回退 React state（预览始终更新）
    } else {
      sinkRef.current.current(arr)
    }
  }, [])

  const displayFrame = useCallback(
    (time: number, viaState: boolean) => {
      const lead = leadSecRef.current
      const frame = previewFrameTime(time, bufferRef.current?.duration ?? 0, lead, fpsRef.current)
      const audioT = Math.max(0, frame - lead)
      setCurrentTime(time)
      computeBars(frame, viaState)
      frameTSinkRef.current?.current?.(audioT)
      layerFxSinkRef.current?.current?.(frame, audioT)
    },
    [computeBars]
  )

  /** 从播放时间轴位置 offset（含前导）起播：前导内 → 音乐延后当秒数；跨过前导 → 立即从音频 offset 播 */
  const startSource = useCallback(
    (ctx: AudioContext, offset: number): void => {
      const buf = bufferRef.current
      if (!buf) return
      const src = ctx.createBufferSource()
      src.buffer = buf
      let g = gainRef.current
      if (!g || g.context !== ctx) {
        g = ctx.createGain()
        g.gain.value = volumeRef.current
        g.connect(ctx.destination)
        gainRef.current = g
      }
      src.connect(g)
      manualStopRef.current = false
      const lead = leadSecRef.current
      // AudioBufferSourceNode.start(when, offset)：when 未来 = 前导剩余；offset = 音频内位置
      src.start(ctx.currentTime + Math.max(0, lead - offset), Math.max(0, offset - lead))
      src.onended = () => {
        // 身份守卫：seek/暂停替换过的旧音源的事件一律忽略（曾误判为自然播完）
        if (src !== sourceRef.current) return
        sourceRef.current = null
        if (!manualStopRef.current) {
          // 自然播完：停止，指针停在时间轴结尾（Q5：播完停止不循环；含前导总长）
          playingRef.current = false
          const timeline = buf.duration + leadSecRef.current
          offsetRef.current = timeline
          setIsPlaying(false)
          displayFrame(timeline, true)
        }
      }
      startedAtRef.current = ctx.currentTime
      sourceRef.current = src
      playingRef.current = true
      setIsPlaying(true)
    },
    [displayFrame]
  )

  // 解码（音频文件变化时）：统一走异步路径，cancelled 守护竞态。
  // 路径①：ffmpeg 子进程流式解码（首选）→ Worker 纯数据拆声道/混音 → 主线程 createBuffer；
  // 路径②（无 ffmpeg / ①失败时）：主线程 decodeAudioData（解码在 Chromium 内部异步完成）。
  useEffect(() => {
    let cancelled = false
    const abort = new AbortController()
    // 换曲或新建时立即断开旧音源，旧时钟、分析器和上次的峰值都不能沿用。
    playingRef.current = false
    bufferRef.current = null
    analyzerRef.current = null
    monoRef.current = null
    monoSrRef.current = 0
    offsetRef.current = 0
    smoothFxRef.current = { prev: null, peak: null }
    if (timeBoxRefStable.current) timeBoxRefStable.current.current = 0
    void (async () => {
      // 同一轮内反复切换时只为最后一首解码和更新 UI。
      await Promise.resolve()
      if (cancelled) return
      setIsPlaying(false)
      setDuration(0)
      setCurrentTime(0)
      setAnalyzer(null)
      setBars(placeholderBars(configRef.current.barCount))
      setError(null)
      setWarning(null)
      setStatus(audioFile ? 'loading' : 'empty')
      if (!audioFile) return
      try {
        // 0.7.0 超长音频护栏：ffmpeg -i 探测容器头时长（不解码，~百毫秒）→ >60min 直接拒绝。
        // 探测在读取 file.arrayBuffer 之前进行（超长文件的字节读入本身也是内存压力）。
        const filePath = window.api.getFilePath(audioFile)
        if (filePath) {
          const durProbe = await window.api.project.audioProbeDuration(filePath)
          if (cancelled) return
          const policy = durProbe != null && durProbe > 0 ? audioDurationPolicy(durProbe) : 'ok'
          if (policy === 'reject') {
            bufferRef.current = null
            analyzerRef.current = null
            offsetRef.current = 0
            setDuration(0)
            setCurrentTime(0)
            setStatus('error')
            setError(t('audio.tooLong', { mins: Math.round(AUDIO_DURATION_REJECT_SEC / 60) }))
            return
          }
          if (policy === 'warn') {
            setWarning(t('audio.longWarn', { mins: Math.round((durProbe ?? 0) / 60) }))
          }
        }
        let ab: ArrayBuffer | undefined
        const ctx = ensureCtx()
        if (!ctx) throw new Error(t('playback.noWebAudio'))
        let result: PcmAudio | null = null
        // 文件路径为空时主进程只在本次解码期间保留临时输入。失败时复用原字节回退。
        try {
          if (!filePath) ab = await audioFile.arrayBuffer()
          if (cancelled) return
          const input = ab ? { name: audioFile.name, bytes: ab } : filePath
          result = await decodePcmStream(input, ctx, abort.signal)
        } catch (error) {
          if (cancelled) return
          // 超长文件不能走整文件解码兜底。
          if (error instanceof Error && error.message === 'too-long') {
            setStatus('error')
            setError(t('audio.tooLong', { mins: Math.round(AUDIO_DURATION_REJECT_SEC / 60) }))
            return
          }
        }
        if (cancelled) return
        let decoded: AudioBuffer
        let mono: Float32Array
        let sampleRate: number
        if (result) {
          decoded = result.buffer
          mono = result.mono
          sampleRate = decoded.sampleRate
        } else {
          // 路径②：最后兜底——decodeAudioData（仅无 ffmpeg / 流式失败时；异步解码不阻塞 UI）
          ab ??= await audioFile.arrayBuffer()
          if (cancelled) return
          decoded = await ctx.decodeAudioData(ab)
          const channels: Float32Array[] = []
          for (let c = 0; c < decoded.numberOfChannels; c++) {
            channels.push(decoded.getChannelData(c))
          }
          mono = mixToMono(channels, decoded.length)
          sampleRate = decoded.sampleRate
        }
        if (cancelled) return
        bufferRef.current = decoded
        // 频率范围取自布局配置（预览与导出共用同一分析器 → 所见即所得）
        const range = normalizeFreqRange(
          configRef.current.freqMin,
          configRef.current.freqMax,
          sampleRate
        )
        const an = createSpectrumAnalyzer(mono, sampleRate, {
          freqMin: range.freqMin,
          freqMax: range.freqMax
        })
        analyzerRef.current = an
        setAnalyzer(an)
        // 1.2.0 节拍起点检测原料：保留 mono + 采样率（诊断按钮用；不额外拷贝）
        monoRef.current = mono
        monoSrRef.current = sampleRate
        offsetRef.current = 0
        setDuration(decoded.duration)
        setStatus('ready')
        setError(null)
        setCurrentTime(0)
        // 立即显示时间轴 t=0（含前导：黑场/标题卡先入画，频谱静音柱）
        computeBars(0, true)
        frameTSinkRef.current?.current?.(0)
        layerFxSinkRef.current?.current?.(0, 0)
      } catch (e) {
        if (!cancelled) {
          setStatus('error')
          setError(t('playback.decodeFailed', { err: String(e) }))
        }
      }
    })()
    return () => {
      cancelled = true
      // 换曲后停止读取和拆分，已启动的解码会话在 finally 中释放。
      abort.abort()
      const src = sourceRef.current
      sourceRef.current = null
      src?.stop()
      src?.disconnect()
    }
  }, [audioFile, computeBars, normalizeFreqRange])

  const play = useCallback(() => {
    const ctx = ensureCtx()
    if (!ctx || !bufferRef.current) return
    if (playingRef.current) return
    // 播完后再点播放 → 从头开始（时间轴 = 音频 + 前导）
    if (offsetRef.current >= bufferRef.current.duration + leadSecRef.current - 0.01) {
      offsetRef.current = 0
      displayFrame(0, true)
    }
    void ctx.resume()
    startSource(ctx, offsetRef.current)
  }, [startSource, displayFrame])

  const pause = useCallback(() => {
    const ctx = ctxRef.current
    if (!ctx || !playingRef.current) return
    manualStopRef.current = true
    offsetRef.current = Math.min(
      (bufferRef.current?.duration ?? 0) + leadSecRef.current,
      offsetRef.current + ctx.currentTime - startedAtRef.current
    )
    sourceRef.current?.stop()
    sourceRef.current = null
    playingRef.current = false
    setIsPlaying(false)
    displayFrame(offsetRef.current, true)
  }, [displayFrame])

  const seek = useCallback(
    (t: number) => {
      const buf = bufferRef.current
      if (!buf) return
      // 0.7.0：seek 瞄准播放时间轴（含前导，0..音频+前导）——前导段 = 黑场 + 音乐未起
      const clamped = Math.min(Math.max(t, 0), buf.duration + leadSecRef.current)
      if (playingRef.current) {
        const ctx = ctxRef.current
        if (ctx) {
          manualStopRef.current = true
          sourceRef.current?.stop()
          sourceRef.current = null
          if (clamped < buf.duration + leadSecRef.current) startSource(ctx, clamped)
          else {
            playingRef.current = false
            setIsPlaying(false)
          }
        }
      }
      offsetRef.current = clamped
      displayFrame(clamped, true)
    },
    [displayFrame, startSource]
  )

  // rAF：播放中逐帧驱动频谱与进度
  useEffect(() => {
    if (!isPlaying) return
    let raf = 0
    const tick = (): void => {
      const ctx = ctxRef.current
      if (!ctx || !playingRef.current) return
      const t = offsetRef.current + (ctx.currentTime - startedAtRef.current)
      const wallDur = (bufferRef.current?.duration ?? t) + leadSecRef.current
      displayFrame(Math.min(t, wallDur), false)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [isPlaying, displayFrame])

  // 柱数变化且无音频时重置占位柱
  useEffect(() => {
    if (status === 'empty') {
      setBars(placeholderBars(configRef.current.barCount))
    }
  }, [config.barCount, status])

  // 可视化配置变化（柱数/频率范围/灵敏度）：同步分析器并立即按当前时刻重算。
  // 修复：暂停态改柱数只重排槽位（老旧柱数组被挤进新槽位 → 看起来"拉宽/压扁"），
  // 现在无论播放与否都得到与新配置一致的分桶结构。
  useEffect(() => {
    const lead = Math.max(0, leadMs) / 1000
    const leadChanged = lead !== leadSecRef.current
    leadSecRef.current = lead
    const an = analyzerRef.current
    if (!an) return
    const range = normalizeFreqRange(config.freqMin, config.freqMax, an.sampleRate)
    if (an.freqMin !== range.freqMin || an.freqMax !== range.freqMax) {
      an.freqMin = range.freqMin
      an.freqMax = range.freqMax
    }
    if (status === 'ready') {
      // 改前导后按现有播放头重排音源，否则扬声器与频谱会继续使用两条不同时间轴。
      const ctx = ctxRef.current
      const time =
        offsetRef.current + (playingRef.current && ctx ? ctx.currentTime - startedAtRef.current : 0)
      if (leadChanged) seek(time)
      else displayFrame(Math.min(time, an.duration + lead), true)
    }
  }, [
    config.barCount,
    config.freqMin,
    config.freqMax,
    config.sensitivity,
    configAt,
    fps,
    leadMs,
    status,
    displayFrame,
    seek,
    normalizeFreqRange
  ])

  return {
    status,
    error,
    warning,
    duration,
    timelineDuration: duration + Math.max(0, leadMs) / 1000,
    currentTime,
    frameTime: previewFrameTime(currentTime, duration, Math.max(0, leadMs) / 1000, fps),
    isPlaying,
    bars,
    analyzer,
    play,
    pause,
    seek,
    detectMusicStart: () => {
      const m = monoRef.current
      if (!m || monoSrRef.current <= 0) return 0
      return detectMusicStartSec(m, monoSrRef.current)
    }
  }
}
