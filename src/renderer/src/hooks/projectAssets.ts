import { restoreTheme } from '@shared/themes'
import { restoreLyricZone } from '@shared/lyrics'
import {
  DEFAULT_LAYOUT,
  migrateCanvasFx,
  sceneOf,
  type ProjectLayout,
  type SceneLayout
} from '@shared/layout'
import { bindOverlayTracks, type PropertyTrack } from '@shared/timeline'
import type { ProjectFile } from '@shared/project'
import { t } from '@shared/i18n'

export type CanvasImageElement = HTMLImageElement | HTMLCanvasElement
interface ImageSource {
  name: string
  file: File | null
  url: string
}
type DiskSource = { name: string; path: string }

export interface ProjectAssets {
  coverUrl: string | null
  coverFile: File | null
  coverName: string
  coverElement: CanvasImageElement | null
  bgUrl: string | null
  bgFile: File | null
  bgName: string
  bgElement: CanvasImageElement | null
  audioUrl: string | null
  audioFile: File | null
  audioSource: DiskSource | null
  fontFile: File | null
  fontSource: DiskSource | null
  overlayImages: Record<string, ImageSource & { element: CanvasImageElement | null }>
}

export const EMPTY_ASSETS: ProjectAssets = {
  coverUrl: null,
  coverFile: null,
  coverName: 'cover.png',
  coverElement: null,
  bgUrl: null,
  bgFile: null,
  bgName: 'background.png',
  bgElement: null,
  audioUrl: null,
  audioFile: null,
  audioSource: null,
  fontFile: null,
  fontSource: null,
  overlayImages: {}
}

export function releaseAssets(a: ProjectAssets): void {
  for (const url of [
    a.coverUrl,
    a.bgUrl,
    a.audioUrl,
    ...Object.values(a.overlayImages).map((o) => o.url)
  ]) {
    if (url?.startsWith('blob:')) URL.revokeObjectURL(url)
  }
}

// 只比较素材来源。异步解码和撤销后重建的 blob URL 不算编辑，替换同名文件算编辑。
export function snapshotOf(
  layout: ProjectLayout,
  a: ProjectAssets
): { json: string; sources: (string | File | null)[] } {
  const ids = Object.keys(a.overlayImages).sort()
  return {
    json: JSON.stringify([layout, ids, a.audioSource, a.fontSource]),
    sources: [
      a.coverFile ?? a.coverUrl,
      a.bgFile ?? a.bgUrl,
      a.audioFile,
      a.fontFile,
      ...ids.map((id) => a.overlayImages[id].file ?? a.overlayImages[id].url)
    ]
  }
}
export function sameSnapshot(
  a: ReturnType<typeof snapshotOf>,
  b: ReturnType<typeof snapshotOf>
): boolean {
  return a.json === b.json && a.sources.every((value, i) => value === b.sources[i])
}

// 仅保留原始 File 或 dataURL，历史栈不持有解码后的图像及画布。
export function historyEntry(
  layout: ProjectLayout,
  a: ProjectAssets
): { json: string; bg: ImageSource | null; overlays: Record<string, ImageSource> } {
  const overlays: Record<string, ImageSource> = {}
  for (const [id, { name, url, file }] of Object.entries(a.overlayImages))
    overlays[id] = { name, url, file }
  const bg = a.bgUrl ? { file: a.bgFile, url: a.bgUrl, name: a.bgName } : null
  return { json: JSON.stringify(layout), bg, overlays }
}

async function embedded(
  file: File | null,
  url: string | null,
  name: string
): Promise<ProjectFile['cover']> {
  if (!file) return url?.startsWith('data:') ? { name, dataUrl: url } : null
  const bytes = new Uint8Array(await file.arrayBuffer())
  let bin = ''
  for (let i = 0; i < bytes.length; i += 8192)
    bin += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return { name: file.name, dataUrl: 'data:' + (file.type || 'image/png') + ';base64,' + btoa(bin) }
}

// V1 磁盘格式沿用数字下标。仅在写出快照时按当前次序换算，读入立刻绑定到图层 ID。
function layoutForFile(layout: ProjectLayout): ProjectLayout {
  const copy = structuredClone(layout)
  function writePaths(tracks: PropertyTrack[] | undefined, scene: SceneLayout): void {
    for (const track of tracks ?? []) {
      const match = /^overlayLayers\.@([^.]+)\.(.+)$/.exec(track.path)
      if (!match) continue
      const index = scene.overlayLayers.findIndex((o) => o.id === match[1])
      if (index >= 0) track.path = 'overlayLayers.' + index + '.' + match[2]
    }
  }
  writePaths(copy.timeline.keyframes, copy)
  for (const seg of copy.timeline.segments) writePaths(seg.keyframes, seg.layout ?? copy)
  return copy
}

