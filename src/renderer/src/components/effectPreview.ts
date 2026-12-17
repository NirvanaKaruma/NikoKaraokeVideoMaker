import { createContext } from 'react'
import { DEFAULT_LAYOUT, sceneOf, type ProjectLayout } from '@shared/layout'
import { getByPath, setByPath } from '@shared/timeline'

export type SliderDraft = { path: string; value: number }
export interface PreviewControls {
  setDraft: (draft: SliderDraft | null) => void
  muted: ReadonlySet<string>
  toggle: (path: string) => void
  restore: () => void
}
export const EffectPreview = createContext<PreviewControls | null>(null)

export function defaultParameter(path: string): number {
  const value = getByPath(DEFAULT_LAYOUT, path)
  if (typeof value === 'number') return value
  return path.endsWith('.entry.durationSec') ? DEFAULT_LAYOUT.texts.songTitle.entry.durationSec : 0
}

/** 临时值只施加在当前时间点的解析副本上，不进入历史、项目文件或导出。 */
export function previewLayout(
  layout: ProjectLayout,
  draft: SliderDraft | null,
  muted: ReadonlySet<string>
): ProjectLayout {
  if (!draft && !muted.size) return layout
  const scene = structuredClone(sceneOf(layout))
  function patch(path: string, value: number): void {
    if (typeof getByPath(scene, path) === 'number')
      setByPath(scene as unknown as Record<string, unknown>, path, value)
  }
  if (draft) patch(draft.path, draft.value)
  for (const path of muted) patch(path, 0)
  if (muted.has('*')) {
    if (scene.theme)
      Object.assign(scene.theme, {
        speed: 0,
        density: 0,
        decoration: 0,
        spectrum: 'classic',
        progress: false
      })
    scene.canvasFx = { effects: {} }
    scene.background.fx = { ...DEFAULT_LAYOUT.background.fx }
    scene.mainImage.fx = {
      ...scene.mainImage.fx,
      breathe: 0,
      rotateDeg: 0,
      glowPulse: 0,
      spin: 0,
      neon: 0,
      chase: 0,
      shockwave: 0
    }
    scene.beat = { ...DEFAULT_LAYOUT.beat }
    scene.introOutro = { ...DEFAULT_LAYOUT.introOutro }
    scene.lyricZone.dim = 0
    if (['mirror', 'neon', 'doubleRing'].includes(scene.visualizer.style))
      scene.visualizer.style = 'bars'
    for (const text of [
      scene.texts.songTitle,
      scene.texts.artist,
      ...Object.values(scene.texts.extraTexts)
    ])
      text.entry.type = 'none'
    for (const layer of scene.overlayLayers) {
      layer.fx.breathe = 0
      layer.fx.rotateDeg = 0
      layer.fx.glowPulse = 0
      layer.entry.type = 'none'
    }
  }
  return { ...scene, timeline: layout.timeline }
}
