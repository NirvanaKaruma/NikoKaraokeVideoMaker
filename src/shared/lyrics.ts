import { DEFAULT_LYRIC_ZONE, type LyricZone, type SceneLayout, type NormRect } from './layout'
import { scratch } from './scenePostFx'

export function restoreLyricZone(input?: Partial<LyricZone>): LyricZone {
  const value = { ...DEFAULT_LYRIC_ZONE, ...input }
  const clamp = (v: number, fallback: number, min = 0, max = 1): number =>
    Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback
  return {
    enabled: value.enabled === true,
    guides: value.guides !== false,
    lines: value.lines === 1 || value.lines === 3 ? value.lines : 2,
    height: clamp(value.height, DEFAULT_LYRIC_ZONE.height, 0.08, 0.55),
    dim: clamp(value.dim, 0),
    attenuation: clamp(value.attenuation, 0)
  }
}

export function lyricOverlaps(scene: SceneLayout): Set<string> {
  const ids = new Set<string>()
  const zone = scene.lyricZone
  if (!zone?.enabled || !zone.guides) return ids
  const add = (id: string, r: NormRect): void => {
    if (scene.layers && !scene.layers.some((item) => item.id === id && !item.hidden)) return
    if (r.x < 1 && r.x + r.w > 0 && r.y < 1 && r.y + r.h > 1 - zone.height) ids.add(id)
  }
  if (
    scene.theme?.progress &&
    scene.theme.y + (scene.theme.id === 'ocean' ? 0.03 : 0.019) > 1 - zone.height
  )
    ids.add('theme-progress')
  add('main', scene.mainImage.rect)
  add('visualizer', scene.visualizer.rect)
  for (const key of ['songTitle', 'artist'] as const) {
    if (scene.texts[key].text.trim()) add(key, scene.texts[key].rect)
  }
  for (const [id, text] of Object.entries(scene.texts.extraTexts ?? {})) {
    if (text.text.trim()) add('text:' + id, text.rect)
  }
  for (const layer of scene.overlayLayers ?? []) {
    if (layer.opacity > 0) add('overlay:' + layer.id, layer.rect)
  }
  return ids
}

/** 只保存底部区域。羽化发生在安全区上沿，区域内的衰减值恒定。 */
export function protectLyrics(
  ctx: CanvasRenderingContext2D,
  zone: LyricZone,
  draw: () => void,
  hasEffects: boolean
): void {
  const { width: w, height: h } = ctx.canvas
  const top = Math.round(h * (1 - zone.height))
  const y = Math.max(0, top - Math.ceil(h * 0.045))
  const source = hasEffects && zone.attenuation > 0 ? scratch(ctx, 'lyrics', w, h - y) : null
  if (source) {
    source.globalCompositeOperation = 'copy'
    source.drawImage(ctx.canvas, 0, y, w, h - y, 0, 0, w, h - y)
    source.globalCompositeOperation = 'destination-in'
    const mask = source.createLinearGradient(0, 0, 0, top - y)
    mask.addColorStop(0, 'transparent')
    mask.addColorStop(1, 'black')
    source.fillStyle = mask
    source.fillRect(0, 0, w, h - y)
  }
  draw()
  ctx.save()
  if (source) {
    ctx.globalAlpha = zone.attenuation
    ctx.drawImage(source.canvas, 0, y)
  }
  if (zone.dim > 0) {
    const dim = ctx.createLinearGradient(0, y, 0, top)
    dim.addColorStop(0, 'transparent')
    dim.addColorStop(1, 'black')
    ctx.fillStyle = dim
    ctx.globalAlpha = zone.dim
    ctx.fillRect(0, y, w, h - y)
  }
  ctx.restore()
}