export async function serializeProject(
  layout: ProjectLayout,
  a: ProjectAssets
): Promise<ProjectFile> {
  const overlays: NonNullable<ProjectFile['overlays']> = []
  for (const layer of layout.overlayLayers) {
    const source = a.overlayImages[layer.id]
    if (!source) continue
    const image = await embedded(source.file, source.url, source.name)
    if (image) overlays.push({ layerId: layer.id, ...image })
  }
  return {
    version: 1,
    app: 'NikoKaraokeVideoMaker',
    savedAt: new Date().toISOString(),
    layout: layoutForFile(layout),
    cover: await embedded(a.coverFile, a.coverUrl, a.coverName),
    backgroundImage: await embedded(a.bgFile, a.bgUrl, a.bgName),
    audio: a.audioSource,
    font: a.fontSource,
    overlays
  }
}

export function restoreLayout(incoming: ProjectLayout): ProjectLayout {
  const base = structuredClone(DEFAULT_LAYOUT)
  function restoreScene(l: SceneLayout): SceneLayout {
    const theme = restoreTheme(l.theme)
    return {
      ...sceneOf(base),
      ...sceneOf(l),
      ...(l.theme ? { theme } : {}),
      background: {
        ...base.background,
        ...l.background,
        ...(!theme && l.background?.imageSource === 'theme'
          ? { imageSource: 'cover' as const }
          : {}),
        fx: { ...base.background.fx, ...l.background?.fx }
      },
      mainImage: {
        ...base.mainImage,
        ...l.mainImage,
        fx: { ...base.mainImage.fx, ...l.mainImage?.fx }
      },
      texts: {
        songTitle: {
          ...base.texts.songTitle,
          ...l.texts?.songTitle,
          entry: { ...base.texts.songTitle.entry, ...l.texts?.songTitle?.entry }
        },
        artist: {
          ...base.texts.artist,
          ...l.texts?.artist,
          entry: { ...base.texts.artist.entry, ...l.texts?.artist?.entry }
        },
        extraTexts: Object.fromEntries(
          Object.entries(l.texts?.extraTexts ?? {}).map(([id, text]) => [
            id,
            { ...text, entry: { ...base.texts.songTitle.entry, ...text.entry } }
          ])
        )
      },
      visualizer: { ...base.visualizer, ...l.visualizer },
      export: { ...base.export, ...l.export },
      beat: { ...base.beat, ...l.beat },
      lyricZone: restoreLyricZone(l.lyricZone),
      canvasFx: migrateCanvasFx(l.canvasFx ?? base.canvasFx),
      introOutro: {
        ...base.introOutro,
        ...l.introOutro,
        finalComposite:
          l.introOutro?.finalComposite ??
          !(
            l.introOutro?.introFade > 0 ||
            l.introOutro?.introTitleCard > 0 ||
            l.introOutro?.outroFade > 0
          )
      },
      audio: { ...base.audio, ...l.audio },
      editor: { ...base.editor, ...l.editor },
      overlayLayers: l.overlayLayers ?? []
    }
  }
  const scene = restoreScene(incoming)
  const doc = incoming.timeline ?? base.timeline
  const timeline = {
    ...doc,
    segments: doc.segments.map((s) => {
      const layout = s.layout ? restoreScene(s.layout) : null
      return { ...s, layout, keyframes: bindOverlayTracks(s.keyframes ?? [], layout ?? scene) }
    })
  }
  if (doc.keyframes) timeline.keyframes = bindOverlayTracks(doc.keyframes, scene)
  return { ...base, ...scene, timeline }
}

/** File 由内存重建时 Electron 不再提供原路径。保留磁盘引用，即使本次素材缺失也能下次重试。 */
export async function readSource(
  source: DiskSource | null,
  kind: 'audio' | 'font',
  warnings: string[]
): Promise<File | null> {
  if (!source) return null
  if (!source.path) {
    warnings.push(t(kind === 'audio' ? 'project.audioNoPath' : 'project.fontNoPath'))
    return null
  }
  const res = await window.api.project.readFile(source.path)
  if (!res.ok || !res.buffer) {
    warnings.push(
      t(kind === 'audio' ? 'project.audioMissing' : 'project.fontMissing', { path: source.path })
    )
    return null
  }
  const mime: Record<string, string> = {
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    flac: 'audio/flac',
    mp4: 'video/mp4'
  }
  const ext = source.name.split('.').pop()?.toLowerCase() ?? ''
  return new File([res.buffer], source.name, {
    type: kind === 'font' ? 'font/ttf' : (mime[ext] ?? 'application/octet-stream')
  })
}
