import { describe, expect, it } from 'vitest'
import { detectMusicStartSec } from './beatDetect'

/** 合成 mono：silentSec 静音 + 正弦（1kHz，amp） */
function synth(silentSec: number, durationSec: number, amp: number, sr = 44100): Float32Array {
  const n = Math.round(durationSec * sr)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const t = i / sr
    out[i] = t < silentSec ? 0 : amp * Math.sin(2 * Math.PI * 1000 * t)
  }
  return out
}

describe('beatDetect 音乐起点检测', () => {
  it('静音 2s + 正弦 → ≈2.0s', () => {
    const mono = synth(2, 6, 0.8)
    const s = detectMusicStartSec(mono, 44100)
    expect(s).toBeGreaterThan(1.8)
    expect(s).toBeLessThan(2.3)
  })

  it('无静音（从 0 开始）→ ≈0', () => {
    const mono = synth(0, 3, 0.5)
    const s = detectMusicStartSec(mono, 44100)
    expect(s).toBeLessThan(0.3)
  })

  it('全静音 → 0', () => {
    const mono = new Float32Array(44100 * 3)
    expect(detectMusicStartSec(mono, 44100)).toBe(0)
  })

  it('弱信号（低音量）仍能检测（阈值 2% 自适应）', () => {
    const mono = synth(1, 4, 0.05)
    const s = detectMusicStartSec(mono, 44100)
    expect(s).toBeGreaterThan(0.9)
    expect(s).toBeLessThan(1.5)
  })

  it('空/非法入参 → 0', () => {
    expect(detectMusicStartSec(new Float32Array(0), 44100)).toBe(0)
    expect(detectMusicStartSec(new Float32Array(10), 0)).toBe(0)
  })
})
