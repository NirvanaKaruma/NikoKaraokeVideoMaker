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
