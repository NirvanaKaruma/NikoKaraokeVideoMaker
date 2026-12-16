import { beforeEach, describe, expect, it, vi } from 'vitest'
import { drawCanvasFx } from './canvasfx'
import { finishAfterEffects, drawFrameOverlay, frameBars, hasFrameOverlay } from './frameAudio'
import { DEFAULT_LAYOUT, sceneOf } from './layout'
import { particlesAt } from './particles'
import { createSpectrumAnalyzer } from './spectrum'
import { beatTimeAt, resolveLayoutAt } from './timeline'

vi.mock('./particles', () => ({ particlesAt: vi.fn(() => []), drawParticles: vi.fn() }))
vi.mock('./canvasfx', () => ({ drawCanvasFx: vi.fn() }))

const ctx = { canvas: { width: 1280, height: 720 } } as unknown as CanvasRenderingContext2D

describe('预览与导出的逐帧音频驱动', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('使用片段频率范围和柱数，前导静音时清除上一帧峰值', () => {
    const samples = Float32Array.from({ length: 16000 }, (_, i) =>
      Math.sin((2 * Math.PI * 440 * i) / 16000)
    )
    const analyzer = createSpectrumAnalyzer(samples, 16000)
    const cfg = {
      ...DEFAULT_LAYOUT.visualizer,
      barCount: 64,
      freqMin: 20,
      freqMax: 8000,
      peakFall: 0.001
    }
    const state = { prev: null, peak: null }
    const wide = frameBars(analyzer, cfg, 0.5, state)
    expect(Math.max(...wide)).toBeGreaterThan(0)
    expect(frameBars(analyzer, cfg, -0.01, state)).toEqual(Array(64).fill(0))
    const narrow = frameBars(analyzer, { ...cfg, barCount: 80, freqMax: 3000 }, 0.5, state)
    expect(narrow).toHaveLength(80)
    expect(narrow.indexOf(Math.max(...narrow))).toBeGreaterThan(wide.indexOf(Math.max(...wide)))
    expect(analyzer.freqMax).toBe(3000)
  })

  it('只有新合成模式同时启用片头片尾与后期时需要拆层', () => {
    const l = structuredClone(DEFAULT_LAYOUT)
    l.introOutro.outroFade = 1.25
    expect(finishAfterEffects(l)).toBe(false)
    l.beat.particleDensity = 0.3
    expect(finishAfterEffects(l)).toBe(true)
    l.introOutro.finalComposite = false
    expect(finishAfterEffects(l)).toBe(false)
    l.introOutro = { ...DEFAULT_LAYOUT.introOutro }
    expect(finishAfterEffects(l)).toBe(false)
    l.beat.particleDensity = 0
    l.introOutro.introTitleCard = 1.75
    l.canvasFx.effects.bloom = { type: 'bloom', strength: 0.2 }
    expect(finishAfterEffects(l)).toBe(true)
  })

  it('前导不叠加粒子和后期，关闭特效后不再绘制', () => {
    const l = structuredClone(DEFAULT_LAYOUT)
    l.beat.particleDensity = 0.5
    l.canvasFx.effects.beatFlash.strength = 1
    expect(hasFrameOverlay(l)).toBe(true)
    drawFrameOverlay(ctx, l, null, -0.01)
    expect(hasFrameOverlay(DEFAULT_LAYOUT)).toBe(false)
    drawFrameOverlay(ctx, DEFAULT_LAYOUT, null, 2)
    expect(particlesAt).not.toHaveBeenCalled()
    expect(drawCanvasFx).not.toHaveBeenCalled()
  })

  it('切换变速片段后按同一时间偏移、累计拍数及当前帧强度驱动粒子与画布', () => {
    const l = structuredClone(DEFAULT_LAYOUT)
    l.visualizer.bpm = 60
    const scene = sceneOf(structuredClone(l))
    Object.assign(scene.visualizer, { bpm: 120, offsetMs: 250, beatLeadSec: 0.5 })
    scene.beat.burst = 0.8
    l.timeline.segments = [
      {
        id: 'seg',
        startSec: 0.75,
        endSec: 3,
        layout: scene,
        keyframes: ['beat.particleDensity', 'canvasFx.effects.beatFlash.strength'].map((path) => ({
          path,
          frames: [
            { t: 0, value: 0, easing: 'linear' },
            { t: 1, value: 1, easing: 'linear' }
          ]
        }))
      }
    ]
    const resolved = resolveLayoutAt(l, 1.25)
    const beatsAt = (u: number): number => beatTimeAt(l, u)
    // 音频 1.25 + 偏移 0.25 - 起拍 0.5 = 1s，累计 0.75 + 0.25 * 2 = 1.25 拍。
    drawFrameOverlay(ctx, resolved, null, 1.25, beatsAt)
    expect(particlesAt).toHaveBeenCalledWith(
      1,
      scene.beat.particlePreset,
      0.5,
      expect.closeTo(0.8 * Math.exp(-0.125 / 0.18), 6),
      1280,
      720
    )
    expect(drawCanvasFx).toHaveBeenCalledWith(
      ctx,
      expect.objectContaining({
        t: 1.5,
        beatFlash: 0.5,
        beatPeriodSec: 0.5,
        beatLeadSec: 0.5,
        beatsAt
      }),
      1280,
      720
    )
  })
})
