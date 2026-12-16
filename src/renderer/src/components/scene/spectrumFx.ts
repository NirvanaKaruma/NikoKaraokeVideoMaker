import type { VisualizerConfig } from '@shared/layout'
import { colorAt } from '@shared/color'

/** 单节点绘制新形态，复用已有平滑、音频偏移和配色。 */
export function drawSpectrumFx(
  ctx: CanvasRenderingContext2D,
  config: VisualizerConfig,
  bars: number[],
  w: number,
  h: number
): void {
  const { barCount: n, barWidthRatio, colors, heightRatio, style } = config
  const slot = w / n
  const width = Math.max(1, slot * barWidthRatio)
  const level = (i: number): number => Math.min(1, Math.max(0, bars[i] ?? 0)) * heightRatio
  ctx.save()
  if (style === 'doubleRing') {
    const r = Math.min(w, h) / 2
    ctx.translate(w / 2, h / 2)
    ctx.lineCap = 'round'
    for (let i = 0; i < n; i++) {
      ctx.save()
      ctx.rotate((i * 2 * Math.PI) / n)
      for (const inner of [false, true]) {
        const index = inner ? n - 1 - i : i
        const radius = r * (inner ? 0.42 : 0.54)
        ctx.strokeStyle = colorAt(colors, index / Math.max(1, n - 1))
        ctx.lineWidth = Math.max(1, (2 * Math.PI * radius * barWidthRatio) / n)
        ctx.globalAlpha = inner ? 0.75 : 1
        ctx.beginPath()
        ctx.moveTo(0, -radius)
        ctx.lineTo(
          0,
          -radius +
            (inner ? 1 : -1) * Math.max(2, r * 0.032, r * (inner ? 0.28 : 0.42) * level(index))
        )
        ctx.stroke()
      }
      ctx.restore()
    }
  } else {
    const path = new Path2D()
    for (let i = 0; i < n; i++) {
      const x = (i + 0.5) * slot - width / 2
      const height = Math.max(4, level(i) * h)
      const y = style === 'mirror' ? (h - height) / 2 : h - height
      path.roundRect(x, y, width, height, style === 'mirror' ? config.roundness : width / 2)
    }
    const gradient = ctx.createLinearGradient(0, 0, w, 0)
    for (let i = 0; i < Math.max(2, colors.length); i++) {
      const position = i / Math.max(1, colors.length - 1)
      gradient.addColorStop(position, colorAt(colors, position))
    }
    ctx.fillStyle = gradient
    if (style === 'neon') {
      // 整组光晕使用同一个路径，避免按每根柱子独立模糊。
      ctx.save()
      ctx.strokeStyle = gradient
      for (const k of [3, 1.5]) {
        ctx.globalAlpha = k === 3 ? 0.12 : 0.23
        ctx.lineWidth = k * width
        ctx.stroke(path)
      }
      ctx.restore()
    }
    ctx.fill(path)
    if (style === 'neon') {
      ctx.clip(path)
      ctx.strokeStyle = 'rgba(255,255,255,0.82)'
      ctx.lineWidth = width * 0.38
      ctx.stroke(path)
    }
  }
  ctx.restore()
}
