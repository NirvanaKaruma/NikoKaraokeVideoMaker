import { installTheme, type ThemeSettings, type ThemeTemplate } from '@shared/themes'
import { useCallback, useMemo, useRef, useState } from 'react'
import {
  type AudioEngineConfig,
  type LyricZone,
  type BackgroundConfig,
  type BeatFxConfig,
  type CanvasFxConfig,
  DEFAULT_LAYOUT,
  type EditorConfig,
  type ExportConfig,
  type IntroOutroConfig,
  type MainImageConfig,
  type NormRect,
  type ProjectLayout,
  type TextLayerConfig,
  type VisualizerConfig,
  sceneOf
} from '@shared/layout'
import { getByPath, type Keyframe, type PropertyTrack } from '@shared/timeline'
import {
  catalogEntry,
  collectKeyframePaths,
  firstChangedKeyframePath
} from '@shared/keyframeCatalog'
import type { ProjectController } from './projectTypes'
import { useProjectAssets, useAssetEdits } from './useProjectAssets'
import { useProjectLayers } from './useProjectLayers'
import { useProjectHistory } from './useProjectHistory'
import { useProjectTimeline } from './useProjectTimeline'
import { useProjectPersistence } from './useProjectPersistence'

export type { ProjectController } from './projectTypes'
export type { CanvasImageElement, ProjectAssets } from './projectAssets'
export { COVER_EXTENSIONS, AUDIO_EXTENSIONS } from './useProjectAssets'

// 明确单项编辑路径。把关键帧重置为与基准相同的值时，单靠基准差异无法定位该帧。
function fieldPath(prefix: string, patch: object): string | undefined {
  const keys = Object.keys(patch)
  return keys.length === 1 ? prefix + '.' + keys[0] : undefined
}

