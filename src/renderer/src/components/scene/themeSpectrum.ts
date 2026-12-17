import type { ThemeSettings, ThemeTemplate } from '@shared/themes'

/** Reduce to the visible columns without dropping intervening FFT bins.
 * In particular, a narrow transient must show on both wings of the snow preset. */
export function visibleBands(levels: readonly number[], count: number): number[] {
  const bins: number[] = []
  for (let i = 0; i < count; i++) {
    const lo = Math.floor((i * levels.length) / count)
    const hi = Math.max(lo + 1, Math.floor(((i + 1) * levels.length) / count))
    let peak = 0
    for (let j = lo; j < hi; j++) peak = Math.max(peak, levels[j] ?? 0)
    bins.push(Math.min(1, peak))
  }
  return bins
}

/** All strokes, including the fading mirror, stay inside the draggable spectrum bounds. */
export function drawThemeSpectrum(
  c: CanvasRenderingContext2D,
  t: ThemeSettings,
  v: ThemeTemplate['visualizer'],
  levels: number[],
  w: number,
  h: number,
  seconds = 0
): void {
  if (!(w > 0 && h > 0)) return
  const wings = t.spectrum === 'wings',
    wave = t.spectrum === 'wave',
    meter = t.spectrum === 'meter'
  const count = Math.max(1, Math.round(v.barCount))
  const n = Math.ceil(count / (wings ? 2 : meter ? 3 : 1))
  const bins = visibleBands(levels, n)
  const slot = (wings ? w * 0.354 : w) / n
  const width = Math.max(0.5, slot * v.barWidthRatio)
  const base = h * (wave ? 0.59 : wings ? 0.56 : meter ? 0.8 : 0.716)
  const colors = meter
    ? c.createLinearGradient(0, base, 0, base * 0.27)
    : c.createLinearGradient(0, 0, w, 0)
  v.colors.forEach((color, i) => colors.addColorStop(i / Math.max(1, v.colors.length - 1), color))
  c.save()
  c.beginPath()
  c.rect(0, 0, w, h)
  c.clip()
  const bars = new Path2D(),
    mirror = new Path2D(),
    caps = new Path2D()
  const gap = Math.max(1, h * 0.011)
  const envelope: number[] = []
  for (let i = 0; i < n; i++) {
    const f = (i + 0.5) / n
    const edge = t.edgeFade ? Math.min(1, Math.min(f, 1 - f) / t.edgeFade) : 1
    const gain = wave || wings ? 1.14 : meter ? 1.22 : 1.07
    const magnitude = Math.min(1, gain * bins[i] ** (wave ? 0.56 : 0.64))
    const height =
      base * v.heightRatio * (t.baseline + (1 - t.baseline) * magnitude * Math.sqrt(edge))
    envelope.push(height)
    if (height <= 0) continue
    for (let side = 0; side < (wings ? 2 : 1); side++) {
      const x = wings ? (side === 0 ? w * 0.354 * (1 - f) : w * (0.646 + 0.354 * f)) : w * f
      const left = x - width / 2
      if (meter) {
        const step = base / 11
        const steps = Math.max(1, Math.round(height / step))
        for (let j = 0; j < steps; j++)
          bars.rect(left, base - (j + 0.73) * step, width, 0.68 * step)
        if (magnitude > 0.1) caps.rect(left, base - (steps + 0.92) * step, width, step * 0.25)
      } else {
        bars.roundRect(
          left,
          base - height,
          width,
          height,
          Math.max(0, Math.min(height / 2, width / 2, (v.roundness * h) / 160))
        )
      }
      if (t.reflection > 0) mirror.rect(left, base + gap, width, (height * (h - base - gap)) / base)
    }
  }
  c.fillStyle = colors
  if (t.glow > 0) {
    c.shadowColor = v.colors[0] ?? t.accent
    c.shadowBlur = h * (meter ? 0.045 : 0.078) * t.glow
    c.globalAlpha = t.glow * (meter ? 0.53 : 1)
    c.fill(bars)
    c.shadowBlur = 0
    c.globalAlpha = 1
  }
  c.fill(bars)
  if (meter) {
    c.fillStyle = v.colors.at(-1) ?? t.accent
    c.fill(caps)
  }
  if (t.reflection > 0) {
    c.save()
    c.clip(mirror)
    c.fillStyle = colors
    const bottom = h - base
    // Round each edge once. Overlapping fractional strips produce conspicuous bands at 4K.
    for (let i = 0; i < 32; i++) {
      const y = Math.round((i * bottom) / 32)
      c.globalAlpha = t.reflection * Math.pow(1 - i / 32, 0.2 + t.falloff * 2.5)
      c.fillRect(0, Math.floor(base) + y, w, Math.round(((i + 1) * bottom) / 32) - y)
    }
    c.restore()
  }
  if (wave) {
    c.strokeStyle = colors
    c.lineJoin = 'round'
    const phase = seconds * t.speed
    for (let j = 0; j < 3; j++) {
      c.lineWidth = h * (j === 0 ? 0.015 : 0.007)
      c.globalAlpha = 0.78 - 0.19 * j
      c.beginPath()
      for (let i = 0; i < n; i++) {
        const f = i / (n - 1 || 1)
        const energy =
          ((envelope[i - 1] ?? envelope[i]) + 2 * envelope[i] + (envelope[i + 1] ?? envelope[i])) /
          4
        const motion = Math.sin(f * 13 + j * 1.1 - phase * 0.93)
        const y =
          base + Math.sin(f * Math.PI) * (motion * h * 0.058 - (0.46 + 0.24 * motion) * energy)
        c.lineTo(f * w, y)
      }
      c.stroke()
    }
  }
  c.restore()
}
