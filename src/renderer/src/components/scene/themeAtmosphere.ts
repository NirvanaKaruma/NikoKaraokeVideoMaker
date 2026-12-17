import type { SceneLayout } from '@shared/layout'
import type { ThemeSettings } from '@shared/themes'
type Ctx = CanvasRenderingContext2D
const wrap = (v: number): number => v - Math.floor(v)

function rail(c: Ctx, time: number): void {
  const x = wrap(time / 34) * 2530 - 544
  c.save()
  c.translate(x, 582 + 0.054 * x - 0.000015 * x * x)
  c.rotate(0.054 - 0.00003 * x)
  for (let i = 0; i < 5; i++) {
    c.fillStyle = '#34223a'
    c.beginPath()
    c.roundRect(i * 108, -28, 106, 29, 4)
    c.fill()
    c.fillStyle = '#ba574b'
    c.fillRect(i * 108, -8, 106, 3)
    c.fillStyle = '#ffd389'
    for (let j = 0; j < 7; j++) c.fillRect(i * 108 + 6 + j * 14, -22, 10, 9)
  }
  c.fillStyle = '#fff2dc'
  c.shadowColor = '#ffa258'
  c.shadowBlur = 15
  c.fillRect(533, -12, 5, 6)
  c.restore()
}

/** Feather contrast behind the typography, following its editable bounding boxes. */
function shade(c: Ctx, scene: SceneLayout, t: ThemeSettings): void {
  const title = scene.texts.songTitle.rect,
    artist = scene.texts.artist.rect
  const left = Math.min(title.x, artist.x),
    right = Math.max(title.x + title.w, artist.x + artist.w)
  const top = title.y - 0.069,
    bottom = Math.max(title.y + title.h, artist.y + artist.h)
  const pale = t.id === 'snow'
  c.save()
  c.translate((right + left) * 960, (bottom + top) * 540)
  c.scale(Math.max(0.1, right - left) * 1640, Math.max(0.08, bottom - top) * 1360)
  const gradient = c.createRadialGradient(0, 0, 0.1, 0, 0, 1)
  const color = pale ? '#f6faff' : '#03091b'
  gradient.addColorStop(0, color + (pale ? '99' : '62'))
  gradient.addColorStop(0.59, color + (pale ? '65' : '48'))
  gradient.addColorStop(1, color + '00')
  c.fillStyle = gradient
  c.fillRect(-1, -1, 2, 2)
  c.restore()
}

