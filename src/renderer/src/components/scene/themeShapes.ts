import { type ThemeSettings, type ThemeTemplate } from '@shared/themes'
import { type SceneLayout, normToPixel } from '@shared/layout'
type Ctx = CanvasRenderingContext2D
const tau = 2 * Math.PI
const canvas = { width: 1920, height: 1080 }
function line(c: Ctx, x: number, y: number, u: number, v: number): void {
  c.beginPath()
  c.moveTo(x, y)
  c.lineTo(u, v)
  c.stroke()
}
function dot(c: Ctx, x: number, y: number, r: number): void {
  c.beginPath()
  c.arc(x, y, r, 0, tau)
  c.fill()
}
function star(c: Ctx, x: number, y: number, r: number): void {
  c.beginPath()
  for (let i = 0; i < 8; i++) {
    const angle = (tau * i) / 8,
      d = i % 2 ? r * 0.24 : r
    c.lineTo(x + d * Math.cos(angle), y + d * Math.sin(angle))
  }
  c.closePath()
  c.fill()
}

export function drawCaption(c: Ctx, scene: SceneLayout, t: ThemeSettings): void {
  const title = scene.texts.songTitle
  const text = t.caption.trim()
  if (!text || !title.text.trim()) return
  const { x, y, w } = normToPixel(title.rect, canvas)
  const align = title.style.align
  const cx = align === 'left' ? x : align === 'center' ? x + w / 2 : x + w
  const neon = t.id === 'neon'
  c.save()
  c.translate(cx, y - (t.id === 'snow' ? 25 : 40))
  c.font = neon
    ? 'italic bold 28px Arial'
    : t.id === 'snow'
      ? 'bold 21px Georgia, SimSun, serif'
      : 'bold 23px Georgia, SimSun, serif'
  c.letterSpacing = neon ? '9px' : '8px'
  c.textBaseline = 'middle'
  c.textAlign = align
  c.fillStyle = c.strokeStyle = t.accent
  c.shadowColor = t.id === 'snow' ? '#ffffff' : '#051428'
  c.shadowBlur = 5
  c.fillText(text, 0, 0, w)
  const length = Math.min(c.measureText(text).width, w)
  const available = (w - length) / (align === 'center' ? 2 : 1)
  if (available > 65 && t.decoration > 0) {
    c.globalAlpha = t.decoration
    for (const dir of [-1, 1]) {
      if ((dir === 1 && align === 'right') || (dir === -1 && align === 'left')) continue
      const start = dir * (length / (align === 'center' ? 2 : 1) + 18)
      const end = start + dir * Math.min(available - 42, neon ? 231 : 112)
      c.lineWidth = neon ? 3 : 1.2
      line(c, start, 0, end, 0)
      if (neon) for (let i = 0; i < 3; i++) line(c, end + 8 + 10 * i, 6, end + 15 + 10 * i, -6)
      else star(c, end, 0, 6)
    }
  }
  c.restore()
}

