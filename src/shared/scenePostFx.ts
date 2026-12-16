import { seededRng } from './fx'

export interface ScenePostFx {
  rgbSplit?: number
  glitch?: number
  bloom?: number
  shake?: number
}

// 预览和导出可交错执行，按目标画布复用缓冲，避免 1080p 与 4K 反复调整尺寸。
const cache = new WeakMap<HTMLCanvasElement, Map<string, CanvasRenderingContext2D>>()
export function scratch(
  ctx: CanvasRenderingContext2D,
  key: string,
  w: number,
  h: number
): CanvasRenderingContext2D {
  let pool = cache.get(ctx.canvas)
  if (!pool) {
    pool = new Map()
    cache.set(ctx.canvas, pool)
  }
  let buffer = pool.get(key)
  if (!buffer) {
    buffer = document.createElement('canvas').getContext('2d')!
    pool.set(key, buffer)
  }
  if (buffer.canvas.width !== w) buffer.canvas.width = w
  if (buffer.canvas.height !== h) buffer.canvas.height = h
  return buffer
}

function snapshot(ctx: CanvasRenderingContext2D, w: number, h: number): HTMLCanvasElement {
  const src = scratch(ctx, 'source', w, h)
  src.globalCompositeOperation = 'copy'
  src.drawImage(ctx.canvas, 0, 0)
  return src.canvas
}

export function drawScenePostFx(
  ctx: CanvasRenderingContext2D,
  { t, shake = 0, glitch = 0, rgbSplit = 0, bloom = 0 }: ScenePostFx & { t: number },
  w: number,
  h: number,
  kick: number
): void {
  ctx.save()
  if (shake > 0) {
    // 连续的双频位移叠加节拍冲击，裁掉安全边缘，画面四周不会露黑。
    const amount = shake * (0.006 + 0.018 * kick)
    const mx = w * amount,
      my = h * amount
    const dx = mx * (0.65 * Math.sin(t * 41 + 0.7) + 0.35 * Math.sin(t * 93))
    const dy = my * (0.6 * Math.cos(t * 52) + 0.4 * Math.sin(t * 79))
    ctx.drawImage(ctx.canvas, mx + dx, my + dy, w - 2 * mx, h - 2 * my, 0, 0, w, h)
  }
  if (glitch > 0) {
    const rand = seededRng(9137 + Math.floor(t * 12) * 751)
    const src = snapshot(ctx, w, h)
    const burst = rand() > 0.72 ? 1 : 0.38
    for (let i = 0; i < Math.ceil(glitch * 14); i++) {
      const y = Math.floor(rand() * h)
      const rows = Math.min(h - y, Math.ceil(h * (0.002 + 0.074 * rand() ** 3)))
      const shift = Math.round((rand() - 0.5) * w * 0.22 * glitch * burst)
      ctx.drawImage(src, 0, y, w, rows, shift, y, w, rows)
      if (i % 3 === 0) {
        ctx.fillStyle = i % 2 ? '#ff2277' : '#32edff'
        ctx.globalAlpha = glitch * 0.28
        ctx.fillRect(rand() * w * 0.7, y, w * 0.3, Math.max(1, rows * 0.25))
        ctx.globalAlpha = 1
      }
    }
  }
  if (rgbSplit > 0) {
    // 在不透明的成片上保留绿色通道。红蓝通道反向偏移，边缘延展，纯色区域不变。
    const src = snapshot(ctx, w, h)
    const channel = scratch(ctx, 'channel', w, h)
    const d = rgbSplit * w * 0.009
    ctx.globalCompositeOperation = 'multiply'
    ctx.fillStyle = '#00ff00'
    ctx.fillRect(0, 0, w, h)
    ctx.globalCompositeOperation = 'lighter'
    for (const sign of [-1, 1]) {
      channel.globalCompositeOperation = 'copy'
      channel.drawImage(src, 0, 0)
      channel.globalCompositeOperation = 'multiply'
      channel.fillStyle = sign < 0 ? '#0000ff' : '#ff0000'
      channel.fillRect(0, 0, w, h)
      ctx.drawImage(channel.canvas, sign * d, 0)
      ctx.drawImage(channel.canvas, sign < 0 ? w - 1 : 0, 0, 1, h, sign < 0 ? w - d : 0, 0, d, h)
    }
    ctx.globalCompositeOperation = 'source-over'
  }
  if (bloom > 0) {
    // 缩小后提取亮部，再柔化叠回；4K 也只在小画布上运行滤镜。
    const bw = Math.min(480, w),
      bh = Math.max(1, Math.round((h * bw) / w))
    const small = scratch(ctx, 'small', bw, bh)
    const glow = scratch(ctx, 'glow', bw, bh)
    small.drawImage(ctx.canvas, 0, 0, bw, bh)
    glow.save()
    glow.clearRect(0, 0, bw, bh)
    glow.filter = 'brightness(80%) contrast(230%) blur(' + Math.max(1, bw * 0.013) + 'px)'
    glow.drawImage(small.canvas, 0, 0)
    glow.restore()
    ctx.globalCompositeOperation = 'screen'
    ctx.globalAlpha = bloom
    ctx.drawImage(glow.canvas, 0, 0, w, h)
  }
  ctx.restore()
}
