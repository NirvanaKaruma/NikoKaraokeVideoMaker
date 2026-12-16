import type { ImageFxConfig } from '@shared/layout'

/** 沿遮罩绘制流光。相位来自时间轴，跳转与逐帧导出使用同一结果。 */
export function drawCoverFx(
  ctx: CanvasRenderingContext2D,
  fx: ImageFxConfig,
  w: number,
  h: number,
  canvasH: number,
  star: number[],
  t: number,
  beat: number,
  clipped: boolean
): void {
  const { neon = 0, chase = 0, shockwave = 0, borderColor } = fx
  const shape = new Path2D()
  const r = Math.min(w, h) / 2
  if (fx.mask === 'circle') {
    shape.arc(0, 0, r, -Math.PI / 2, Math.PI * 1.5)
  } else if (fx.mask === 'star') {
    shape.moveTo(star[0], star[1])
    for (let i = 2; i < star.length; i += 2) shape.lineTo(star[i], star[i + 1])
    shape.closePath()
  } else {
    shape.rect(-w / 2, -h / 2, w, h)
  }
  const stroke = Math.max(canvasH * 0.003, fx.border * canvasH)
  const alpha = ctx.globalAlpha
  ctx.save()
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.strokeStyle = borderColor
  if (shockwave > 0) {
    const phase = beat - Math.floor(beat)
    ctx.save()
    // 铺满裁切的外部区域不可见，改从图内向边缘扩散。
    const k = clipped ? 1 - 0.28 * (1 - phase) ** 2 : 1 + 0.42 * (1 - (1 - phase) ** 2)
    ctx.scale(k, k)
    ctx.globalAlpha = alpha * shockwave * (1 - phase) ** 2
    ctx.lineWidth = stroke * (1.6 - phase)
    ctx.stroke(shape)
    ctx.restore()
  }
  if (neon > 0) {
    ctx.save()
    // 描边由外向内渐亮。大图层上逐段 shadowBlur 会反复分配整层缓冲。
    for (const scale of [8, 5, 3, 1.4]) {
      ctx.globalAlpha = (alpha * neon) / (scale * 0.8)
      ctx.lineWidth = stroke * scale
      ctx.stroke(shape)
    }
    ctx.globalAlpha = alpha * neon
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = stroke * 0.46
    ctx.stroke(shape)
    ctx.restore()
  }
  if (chase > 0) {
    // 一个旋转的角向渐变同时覆盖两段光轨，避免在 4K 画布上逐段描虚线。
    const trail = ctx.createConicGradient((t * Math.PI) / 2, 0, 0)
    for (const start of [0, 0.5]) {
      trail.addColorStop(start, 'transparent')
      trail.addColorStop(start + 0.22, 'transparent')
      trail.addColorStop(start + 0.455, borderColor)
      trail.addColorStop(start + 0.485, 'white')
      trail.addColorStop(start + 0.5, 'transparent')
    }
    ctx.strokeStyle = trail
    ctx.globalAlpha = alpha * chase
    ctx.lineWidth = stroke * 1.9
    ctx.stroke(shape)
  }
  ctx.restore()
}
