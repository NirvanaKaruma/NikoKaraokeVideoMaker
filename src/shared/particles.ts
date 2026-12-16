/**
 * 粒子系统（0.6.0）——纯函数 (t, preset, density, boost, w, h)：
 * 确定性：每个粒子由固定种子（mulberry32）生成独立循环轨迹（周期 6–12s、错开起点），
 * 位置/透明度都是 t 的纯函数 → 30/60fps 同 t 同位置（种子=时间，导出序列一致）。
 * 预览 overlay 与导出 compose 共用（核心约束 A）。
 */
import { seededRng } from './fx'
import type { ParticlePreset } from './layout'

export interface Particle {
  x: number
  y: number
  r: number
  alpha: number
  color: string
  /** true = 画成空心气泡（stroke） */
  hollow: boolean
  streak?: { x: number; y: number }
  halo?: number
}

interface PresetMeta {
  colors: string[]
  /** 满密度时的粒子数 */
  base: number
  /** 大小区间 */
  rmin: number
  rmax: number
  /** 横向摆动幅度（×w） */
  sway: number
}

const PRESET_SEED: Record<ParticlePreset, number> = {
  snow: 11,
  sakura: 22,
  star: 33,
  bubble: 44,
  rain: 55,
  firefly: 66,
  spark: 77,
  dust: 88
}

const META: Record<ParticlePreset, PresetMeta> = {
  rain: { colors: ['#b2d9ff', '#c9e9ff'], base: 178, rmin: 0.55, rmax: 1.65, sway: 0 },
  spark: { colors: ['#ff7831', '#ffc45a', '#fff4c5'], base: 92, rmin: 1, rmax: 2.8, sway: 0.12 },
  firefly: {
    colors: ['#dcff70', '#fff9a1', '#92ffad'],
    base: 45,
    rmin: 1.2,
    rmax: 3.6,
    sway: 0.06
  },
  dust: { colors: ['#ffe7ac', '#fff1df', '#c5dafa'], base: 98, rmin: 0.85, rmax: 4.2, sway: 0.023 },
  snow: { colors: ['#ffffff'], base: 60, rmin: 1.2, rmax: 3.2, sway: 0.04 },
  sakura: {
    colors: ['#ffb7c5', '#ff9eb5', '#ffc9d8', '#ffd3e0'],
    base: 46,
    rmin: 2.2,
    rmax: 4.6,
    sway: 0.09
  },
  star: { colors: ['#fff7d6', '#ffffff', '#ffe9a8'], base: 70, rmin: 0.8, rmax: 2.0, sway: 0 },
  bubble: { colors: ['rgba(255,255,255,0.55)'], base: 34, rmin: 3, rmax: 8.5, sway: 0.05 }
}

/** 粒子快照（t 的纯函数）。boost：beat 爆发强度（0–1+，增大透明度/尺寸）。
 * 密度 0 → 空数组（关闭）。 */