export function drawProgress(c: Ctx, t: ThemeSettings, p: number): void {
  if (!t.progress) return
  const x = (u: number): number => 1920 * (t.start + (t.end - t.start) * u)
  const y = (u: number): number =>
    1080 * t.y + (t.id === 'ocean' ? 14 * Math.sin(u * tau - 0.8) : 0)
  c.save()
  c.lineCap = 'round'
  c.lineWidth = t.thickness
  function path(end: number): void {
    c.beginPath()
    c.moveTo(x(0), y(0))
    if (t.id === 'ocean') for (let i = 1; i / 90 < end; i++) c.lineTo(x(i / 90), y(i / 90))
    c.lineTo(x(end), y(end))
    c.stroke()
  }
  // Keep the track legible against reflections in the lake and city windows.
  if (t.id === 'snow' || t.id === 'dusk' || t.id === 'neon') {
    c.lineWidth = t.thickness + 3
    c.strokeStyle = t.id === 'snow' ? '#ffffff' : '#0b0921'
    c.globalAlpha = 0.58
    path(1)
    c.lineWidth = t.thickness
  }
  c.strokeStyle = t.track
  c.globalAlpha = t.id === 'snow' ? 0.87 : 0.57
  path(1)
  c.globalAlpha = 1
  c.strokeStyle = t.accent
  c.lineWidth = t.thickness * (t.id === 'snow' ? 2.2 : 1.65)
  c.shadowColor = t.accent
  c.shadowBlur = t.halo * 10
  if (p > 0) path(p)
  c.shadowBlur = 0
  const count = Math.floor(t.ticks)
  for (let i = 0; i <= count && count > 0; i++) {
    const u = i / count
    c.fillStyle = c.strokeStyle = u <= p ? t.accent : t.track
    c.globalAlpha = u <= p ? 1 : 0.6
    if (t.id === 'dusk') {
      c.lineWidth = 2.2
      c.beginPath()
      c.arc(x(u), y(u), 6, 0, tau)
      c.stroke()
      c.fillStyle = u <= p ? t.accent : '#382138'
      c.fill()
    } else line(c, x(u), y(u) - 3, x(u), y(u) + (i % 4 === 0 ? 10 : 4))
  }
  c.globalAlpha = 1
  c.translate(x(p), y(p))
  c.fillStyle = c.strokeStyle = t.accent
  c.shadowColor = t.accent
  c.shadowBlur = t.halo * 20
  c.lineWidth = 2.8
  switch (t.id) {
    case 'snow':
      c.shadowColor = '#fef9ec'
      c.shadowBlur = t.halo * 8
      c.fillStyle = '#fffdf2e0'
      dot(c, 0, 0, 20)
      c.lineWidth = 3.6
      for (let i = 0; i < 6; i++) {
        c.rotate(tau / 6)
        line(c, 0, 0, 0, -17)
        line(c, 0, -9, 5, -14)
        line(c, 0, -9, -5, -14)
      }
      break
    case 'clock':
      c.rotate(tau / 8)
      c.strokeRect(-10, -10, 20, 20)
      c.fillRect(-5, -5, 10, 10)
      break
    case 'neon':
      c.lineWidth = 6
      for (let i = -1; i <= 1; i++) {
        c.beginPath()
        c.moveTo(i * 14 - 6, -10)
        c.lineTo(i * 14 + 4, 0)
        c.lineTo(i * 14 - 6, 10)
        c.stroke()
      }
      break
    case 'orbit':
      star(c, 0, 0, 20)
      c.fillStyle = '#ffffff'
      star(c, 0, 0, 13)
      break
    default:
      dot(c, 0, 0, 10)
      c.fillStyle = '#ffffff'
      dot(c, -1, -1, 6)
      c.beginPath()
      c.arc(0, 0, 16, 0, tau)
      c.lineWidth = 1.2
      c.stroke()
  }
  c.restore()
}

