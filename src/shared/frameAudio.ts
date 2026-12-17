import { protectLyrics } from './lyrics'
import { drawCanvasFx } from './canvasfx'
import { beatEnvelope, beatEnvelopeCurve, beatPeriod, smoothBarsFx, type SmoothFxState } from './fx'
import { drawParticles, particlesAt } from './particles'
import { bandEnergiesAt, spectrumAt, type SpectrumAnalyzer } from './spectrum'
import type { SceneLayout, VisualizerConfig } from './layout'

/** 预览和导出都先求当前帧的场景，再使用这一帧的频谱及后期参数。 */
export function frameBars(
  analyzer: SpectrumAnalyzer,
  cfg: VisualizerConfig,
  audioT: number,
  state: SmoothFxState
): number[] {
  const half = analyzer.sampleRate / 2
  analyzer.freqMin = Math.min(Math.max(cfg.freqMin, 1), half - 1)
  analyzer.freqMax = Math.min(half, Math.max(cfg.freqMax, analyzer.freqMin + 1))
  if (audioT < 0) {
    state.prev = null
    state.peak = null
  }
  const target =
    audioT < 0
      ? new Float32Array(cfg.barCount)
      : spectrumAt(analyzer, audioT + cfg.offsetMs / 1000, cfg.barCount, null, cfg.sensitivity)
  return Array.from(smoothBarsFx(state, target, cfg.attack, cfg.decay, cfg.peakFall))
}

/** 暂停或跳转时丢弃上一位置的峰值，按导出帧率重放一小段频谱历史。
 * 极慢的衰减也只回算 90 帧，避免拖动开销随歌曲长度增长。正常播放仍逐帧更新。 */
export function seekFrameBars(
  analyzer: SpectrumAnalyzer,
  configAt: (time: number) => VisualizerConfig,
  time: number,
  leadSec: number,
  fps: number,
  state: SmoothFxState
): number[] {
  state.prev = null
  state.peak = null
  const rate = Number.isFinite(fps) && fps > 0 ? fps : 30
  const tick = time * rate
  // 消除整帧位置的浮点误差，避免在片段边界多取上一段一帧。
  const frame = Math.abs(tick - Math.round(tick)) < 1e-7 ? Math.round(tick) : tick
  const t = frame / rate
  const cfg = configAt(t)
  if (t >= leadSec) {
    // 只用当前片段的衰减时间会漏掉切点前的峰值。向前取样时按遇到的
    // 最慢衰减扩展窗口，柱数改变时 smoothBarsFx 自行重置，便无需再往前找。
    const limit = Math.min(90, Math.floor(frame), Math.floor(frame - leadSec * rate) + 1)
    const history: VisualizerConfig[] = []
    let settle = 0,
      fall = 0,
      current = cfg
    for (let i = 1; i <= limit; i++) {
      const memory = Math.min(1, Math.max(0, current.attack, current.decay))
      settle = Math.max(settle, memory >= 1 ? 90 : Math.ceil(Math.log(1e-5) / Math.log(memory)))
      if (current.peakFall > 0) fall = Math.max(fall, Math.ceil(1 / current.peakFall))
      if (i > settle + fall) break
      current = configAt((frame - i) / rate)
      if (current.barCount !== cfg.barCount) break
      history.push(current)
    }
    for (let i = history.length; i > 0; i--) {
      frameBars(analyzer, history[i - 1], (frame - i) / rate - leadSec, state)
    }
  }
  return frameBars(analyzer, cfg, t - leadSec, state)
}

function hasEffects({ beat, canvasFx }: SceneLayout): boolean {
  return beat.particleDensity > 0 || Object.values(canvasFx.effects).some((e) => e.strength > 0)
}

export function hasFrameOverlay(scene: SceneLayout): boolean {
  return hasEffects(scene) || (scene.lyricZone?.enabled && scene.lyricZone.dim > 0)
}

/** 同一帧只有在后期层生效时才需要把 fx 层拆出来最后合成。 */
export function finishAfterEffects(scene: SceneLayout): boolean {
  const { finalComposite, introFade, introTitleCard, outroFade } = scene.introOutro
  return (
    !!finalComposite &&
    (introFade > 0 || introTitleCard > 0 || outroFade > 0) &&
    hasFrameOverlay(scene)
  )
}

export function drawFrameOverlay(
  ctx: CanvasRenderingContext2D,
  scene: SceneLayout,
  analyzer: SpectrumAnalyzer | null | undefined,
  audioT: number,
  beatsAt?: (t: number) => number
): void {
  if (audioT < 0) return
  const zone = scene.lyricZone
  if (zone?.enabled && (zone.dim > 0 || zone.attenuation > 0)) {
    protectLyrics(
      ctx,
      zone,
      () => drawEffects(ctx, scene, analyzer, audioT, beatsAt),
      hasEffects(scene)
    )
  } else drawEffects(ctx, scene, analyzer, audioT, beatsAt)
}

function drawEffects(
  ctx: CanvasRenderingContext2D,
  { beat, canvasFx, visualizer }: SceneLayout,
  analyzer: SpectrumAnalyzer | null | undefined,
  audioT: number,
  beatsAt?: (t: number) => number
): void {
  if (audioT < 0) return
  const { width, height } = ctx.canvas
  const t = audioT + visualizer.offsetMs / 1000
  const period = beatPeriod(visualizer.bpm, visualizer.beatIntervalSec)
  const beatLeadSec = visualizer.beatLeadSec ?? 0
  if (beat.particleDensity > 0) {
    const tb = Math.max(0, t - beatLeadSec)
    const env =
      period == null
        ? 0
        : beatsAt
          ? beatEnvelopeCurve(tb, period, 0.18, beatsAt)
          : beatEnvelope(tb, period)
    drawParticles(
      ctx,
      particlesAt(tb, beat.particlePreset, beat.particleDensity, env * beat.burst, width, height)
    )
  }
  const effects = Object.values(canvasFx.effects)
  if (!effects.some((e) => e.strength > 0)) return
  const strength: Record<string, number> = {}
  for (const effect of effects) strength[effect.type] = effect.strength
  drawCanvasFx(
    ctx,
    {
      t,
      vignette: strength.vignette ?? 0,
      grain: strength.grain ?? 0,
      scanline: strength.scanline ?? 0,
      beatFlash: strength.beatFlash ?? 0,
      lightLeak: strength.lightLeak ?? 0,
      grayscale: strength.grayscale ?? 0,
      beatScreenFlash: strength.beatScreenFlash ?? 0,
      rgbSplit: strength.rgbSplit,
      glitch: strength.glitch,
      bloom: strength.bloom,
      shake: strength.shake,
      energy: analyzer
        ? (tt) => bandEnergiesAt(analyzer, tt, visualizer.barCount, visualizer.sensitivity)
        : undefined,
      beatPeriodSec: period,
      beatsAt,
      beatLeadSec
    },
    width,
    height
  )
}
