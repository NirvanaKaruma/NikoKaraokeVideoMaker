import { describe, expect, it } from 'vitest'
import { frameBars, seekFrameBars } from './frameAudio'
import type { SmoothFxState } from './fx'
import { DEFAULT_LAYOUT } from './layout'
import { createSpectrumAnalyzer } from './spectrum'

const sr = 8000
const mono = Float32Array.from(
  { length: sr * 5 },
  (_, i) => Math.sin((i * 2 * Math.PI * 460) / sr) * (i % 4300 < 1500 ? 0.8 : 0.002)
)
const analyzer = (): ReturnType<typeof createSpectrumAnalyzer> =>
  createSpectrumAnalyzer(mono, sr, { fftSize: 512 })
const state = (): SmoothFxState => ({ prev: null, peak: null })
const plain = { ...DEFAULT_LAYOUT.visualizer, barCount: 32, attack: 0.1, decay: 0.3, peakFall: 0 }
const neon = { ...plain, peakFall: 0.021, freqMin: 140 }
const configAt = (t: number): typeof plain => (t < 2 ? plain : neon)

describe('seekFrameBars', () => {
  it.each([30, 60])('matches sequential export at %i fps including lead and scene cuts', (fps) => {
    const sequential = state(),
      preview = state(),
      source = analyzer(),
      scrub = analyzer()
    const lead = 0.5
    const expected: number[][] = []
    for (let i = 0; i <= 4 * fps; i++) {
      const time = i / fps
      expected.push(frameBars(source, configAt(time), time - lead, sequential))
    }
    expect(Math.max(...expected[fps])).toBeGreaterThan(0)
    for (const i of [
      4 * fps,
      0,
      fps / 2,
      fps,
      2 * fps,
      2 * fps + 3,
      fps / 2 - 1,
      3 * fps,
      4 * fps
    ]) {
      const bars = seekFrameBars(scrub, configAt, i / fps, lead, fps, preview)
      const diff = Math.max(...bars.map((v, j) => Math.abs(v - expected[i][j])))
      expect(diff).toBeLessThan(0.00002)
    }
  })
  it('gives the same peak levels after unrelated seeks at arbitrary sub-frame positions', () => {
    const a = analyzer(),
      s = state()
    const go = (t: number): number[] => seekFrameBars(a, configAt, t, 0.5, 60, s)
    const first = go(3.217)
    go(4.61)
    go(0.79)
    expect(go(3.217)).toEqual(first)
    expect(go(3.217)).toEqual(first)
    expect(go(0.1)).toEqual(Array(32).fill(0))
  })
  it('retains a previous meter peak across a cut into a faster-decaying preset', () => {
    const a = createSpectrumAnalyzer(
      Float32Array.from(mono, (x, i) => (i < sr * 0.8 ? x : 0)),
      sr,
      { fftSize: 512 }
    )
    const cfg = (t: number): typeof plain => (t < 1.4 ? neon : plain)
    const s = state()
    let expected: number[] = []
    for (let i = 0; i <= 42; i++) expected = frameBars(a, cfg(i / 30), i / 30, s)
    expect(Math.max(...expected)).toBeGreaterThan(0.01)
    const bars = seekFrameBars(a, cfg, 1.4, 0, 30, state())
    expect(Math.max(...bars)).toBeCloseTo(Math.max(...expected), 5)
  })
  it('bounds work with a long timeline and extreme peak settings', () => {
    let count = 0
    const cfg = { ...neon, attack: 1, decay: 1, peakFall: 0.0001 }
    seekFrameBars(
      analyzer(),
      () => {
        count++
        return cfg
      },
      720,
      0,
      60,
      state()
    )
    expect(count).toBe(91)
  })
})