export function drawAtmosphere(
  c: Ctx,
  t: ThemeSettings,
  time: number,
  progress: number,
  scene?: SceneLayout
): void {
  c.save()
  c.globalAlpha = t.decoration
  const builtIn = !scene || (scene.background.useImage && scene.background.imageSource === 'theme')
  const safeTop = scene?.lyricZone.enabled ? (1 - scene.lyricZone.height) * 1080 : 1080
  const damp = scene?.lyricZone.enabled ? scene.lyricZone.attenuation : 0
  const attenuation = (y: number): number =>
    1 - damp * Math.max(0, Math.min(1, (y - safeTop + 60) / 60))
  if (t.id === 'dusk') {
    c.fillStyle = 'rgba(26,12,54,' + (0.08 + 0.32 * progress) + ')'
    c.fillRect(0, 0, 1920, 1080)
    if (builtIn) rail(c, time)
  }
  if (t.id === 'neon') {
    const g = c.createLinearGradient(0, 0, 0, 1080)
    g.addColorStop(0, '#04042788')
    g.addColorStop(0.49, '#06042127')
    g.addColorStop(1, '#030516d9')
    c.fillStyle = g
    c.fillRect(0, 0, 1920, 1080)
    for (let i = 0; i < 20; i++) {
      const a = wrap(i * 0.231 + time * 0.37)
      c.strokeStyle = i % 2 ? t.accent : '#ff2ca1'
      c.globalAlpha = t.decoration * a * 0.77 * attenuation(639 + 425 * a)
      c.lineWidth = 1 + a * 4
      const dx = (i % 2 ? 1 : -1) * (420 + i * 72)
      c.beginPath()
      c.moveTo(970 + dx * a, 596 + 425 * a)
      c.lineTo(970 + dx * (a + 0.1), 639 + 425 * a)
      c.stroke()
    }
  }
  if (t.id === 'ocean') {
    c.globalAlpha *= 0.065
    const g = c.createLinearGradient(0, 0, 0, 810)
    g.addColorStop(0, '#dbffff')
    g.addColorStop(1, '#b6ffff00')
    c.fillStyle = g
    for (let i = 0; i < 8; i++) {
      const x = 1220 + i * 83 + 20 * Math.sin(i + time * 0.25)
      c.beginPath()
      c.moveTo(x, 0)
      c.lineTo(x + 30, 0)
      c.lineTo(x - 550, 810)
      c.lineTo(x - 700, 810)
      c.fill()
    }
  }
  if (scene && builtIn && t.decoration > 0) {
    c.globalAlpha = t.decoration
    shade(c, scene, t)
  }
  // Stateless per-particle sample. A seek, render retry or segment cut never advances an RNG.
  let seed = t.seed | 0
  const random = (): number => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const snow = t.id === 'snow',
    rain = t.id === 'neon',
    bubbles = t.id === 'ocean',
    petals = t.id === 'dusk'
  const count = Math.round(t.density * (snow || rain ? 360 : petals ? 54 : 170))
  c.strokeStyle = c.fillStyle = bubbles || rain ? t.accent : petals ? '#ffbea9' : '#ffffff'
  for (let i = 0; i < count; i++) {
    const phase = random() * 6.28,
      z = random(),
      a = random(),
      b = random()
    const sway = Math.sin(time * 0.62 + phase)
    const v = rain ? 0.55 : snow ? 0.046 : bubbles ? -0.036 : petals ? 0.06 : 0
    const y = wrap(b + time * v * (0.55 + z)) * 1160 - 40
    const x =
      wrap(
        a + (rain ? -y * 0.00012 : snow || petals ? time * 0.009 + sway * 0.018 : sway * 0.006)
      ) *
        1960 -
      20
    const r = 1 + z * z * (snow ? 5 : bubbles ? 6 : petals ? 7 : 2)
    const title = scene?.texts.songTitle.rect
    const inTitle =
      title &&
      x > title.x * 1920 - 12 &&
      x < (title.x + title.w) * 1920 + 12 &&
      y > title.y * 1080 - 55 &&
      y < (title.y + title.h) * 1080 + 12
    const fade = attenuation(y + (rain ? 42 : r)) * (inTitle ? 0.18 : 1)
    c.globalAlpha = (0.29 + 0.56 * z + 0.12 * sway) * fade
    if (c.globalAlpha === 0) continue
    c.beginPath()
    if (rain) {
      c.globalAlpha *= 0.58
      c.lineWidth = 0.5 + z
      c.moveTo(x, y)
      c.lineTo(x - 9, y + 42)
      c.stroke()
    } else if (bubbles) {
      c.globalAlpha *= 0.64
      c.lineWidth = 1
      c.arc(x, y, r, 0, Math.PI * 2)
      c.stroke()
      c.beginPath()
      c.arc(x - r * 0.36, y - r * 0.4, r * 0.24, 0, Math.PI * 2)
      c.fill()
    } else if (petals) {
      c.ellipse(x, y, r, r * (0.15 + 0.35 * Math.abs(sway)), phase + time * 0.7, 0, Math.PI * 2)
      c.fill()
    } else {
      c.arc(x, y, r, 0, Math.PI * 2)
      c.fill()
      if (z > 0.8) {
        c.globalAlpha *= 0.16
        c.beginPath()
        c.arc(x, y, r * 2, 0, Math.PI * 2)
        c.fill()
      }
    }
  }
  c.restore()
}