/** 每个编辑器只创建一次工程状态。连续操作都从同步更新的引用读取。 */
export function useProject(): ProjectController {
  const [layout, setLayout] = useState<ProjectLayout>(() => structuredClone(DEFAULT_LAYOUT))
  const layoutRef = useRef(layout)
  // ── 1.0.0 T4：编辑上下文化。编辑目标（null=全局基线）→ 所有布局写入路由（继承式写时复制）──
  const [editSegId, setEditSegIdState] = useState<string | null>(null)
  const editSegIdRef = useRef<string | null>(null)
  /** 设置/清除段级编辑目标（选择某片段 = 面板与画布进入该段视图） */
  const setEditSegment = useCallback((id: string | null) => {
    editSegIdRef.current = id
    setEditSegIdState(id)
  }, [])

  // PR 式面板 auto-keyframe：当前播放头（App 每帧同步）；面板改可关键帧属性 → 写播放头处帧
  const kfCurTRef = useRef<number | null>(null)
  const setKfCurT = useCallback((t: number | null) => {
    kfCurTRef.current = t
  }, [])
  /** 自动创建：面板改任何可关键帧属性 → 立即建/写帧（默认开；关=先打帧才接管） */
  const kfAutoRef = useRef(false)
  const setKfAuto = useCallback((on: boolean) => {
    kfAutoRef.current = on
  }, [])

  /** 当前编辑视图：段（未物化=全局快照）或全局基线；面板/画布只读此对象 */
  const editSegIndex = editSegId
    ? (layout.timeline?.segments ?? []).findIndex((s) => s.id === editSegId) + 1
    : 0
  const editSeg = editSegIndex > 0 ? (layout.timeline?.segments ?? [])[editSegIndex - 1] : null
  const view = useMemo<ProjectLayout>(
    () => (editSeg?.layout ? { ...editSeg.layout, timeline: layout.timeline } : layout),
    [editSeg, layout]
  )

  /** 同步应用布局并更新 ref（保证连续操作的快照准确） */
  const applyLayout = useCallback((next: ProjectLayout) => {
    layoutRef.current = next
    setLayout(next)
  }, [])

  const store = useProjectAssets()
  const { pushHistory, clearHistory, ...history } = useProjectHistory(
    { layoutRef, applyLayout },
    store,
    editSegIdRef,
    setEditSegment
  )
  const [previewSession, setPreviewSession] = useState(0)
  const resetEditing = useCallback(() => {
    setPreviewSession((n) => n + 1)
    clearHistory()
    setEditSegment(null)
    kfCurTRef.current = null
  }, [clearHistory, setEditSegment])
  /**
   * 提交布局补丁：路由到当前编辑目标。
   * 全局基线 → 直接应用；段视图 → 写时复制（base = seg.layout ?? 全局，首次改动自动物化「一改即拆」）。
   */
  const commit = useCallback(
    (fn: (l: ProjectLayout) => ProjectLayout, targetPath?: string | null) => {
      pushHistory()
      const base = layoutRef.current
      const segId = editSegIdRef.current
      const seg = segId ? (base.timeline?.segments ?? []).find((s) => s.id === segId) : null
      const viewBase = seg?.layout ? { ...seg.layout, timeline: base.timeline } : base
      const next = fn(viewBase)
      // ── PR 式 auto-keyframe：可关键帧路径变更 → 写播放头处帧（自动开=首次即建帧；关=需已有轨道） ──
      const curT = kfCurTRef.current
      if (curT != null && targetPath !== null) {
        const paths = collectKeyframePaths(viewBase)
        const changedPath =
          targetPath && paths.includes(targetPath)
            ? targetPath
            : firstChangedKeyframePath(viewBase, next, paths)
        if (changedPath != null && catalogEntry(changedPath)?.autoKf !== false) {
          const tracks = seg ? (seg.keyframes ?? []) : (base.timeline?.keyframes ?? [])
          const hasTrack = tracks.some((tr) => tr.path === changedPath && tr.frames.length > 0)
          if (kfAutoRef.current || hasTrack) {
            const v = getByPath(next, changedPath)
            if (typeof v === 'number' || typeof v === 'string') {
              const rel = seg ? Math.max(0, curT - seg.startSec) : curT
              const t = +rel.toFixed(3)
              const frame: Keyframe = { t, value: v, easing: 'linear' }
              let tracks2: PropertyTrack[]
              const exist = tracks.find((tr) => tr.path === changedPath)
              if (exist) {
                tracks2 = tracks.map((tr) =>
                  tr.path !== changedPath
                    ? tr
                    : {
                        ...tr,
                        frames: [...tr.frames.filter((f) => Math.abs(f.t - t) > 0.01), frame].sort(
                          (a, b) => a.t - b.t
                        )
                      }
                )
              } else {
                tracks2 = [...tracks, { path: changedPath, frames: [frame] }]
              }
              if (seg) {
                const segments = (base.timeline?.segments ?? []).map((s) =>
                  s.id === segId ? { ...s, keyframes: tracks2 } : s
                )
                applyLayout({ ...base, timeline: { ...base.timeline, segments } })
              } else {
                applyLayout({
                  ...base,
                  timeline: { ...(base.timeline ?? { segments: [] }), keyframes: tracks2 }
                })
              }
              return
            }
          }
        }
      }
      // ── 缺省：写基准（全局直改 或 段写时复制物化） ──
      if (!seg) {
        applyLayout(next)
        return
      }
      const segments = (base.timeline?.segments ?? []).map((s) =>
        s.id === segId ? { ...s, layout: sceneOf(next) } : s
      )
      applyLayout({ ...base, timeline: { ...base.timeline, segments } })
    },
    [applyLayout, pushHistory]
  )

  const actions = { layoutRef, applyLayout, pushHistory, commit }
  const persistence = useProjectPersistence(layout, actions, store, resetEditing)
  const assetEdits = useAssetEdits(store, actions)
  const layers = useProjectLayers(actions, store.loadOverlayUrl)
  const timeline = useProjectTimeline(actions)
  const applyTheme = useCallback(
    (template: ThemeTemplate | null) => {
      commit((l) => installTheme(l, template), null)
    },
    [commit]
  )
  const applyThemeToAll = useCallback(
    (template: ThemeTemplate) => {
      const layout = layoutRef.current
      pushHistory()
      const next = installTheme(layout, template)
      const segments = layout.timeline.segments.map((seg) =>
        seg.layout
          ? {
              ...seg,
              layout: sceneOf(installTheme({ ...seg.layout, timeline: layout.timeline }, template))
            }
          : seg
      )
      applyLayout({ ...next, timeline: { ...layout.timeline, segments } })
    },
    [pushHistory, applyLayout]
  )
  const updateTheme = useCallback(
    (patch: Partial<ThemeSettings>) => {
      commit((l) => (l.theme ? { ...l, theme: { ...l.theme, ...patch } } : l), null)
    },
    [commit]
  )
  const updateBackground = useCallback(
    (patch: Partial<BackgroundConfig>) => {
      commit((l) => ({ ...l, background: { ...l.background, ...patch } }))
    },
    [commit]
  )

  const updateMainRect = useCallback(
    (rect: NormRect) => {
      commit((l) => ({ ...l, mainImage: { ...l.mainImage, rect } }))
    },
    [commit]
  )

  const updateMainImage = useCallback(
    (patch: Partial<MainImageConfig>) => {
      commit((l) => ({ ...l, mainImage: { ...l.mainImage, ...patch } }))
    },
    [commit]
  )

  const updateText = useCallback(
    (kind: 'songTitle' | 'artist', patch: Partial<TextLayerConfig>) => {
      commit((l) => ({
        ...l,
        texts: { ...l.texts, [kind]: { ...l.texts[kind], ...patch } }
      }))
    },
    [commit]
  )

  /** 全局直达（1.0.0 T4）：歌曲标题/作者输入栏——项目元数据，不随编辑目标路由 */
  const updateTextGlobal = useCallback(
    (kind: 'songTitle' | 'artist', patch: Partial<TextLayerConfig>) => {
      pushHistory()
      applyLayout({
        ...layoutRef.current,
        texts: {
          ...layoutRef.current.texts,
          [kind]: { ...layoutRef.current.texts[kind], ...patch }
        }
      })
    },
    [pushHistory, applyLayout]
  )

  const updateVisualizer = useCallback(
    (patch: Partial<VisualizerConfig>) => {
      commit(
        (l) => ({ ...l, visualizer: { ...l.visualizer, ...patch } }),
        fieldPath('visualizer', patch)
      )
    },
    [commit]
  )

  const updateBackgroundFx = useCallback(
    (patch: Partial<BackgroundConfig['fx']>) => {
      commit(
        (l) => ({
          ...l,
          background: { ...l.background, fx: { ...l.background.fx, ...patch } }
        }),
        fieldPath('background.fx', patch)
      )
    },
    [commit]
  )

  const updateImageFx = useCallback(
    (patch: Partial<MainImageConfig['fx']>) => {
      commit(
        (l) => ({
          ...l,
          mainImage: { ...l.mainImage, fx: { ...l.mainImage.fx, ...patch } }
        }),
        fieldPath('mainImage.fx', patch)
      )
    },
    [commit]
  )

  const updateTextEntry = useCallback(
    (kind: 'songTitle' | 'artist', patch: Partial<TextLayerConfig['entry']>) => {
      commit(
        (l) => ({
          ...l,
          texts: {
            ...l.texts,
            [kind]: { ...l.texts[kind], entry: { ...l.texts[kind].entry, ...patch } }
          }
        }),
        fieldPath('texts.' + kind + '.entry', patch)
      )
    },
    [commit]
  )

  const updateLyricZone = useCallback(
    (patch: Partial<LyricZone>) => {
      commit(
        (l) => ({ ...l, lyricZone: { ...l.lyricZone, ...patch } }),
        fieldPath('lyricZone', patch) ?? null
      )
    },
    [commit]
  )

  const updateCanvasFx = useCallback(
    (patch: Partial<CanvasFxConfig>, strengthId?: string | null) => {
      // 增删整项时保留其他特效的基准，避免将面板当前帧的值写回全局。
      if (strengthId === null && patch.effects) {
        const entries = Object.entries(patch.effects)
        commit(
          (l) => ({
            ...l,
            canvasFx: {
              effects: Object.fromEntries(
                entries.map(([id, item]) => [id, l.canvasFx.effects[id] ?? item])
              )
            }
          }),
          null
        )
      } else if (strengthId) {
        const item = patch.effects?.[strengthId]
        if (!item) return
        commit(
          (l) => ({ ...l, canvasFx: { effects: { ...l.canvasFx.effects, [strengthId]: item } } }),
          'canvasFx.effects.' + strengthId + '.strength'
        )
      } else {
        commit((l) => ({ ...l, canvasFx: { ...l.canvasFx, ...patch } }))
      }
    },
    [commit]
  )

  const updateIntroOutro = useCallback(
    (patch: Partial<IntroOutroConfig>) => {
      commit((l) => ({ ...l, introOutro: { ...l.introOutro, ...patch } }))
    },
    [commit]
  )

  const updateBeatFx = useCallback(
    (patch: Partial<BeatFxConfig>) => {
      commit((l) => ({ ...l, beat: { ...l.beat, ...patch } }), fieldPath('beat', patch))
    },
    [commit]
  )

  const updateAudioEngine = useCallback(
    (patch: Partial<AudioEngineConfig>) => {
      pushHistory()
      applyLayout({ ...layoutRef.current, audio: { ...layoutRef.current.audio, ...patch } })
    },
    [pushHistory, applyLayout]
  )

  const updateExport = useCallback(
    (patch: Partial<ExportConfig>) => {
      pushHistory()
      applyLayout({ ...layoutRef.current, export: { ...layoutRef.current.export, ...patch } })
    },
    [pushHistory, applyLayout]
  )

  /** 0.9.0：编辑器选项（吸附开关等） */
  const updateEditor = useCallback(
    (patch: Partial<EditorConfig>) => {
      pushHistory()
      applyLayout({ ...layoutRef.current, editor: { ...layoutRef.current.editor, ...patch } })
    },
    [applyLayout, pushHistory]
  )

  const {
    assets,
    fileError,
    setCoverFile,
    setCoverFromUrl,
    setOverlayFromUrl,
    setAudioFile,
    setFontFile
  } = store
  return {
    layout,
    previewSession,
    /** 当前编辑视图（1.0.0 T4：段视图或全局基线） */
    view,
    /** 当前编辑目标（null=全局） */
    editSegId,
    /** 1-based 片段序号（0=全局） */
    editSegIndex,
    setEditSegment,
    setKfCurT,
    setKfAuto,
    applyTheme,
    applyThemeToAll,
    updateTheme,
    updateBackground,
    updateMainRect,
    updateMainImage,
    updateText,
    updateTextGlobal,
    updateVisualizer,
    updateBackgroundFx,
    updateImageFx,
    updateTextEntry,
    updateCanvasFx,
    updateLyricZone,
    updateIntroOutro,
    updateBeatFx,
    updateAudioEngine,
    updateExport,

    updateEditor,
    assets,
    fileError,
    setCoverFile,
    setCoverFromUrl,
    setOverlayFromUrl,
    setAudioFile,
    setFontFile,
    ...assetEdits,
    ...history,
    ...layers,
    ...timeline,
    ...persistence
  }
}