export function particlesAt(
  t: number,
  preset: ParticlePreset,
  density: number,
  boost: number,
  w: number,
  h: number
): Particle[] {
  if (!(density > 0) || w <= 0 || h <= 0) return []
  const meta = META[preset]
  const out: Particle[] = []
  const boostClamped = Math.min(2, Math.max(0, boost))
  // 爆发 boost（0.6.0 增强——原仅半径 +15%、透明度被 clamp，肉眼几乎无感）：
  // 粒子数 ×(1+0.5b) 瞬间增密 + 半径 ×(1+0.5b) + 透明度提权 —— beat 起点粒子明显多/亮/大，
  // 0.18s 指数衰减回常态；仍是 (t, boost) 纯函数，30/60fps 与预览/导出同源。
  const n = Math.round(meta.base * Math.min(1, density) * (1 + boostClamped * 0.5))
  for (let i = 0; i < n; i++) {
    const rnd = seededRng(i * 733 + PRESET_SEED[preset])
    const x0 = rnd() * w
    const y0 = rnd() * h
    const r = meta.rmin + rnd() * (meta.rmax - meta.rmin)
    const cycle = 6 + rnd() * 6
    const phase = rnd() * cycle
    const swayPhase = rnd() * Math.PI * 2
    const color = meta.colors[i % meta.colors.length]
    if (preset === 'rain' || preset === 'spark' || preset === 'firefly' || preset === 'dust') {
      const radius = r * (h / 1080) * (1 + boostClamped * 0.5)
      const speed = preset === 'rain' ? 10 : preset === 'spark' ? 4 : 1
      const u = ((t * speed + phase) % cycle) / cycle
      const alpha = Math.min(1, Math.sin(Math.PI * u) * (1 + boostClamped * 0.8))
      const p: Particle = { x: x0, y: y0, r: radius, alpha, color, hollow: false }
      if (preset === 'rain') {
        p.x = ((x0 / w + 1 - 0.105 * u) % 1) * w
        p.y = u * h
        p.alpha *= 0.58
        p.streak = { x: radius * 5, y: -radius * 27 }
      } else if (preset === 'spark') {
        const vx = Math.cos(swayPhase) * meta.sway
        const lift = 0.28 + 0.68 * rnd()
        p.x += vx * w * u
        p.y = h * (1.02 - lift * u * (2 - u))
        p.streak = { x: -vx * radius * 18, y: radius * 12 * lift * (1 - u) }
        p.halo = 5
      } else {
        const fly = preset === 'firefly'
        const a = 2 * Math.PI * u + swayPhase
        p.x += w * meta.sway * Math.sin(a + 0.38 * Math.sin(3 * a))
        p.y = fly ? y0 + 0.06 * h * Math.cos(2 * a) : y0 + h * 0.26 * (0.5 - u)
        p.alpha *= fly ? 0.66 + 0.34 * Math.cos(5 * a) : 0.42
        p.halo = fly ? 9 : 3.5
      }
      out.push(p)
      continue
    }
    if (preset === 'star') {
      // 星空：固定位置闪烁（纯 t 函数）
      const tw = 0.5 + 0.5 * Math.sin(t * 2.4 + swayPhase)
      out.push({
        x: x0,
        y: y0,
        r: r * (1 + boostClamped * 0.35),
        alpha: Math.min(1, (0.25 + 0.75 * tw) * (1 + boostClamped * 0.8)),
        color,
        hollow: false
      })
      continue
    }
    const tt = ((t + phase) % cycle) / cycle
    const fade = Math.sin(Math.PI * tt) // 0→1→0 出入场
    const alpha = Math.min(1, fade * (0.55 + 0.45 * (1 + boostClamped * 1.1)))
    if (alpha <= 0.01) continue
    const sway = Math.sin(tt * Math.PI * 4 + swayPhase) * meta.sway * w
    const rBoost = r * (1 + boostClamped * 0.5)
    if (preset === 'bubble') {
      const y = h + 20 - tt * (h + 40)
      out.push({ x: x0 + sway, y, r: rBoost, alpha, color, hollow: true })
    } else {
      const y = -20 + tt * (h + 40)
      out.push({ x: x0 + sway, y, r: rBoost, alpha, color, hollow: false })
    }
  }
  return out
}

/** 绘制粒子到 2D ctx（预览 overlay / 导出 compose 共用） */
export function drawParticles(ctx: CanvasRenderingContext2D, particles: Particle[]): void {
  const prevAlpha = ctx.globalAlpha
  for (const p of particles) {
    ctx.globalAlpha = Math.min(1, p.alpha)
    if (p.halo) {
      const r = p.r * p.halo
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r)
      g.addColorStop(0, p.color + 'ce')
      g.addColorStop(0.28, p.color + '5c')
      g.addColorStop(1, p.color + '00')
      ctx.fillStyle = g
      ctx.fillRect(p.x - r, p.y - r, 2 * r, 2 * r)
    }
    if (p.streak) {
      const tx = p.x + p.streak.x,
        ty = p.y + p.streak.y
      const fade = ctx.createLinearGradient(p.x, p.y, tx, ty)
      fade.addColorStop(0, p.color)
      fade.addColorStop(1, p.color + '00')
      ctx.beginPath()
      ctx.moveTo(p.x, p.y)
      ctx.lineTo(tx, ty)
      ctx.lineWidth = p.r
      ctx.strokeStyle = fade
      ctx.stroke()
      if (!p.halo) continue
    }
    ctx.beginPath()
    ctx.arc(p.x, p.y, Math.max(0.3, p.r), 0, Math.PI * 2)
    if (p.hollow) {
      ctx.strokeStyle = p.color
      ctx.lineWidth = 1.4
      ctx.stroke()
    } else {
      ctx.fillStyle = p.color
      ctx.fill()
    }
  }
  ctx.globalAlpha = prevAlpha
}