function astrolabe(c: Ctx, r: number, angle: number, levels: number[]): void {
  c.save()
  c.scale(r / 260, r / 260)
  c.fillStyle = '#03181b'
  dot(c, 0, 0, 264)
  const brass = c.createLinearGradient(-222, -186, 225, 160)
  const accent = c.strokeStyle as string
  for (const [n, color] of [
    accent,
    '#fff7c6',
    '#935522',
    accent,
    '#fff3b4',
    '#9f582a',
    accent
  ].entries())
    brass.addColorStop(n / 6, color)
  c.fillStyle = c.strokeStyle = brass
  for (const radius of [211, 221, 225, 252, 260, 267, 284]) {
    c.lineWidth = radius === 260 ? 6 : radius === 221 ? 3 : 1.3
    c.beginPath()
    c.arc(0, 0, radius, 0, tau)
    c.stroke()
  }
  c.save()
  c.rotate(angle)
  c.font = 'bold 17px Georgia'
  c.textAlign = 'center'
  for (let i = 0; i < 180; i++) {
    c.lineWidth = i % 5 === 0 ? 2.6 : 1.2
    line(c, 0, -253, 0, i % 5 === 0 ? -238 : -247)
    if (i % 15 === 0) {
      star(c, 0, -276, 9)
      c.fillText(
        ['XII', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'][i / 15],
        0,
        -225
      )
    }
    c.rotate(tau / 180)
  }
  c.restore()
  c.lineWidth = 3.9
  c.lineCap = 'round'
  for (let i = 0; i < 96; i++) {
    const a = (i / 95 - 0.5) * 2.16
    const length =
      4 +
      Math.sqrt(Math.min(1, Math.max(0, levels[Math.floor((i * levels.length) / 96)] ?? 0))) * 43
    line(
      c,
      287 * Math.sin(a),
      -287 * Math.cos(a),
      (287 + length) * Math.sin(a),
      -(287 + length) * Math.cos(a)
    )
  }
  // Fixed sun and crescent mark noon and midnight. Only the minute dial rotates.
  c.save()
  c.translate(0, -204)
  c.fillStyle = accent
  for (let i = 0; i < 24; i++) {
    c.rotate(tau / 24)
    c.beginPath()
    c.moveTo(-2.3, -11)
    c.lineTo(0, i % 2 ? -20 : -30)
    c.lineTo(2.3, -11)
    c.fill()
  }
  dot(c, 0, 0, 10)
  c.translate(0, 408)
  c.beginPath()
  c.arc(0, 0, 21, 0.35 * Math.PI, 1.65 * Math.PI)
  c.bezierCurveTo(-15, -16, -15, 16, 21 * Math.cos(0.35 * Math.PI), 21 * Math.sin(0.35 * Math.PI))
  c.fill()
  c.restore()
  c.rotate(-angle * 0.54 + 0.87)
  c.shadowColor = accent
  c.shadowBlur = 14
  dot(c, 284, 0, 11)
  star(c, -284, 0, 18)
  c.restore()
}

export function drawFrame(
  c: Ctx,
  scene: Pick<ThemeTemplate, 'mainImage' | 'visualizer'>,
  t: ThemeSettings,
  seconds: number,
  levels: number[],
  matte?: HTMLCanvasElement | null
): void {
  if (!t.decoration || t.id === 'ocean') return
  const { x, y, w, h } = normToPixel(scene.mainImage.rect, canvas)
  c.save()
  c.globalAlpha = t.decoration
  c.translate(x + w / 2, y + h / 2)
  c.strokeStyle = c.fillStyle = t.accent
  if (t.id === 'clock') astrolabe(c, Math.max(w, h) * 0.737, seconds * 0.067, levels)
  if (t.id === 'orbit') {
    for (let i = 0; i < 3; i++) {
      const a = seconds * (0.095 + i * 0.041) + i * 2.1
      // A full revolution fits between the cover and the type column.
      const rx = w * (0.593 + i * 0.022),
        ry = h * (0.392 + i * 0.028)
      c.save()
      c.rotate(-0.64 + i * 0.53)
      c.globalAlpha *= 0.76
      c.lineWidth = 1.55
      c.beginPath()
      c.ellipse(0, 0, rx, ry, 0, 0, tau)
      c.stroke()
      c.globalAlpha = t.decoration
      c.shadowBlur = 11
      c.shadowColor = t.accent
      c.lineWidth = 2.5
      c.beginPath()
      c.ellipse(0, 0, rx, ry, 0, a - 0.19, a)
      c.stroke()
      star(c, rx * Math.cos(a), ry * Math.sin(a), 12)
      c.fillStyle = '#ffffff'
      dot(c, rx * Math.cos(a), ry * Math.sin(a), 3.4)
      c.restore()
    }
  }
  c.translate(-w / 2, -h / 2)
  if (matte) {
    c.save()
    if (t.id === 'neon') {
      const edge = Math.min(w, h) * 0.088
      c.beginPath()
      c.moveTo(edge, 0)
      c.lineTo(w, 0)
      c.lineTo(w, h - edge)
      c.lineTo(w - edge, h)
      c.lineTo(0, h)
      c.lineTo(0, edge)
      c.closePath()
      c.clip()
    }
    c.drawImage(matte, 0, 0, w, h)
    c.restore()
  }
  c.shadowColor = t.id === 'neon' ? t.accent : '#04112c99'
  c.shadowBlur = t.id === 'neon' ? 20 : 30
  c.lineWidth = t.id === 'dusk' ? 21 : t.id === 'neon' ? 5 : 3
  if (t.id === 'dusk' || t.id === 'snow') c.strokeStyle = '#fff6e8'
  const d = t.id === 'dusk' ? 10 : 4
  if (t.id === 'neon') {
    const edge = Math.min(w, h) * 0.088
    c.beginPath()
    c.moveTo(edge, -5)
    c.lineTo(w + 5, -5)
    c.lineTo(w + 5, h - edge)
    c.lineTo(w - edge, h + 5)
    c.lineTo(-5, h + 5)
    c.lineTo(-5, edge)
    c.closePath()
    c.stroke()
    c.strokeStyle = scene.visualizer.colors.at(-1) ?? t.accent
    c.shadowColor = c.strokeStyle
    line(c, w * 0.45, h + 5, w - edge, h + 5)
    for (let i = 0; i < 8; i++) line(c, w - edge + 18 + i * 5, h - 3, w - edge + 25 + i * 5, h - 17)
  } else {
    c.strokeRect(-d, -d, w + d * 2, h + d * 2)
    if (t.id === 'orbit' || t.id === 'clock' || t.id === 'snow') {
      c.shadowColor = t.accent
      c.shadowBlur = 9
      c.lineWidth = 1.2
      c.strokeStyle = t.accent
      c.strokeRect(-10, -10, w + 20, h + 20)
      for (const u of [-10, w + 10]) for (const v of [-10, h + 10]) star(c, u, v, 14)
    }
  }
  c.restore()
}
