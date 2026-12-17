import { builtinTheme } from '@shared/themes'
import type { PhaseTimer } from '../export/phaseTimer'
import { defaultCanvasFxConfig } from '@shared/layout'
import { customFontFamily } from '../hooks/useCustomFont'
import type { SmokeContext } from './useSmoke'
import { sleep, makeSyntheticCoverFile, makeTwoToneWavFile } from './helpers'

export function installExportSmoke({
  projectRef,
  pbRef,
  exporterRef,
  exporterStateRef
}: SmokeContext): () => void {
  const project = projectRef.current
  window.__runExportSmoke = async (resolutions: string[], durationSec: number) => {
    const results: {
      resolution: string
      phase: string
      seconds: number
      error: string | null
      message: string
    }[] = []
    const cover = await makeSyntheticCoverFile()
    if (cover) project.setCoverFile(cover)
    const sampleRate = resolutions[0] === 'boundary' ? 96000 : 44100
    project.setAudioFile(makeTwoToneWavFile(durationSec, sampleRate))
    const t0 = Date.now()
    while (pbRef.current.status !== 'ready' && Date.now() - t0 < 15000) {
      await sleep(150)
    }
    if (pbRef.current.status !== 'ready') {
      return {
        ok: false,
        results: [
          {
            resolution: 'audio',
            phase: pbRef.current.status,
            seconds: 0,
            error: pbRef.current.error,
            message: ''
          }
        ]
      }
    }
    const runExportOnce = async (): Promise<{
      resolution: string
      phase: string
      seconds: number
      error: string | null
      message: string
      encodingMsg: string | null
      eta: string | null
      outputPath: string
      metrics?: {
        resolve: { p50: number; p95: number; avg: number }
        draw: { p50: number; p95: number; avg: number }
        transfer: { p50: number; p95: number; avg: number }
        encodeWait: { p50: number; p95: number; avg: number }
        mux: { p50: number; p95: number; avg: number }
        yield: { p50: number; p95: number; avg: number }
        frame: { p50: number; p95: number; avg: number }
        frames: number
        fpsActual: number
      }
    }> => {
      await sleep(400)
      const exporter = exporterRef.current
      if (!exporter) throw new Error('exporter not mounted')
      exporter.reset()
      // 等状态真正回到 idle（React 异步更新，否则读到上一轮的 done）
      const idleStart = Date.now()
      while (exporterStateRef.current.phase !== 'idle' && Date.now() - idleStart < 5000) {
        await sleep(100)
      }
      const started = performance.now()
      await exporter.start()
      const pollStart = Date.now()
      let phase = exporterStateRef.current.phase
      // 每变体等待上限（默认 15min；内存验收长跑可用 NIKO_SMOKE_EXPORT_TIMEOUT_MS 放宽）
      const variantCap =
        resolutions[0] === 'stability'
          ? 60000
          : Number(
              (window as unknown as { NIKO_SMOKE_EXPORT_TIMEOUT_MS?: string })
                .NIKO_SMOKE_EXPORT_TIMEOUT_MS ?? 900000
            )
      while (
        phase !== 'done' &&
        phase !== 'error' &&
        phase !== 'cancelled' &&
        Date.now() - pollStart < variantCap
      ) {
        await sleep(500)
        phase = exporterStateRef.current.phase
        // P1a：暂存编码期间最后一条完整进度消息 + eta——校验 ETA 确实下发
        if (phase === 'encoding' && exporterStateRef.current.message) {
          const winD = window as unknown as { __lastEncodingMsg?: string; __lastEta?: string }
          winD.__lastEncodingMsg = exporterStateRef.current.message
          winD.__lastEta = (exporterStateRef.current as unknown as { eta?: string }).eta ?? ''
        }
      }
      const st = exporterStateRef.current
      if (st.phase === 'done' && (st.total !== st.metrics?.frames || st.encoded !== st.total)) {
        throw new Error(
          '完成页帧数与编码结果不符 ' + st.encoded + '/' + st.total + ' vs ' + st.metrics?.frames
        )
      }
      return {
        resolution: '',
        phase: st.phase,
        seconds: Math.round((performance.now() - started) / 100) / 10,
        error: st.error,
        message: st.encodeInfo ?? st.message,
        encodingMsg:
          (window as unknown as { __lastEncodingMsg?: string }).__lastEncodingMsg ?? null,
        eta: (window as unknown as { __lastEta?: string }).__lastEta ?? null,
        outputPath: st.outputPath ?? '',
        metrics: st.metrics ?? undefined
      }
    }
    if (resolutions[0] === 'boundary') {
      // 非整帧音频需要核对混流后的实际帧数，覆盖原声、淡出及带前导的两种帧率。
      for (const [fps, leadMs, fadeOutSec] of [
        [30, 0, 0],
        [60, 0, 0.4],
        [30, 317, 0.4],
        [60, 317, 0.4]
      ] as const) {
        const name = 'tail-' + fps + '-' + leadMs
        project.updateText('songTitle', { text: name })
        project.updateAudioEngine({ leadMs, fadeInSec: fadeOutSec ? 0.2 : 0, fadeOutSec })
        // 在 30 fps 下建立主题段，再切到 60 fps。过渡会从旧版的 128 柱渐变到主题的 120 柱。
        project.updateExport({ resolutionId: '720p', fps })
        if (leadMs && fps === 30) {
          const id = project.addSegment(0.7, durationSec + leadMs / 1000)
          project.setEditSegment(id)
          project.applyTheme(builtinTheme('clock'))
          project.updateIntroOutro({ outroFade: 0.5, finalComposite: true })
          project.updateBeatFx({ particleDensity: 1, particlePreset: 'spark' })
          project.updateSegmentTransition(id, 'in', { durationSec: 0.75, easing: 'linear' })
          project.setEditSegment(null)
        }
        const done = await runExportOnce()
        results.push({ ...done, resolution: name })
        if (done.phase !== 'done') return { ok: false, results }
      }
      return { ok: true, results }
    }
    if (resolutions[0] === 'stability') {
      const { runStabilityExports } = await import('./stabilitySmoke')
      return runStabilityExports(project, runExportOnce, cover)
    }
    for (const rid of resolutions) {
      project.updateText('songTitle', { text: 'smoke-' + rid })
      project.updateExport({ resolutionId: rid, fps: 30 })
      const done = await runExportOnce()
      results.push({ ...done, resolution: rid })
      if (done.phase !== 'done') break
    }
    // 0.5.0/0.6.0：含特效导出（动效+音乐响应默认关→全开一次）——动态路径与 WYSIWYG 端到端
    project.updateBackgroundFx({ kenBurns: 0.05, kenBurnsDuration: 30, bassBrightness: 0.4 })
    project.updateImageFx({ breathe: 0.3, rotateDeg: 1.5, glowPulse: 0.4, border: 0.008 })
    project.updateTextEntry('songTitle', { type: 'typewriter', durationSec: 1.2 })
    project.updateCanvasFx({
      effects: {
        vignette: { type: 'vignette', strength: 0.5 },
        grain: { type: 'grain', strength: 0.2 },
        scanline: { type: 'scanline', strength: 0.15 },
        lightLeak: { type: 'lightLeak', strength: 0.3 },
        grayscale: { type: 'grayscale', strength: 0.35 },
        beatScreenFlash: { type: 'beatScreenFlash', strength: 0.25 }
      }
    })
    project.updateIntroOutro({ introFade: 1, introTitleCard: 2, outroFade: 1 })
    project.updateVisualizer({ bpm: 120 })
    project.updateBeatFx({ pulse: 0.8, burst: 1, particlePreset: 'snow', particleDensity: 0.6 })
    // 差分实验：smokeFxMode=kb 只开 Ken Burns；kb0 = kb + blur=0（隔离模糊每帧重滤成本）
    const fxMode = new URLSearchParams(window.location.search).get('smokeFxMode')
    if (fxMode === 'v130') {
      project.updateLyricZone({ enabled: true, dim: 0.35, attenuation: 0.8 })
      project.updateImageFx({
        neon: 0.75,
        chase: 1,
        spin: 3,
        shockwave: 0.7,
        mask: 'circle',
        borderColor: '#5bd4ff'
      })
      project.updateVisualizer({ style: 'doubleRing', rect: { x: 0.59, y: 0.35, w: 0.29, h: 0.4 } })
      // 同一视频内切换全部新增频谱与粒子，覆盖分段切换和动态轨道。
      project.updateDocKeyframes([
        {
          path: 'visualizer.style',
          frames: ['mirror', 'neon', 'doubleRing'].map((value, i) => ({
            t: i * 1.55,
            value,
            easing: 'hold' as const
          }))
        },
        {
          path: 'beat.particlePreset',
          frames: ['rain', 'firefly', 'spark', 'dust'].map((value, i) => ({
            t: i * 1.25,
            value,
            easing: 'hold' as const
          }))
        }
      ])
      project.updateTextEntry('songTitle', { type: 'shine', durationSec: 3 })
      project.updateTextEntry('artist', { type: 'charFade', durationSec: 2 })
      project.updateBeatFx({ particlePreset: 'firefly' })
      project.updateCanvasFx({
        effects: {
          rgbSplit: { type: 'rgbSplit', strength: 0.38 },
          glitch: { type: 'glitch', strength: 0.4 },
          bloom: { type: 'bloom', strength: 0.65 },
          shake: { type: 'shake', strength: 0.45 }
        }
      })
    }
    if (fxMode === 'kb' || fxMode === 'kb0') {
      project.updateBackgroundFx({ kenBurns: 0.05, kenBurnsDuration: 30, bassBrightness: 0 })
      project.updateImageFx({ breathe: 0, rotateDeg: 0, glowPulse: 0, border: 0 })
      project.updateTextEntry('songTitle', { type: 'none' })
      project.updateCanvasFx({ effects: defaultCanvasFxConfig().effects })
      project.updateBeatFx({ pulse: 0, burst: 0, particleDensity: 0 })
      if (fxMode === 'kb0') project.updateBackground({ blur: 0 })
    }
    // 0.8.0：附加层 + 自定义字体加入动态路径导出（全层逐帧渲染同源）
    const fxOvId = project.addOverlayLayer()
    const fxOvF = await makeSyntheticCoverFile()
    if (fxOvF) project.setOverlayFile(fxOvId, fxOvF)
    project.updateOverlayLayer(fxOvId, {
      opacity: 0.9,
      rect: { x: 0.02, y: 0.02, w: 0.2, h: 0.15 },
      fx: {
        breathe: 0.2,
        breathePeriod: 4,
        rotateDeg: 2,
        glowPulse: 0,
        mask: 'circle',
        border: 0.004,
        borderColor: '#ffffff'
      },
      entry: { type: 'fade', durationSec: 1.0, delaySec: 0 }
    })
    const fxFontPath = 'C:\\Windows\\Fonts\\arial.ttf'
    const fxFontRes = await window.api.project.readFile(fxFontPath)
    if (fxFontRes.ok && fxFontRes.buffer) {
      const f = new File([fxFontRes.buffer], 'arial.ttf', { type: 'font/ttf' })
      project.setFontFile(f)
      await sleep(300)
      project.updateText('songTitle', { text: 'smoke-fx' })
      project.updateText('songTitle', {
        style: {
          ...projectRef.current.layout.texts.songTitle.style,
          fontFamily: customFontFamily('arial.ttf')
        }
      })
    } else {
      project.updateText('songTitle', { text: 'smoke-fx' })
    }
    // P1a 基线：fx 变体分辨率经 main query 透传（默认 1080p；4K 动态基线用）
    const fxRes = new URLSearchParams(window.location.search).get('smokeFxRes') ?? '1080p'
    project.updateExport({ resolutionId: fxRes, fps: 30 })
    await sleep(400)
    const fxDone = await runExportOnce()
    results.push({ ...fxDone, resolution: fxRes + '+fx' })
    // P1a 数据：逐 Layer 耗时（p50/p95；复合画布 wind 收集）
    const win2 = window as unknown as { __nikoLayerMs?: Record<string, PhaseTimer> }
    const layerMs = win2.__nikoLayerMs
    if (layerMs && fxDone.phase === 'done') {
      const stats: Record<string, { p50: number; p95: number }> = {}
      for (const [name, timer] of Object.entries(layerMs)) {
        const { p50, p95 } = timer.stats()
        stats[name] = { p50, p95 }
      }
      ;(results[results.length - 1] as { layerMs?: unknown }).layerMs = stats
    }
    delete win2.__nikoLayerMs
    if (fxMode === 'v130') project.updateDocKeyframes([])
    project.removeOverlayLayer(fxOvId)
    project.setFontFile(null)
    // 0.7.0 音频工程端到端：lead 2s + fade 0.5s（视频总长 = 音频 + 2s；黑场/标题卡填充）
    project.updateAudioEngine({ leadMs: 2000, fadeInSec: 0.5, fadeOutSec: 0.5 })
    project.updateIntroOutro({ introFade: 0.5, introTitleCard: 1.5, outroFade: 0.5 })
    project.updateExport({ resolutionId: '720p', fps: 30 })
    project.updateText('songTitle', { text: 'smoke-af' })
    await sleep(400)
    const afDone = await runExportOnce()
    results.push({ ...afDone, resolution: '720p+af' })
    project.updateAudioEngine({ leadMs: 0, fadeInSec: 0, fadeOutSec: 0 })
    // 复位（防污染）——af 的 introOutro 已由下面统一复位
    project.updateBackgroundFx({
      kenBurns: 0,
      kenBurnsDuration: 30,
      bassBrightness: 0,
      bassHue: 0
    })
    project.updateImageFx({ breathe: 0, rotateDeg: 0, glowPulse: 0, border: 0 })
    project.updateTextEntry('songTitle', { type: 'none' })
    project.updateCanvasFx({ effects: defaultCanvasFxConfig().effects })
    project.updateIntroOutro({ introFade: 0, introTitleCard: 0, outroFade: 0 })
    project.updateVisualizer({ bpm: null, beatIntervalSec: null })
    project.updateBeatFx({ pulse: 0, burst: 0, particleDensity: 0 })
    return { ok: results.every((r) => r.phase === 'done'), results }
  }

  return () => {
    delete window.__runExportSmoke
  }
}
