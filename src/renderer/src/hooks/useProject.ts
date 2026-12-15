import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AudioEngineConfig,
  BackgroundConfig,
  BeatFxConfig,
  CanvasFxConfig,
  DEFAULT_LAYOUT,
  EditorConfig,
  ExportConfig,
  IntroOutroConfig,
  LayerItem,
  MainImageConfig,
  CJK_FONT_STACK,
  NormRect,
  OverlayLayerConfig,
  ProjectLayout,
  TextLayerConfig,
  VisualizerConfig,
  defaultLayerOrder,
  sceneOf
} from '@shared/layout'
import {
  bindOverlayTracks,
  overlayPathPrefix,
  clampSegmentBoundsToNeighbors,
  clampSegmentsToDuration,
  getByPath,
  splitTimelineAt,
  type CutTransitionSpec,
  type Keyframe,
  type PropertyTrack
} from '@shared/timeline'
import {
  catalogEntry,
  collectKeyframePaths,
  firstChangedKeyframePath
} from '@shared/keyframeCatalog'
import type { ProjectFile } from '@shared/project'
import { t } from '@shared/i18n'

import {
  EMPTY_ASSETS,
  historyEntry,
  readSource,
  releaseAssets,
  restoreLayout,
  sameSnapshot,
  serializeProject,
  snapshotOf,
  type ProjectAssets
} from './projectAssets'
export type { CanvasImageElement, ProjectAssets } from './projectAssets'

export const COVER_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp']
/** 音频 + 可提取音轨的视频（预览解码由 Chromium 支持，导出由 ffmpeg 提取音轨） */
export const AUDIO_EXTENSIONS = ['mp3', 'wav', 'flac', 'm4a', 'ogg', 'mp4', 'm4v', 'mov', 'webm']

/** 大图解码上限（长边像素）：超过则在解码后缩放一次——12MP 原图直接给 Konva
 * 会造成纹理上传/绘制卡顿（导入冻结）。3200px 覆盖 2K（2560）无缩放损失，
 * 仅对 4K 导出有轻微收紧（4K 图源本就常需放大，视觉影响可忽略）。 */
const MAX_IMAGE_EDGE = 3200

/** 解码后按上限缩放（保持透明通道；≤上限则原样返回） */
function capImage(img: HTMLImageElement): HTMLImageElement | HTMLCanvasElement {
  const iw = img.naturalWidth || img.width
  const ih = img.naturalHeight || img.height
  if (Math.max(iw, ih) <= MAX_IMAGE_EDGE || iw <= 0 || ih <= 0) return img
  const s = MAX_IMAGE_EDGE / Math.max(iw, ih)
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(iw * s))
  c.height = Math.max(1, Math.round(ih * s))
  const ctx = c.getContext('2d')
  if (ctx) ctx.drawImage(img, 0, 0, c.width, c.height)
  return c
}

/**
 * 项目状态：归一化布局（唯一数据源）+ 输入资产。
 * 预览与导出都从这份状态读取，保证所见即所得（核心约束 A）。
 */
export function useProject(): {
  layout: ProjectLayout
  /** 当前编辑视图（1.0.0 T4）：段视图或全局基线 */
  view: ProjectLayout
  /** 当前编辑目标（1.0.0 T4）：null=全局基线，否则片段 id */
  editSegId: string | null
  /** 1-based 片段序号（0=全局，1.0.0 T4） */
  editSegIndex: number
  setEditSegment: (id: string | null) => void
  /** PR 式面板 auto-keyframe：同步当前播放头（面板改可关键帧属性 → 写播放头处帧） */
  setKfCurT: (t: number | null) => void
  /** 自动创建关键帧开关（默认 true：面板任何可关键帧属性修改立即建/写帧） */
  setKfAuto: (on: boolean) => void
  assets: ProjectAssets
  fileError: string | null
  notice: string | null
  updateBackground: (patch: Partial<BackgroundConfig>) => void
  updateMainRect: (rect: NormRect) => void
  updateMainImage: (patch: Partial<MainImageConfig>) => void
  updateText: (kind: 'songTitle' | 'artist', patch: Partial<TextLayerConfig>) => void
  /** 全局直达文本更新（1.0.0 T4：歌曲信息输入栏不随编辑目标路由） */
  updateTextGlobal: (kind: 'songTitle' | 'artist', patch: Partial<TextLayerConfig>) => void
  updateVisualizer: (patch: Partial<VisualizerConfig>) => void
  updateBackgroundFx: (patch: Partial<BackgroundConfig['fx']>) => void
  updateImageFx: (patch: Partial<MainImageConfig['fx']>) => void
  updateTextEntry: (kind: 'songTitle' | 'artist', patch: Partial<TextLayerConfig['entry']>) => void
  updateCanvasFx: (patch: Partial<CanvasFxConfig>) => void
  updateIntroOutro: (patch: Partial<IntroOutroConfig>) => void
  updateBeatFx: (patch: Partial<BeatFxConfig>) => void
  updateAudioEngine: (patch: Partial<AudioEngineConfig>) => void
  updateExport: (patch: Partial<ExportConfig>) => void
  setCoverFile: (file: File | null) => void
  setCoverFromUrl: (url: string) => void
  /** 附加层图像（0.8.0）：设置/清除某层图像；file=null 清除 */
  setOverlayFile: (id: string, file: File | null) => void
  /** 附加层图像：从 dataURL 恢复（打开项目时用） */
  setOverlayFromUrl: (id: string, url: string) => void
  /** 自定义字体文件（0.8.0）：null = 清除 */
  setFontFile: (file: File | null) => void
  /** 附加层：新增（默认右下角/水印位），返回新层 id */
  addOverlayLayer: () => string
  /** 附加层：改配置（rect/opacity/fx/entry） */
  updateOverlayLayer: (id: string, patch: Partial<OverlayLayerConfig>) => void
  /** 附加层：删除（连同其图像资产） */
  removeOverlayLayer: (id: string) => void
  /** 附加层：z 序上移/下移（-1=上，1=下） */
  moveOverlayLayer: (id: string, dir: -1 | 1) => void
  /** 1.1.1 自定义文本框：新增（右下角默认位），返回 id */
  addTextLayer: () => string
  /** 1.1.1 自定义文本框：改配置（text/style/rect/entry——与歌曲名/作者同构） */
  updateTextLayer: (id: string, patch: Partial<TextLayerConfig>) => void
  /** 1.1.1 自定义文本框：删除 */
  removeTextLayer: (id: string) => void
  /** 1.0.0 时间轴段级 API */
  getSegmentLayoutView: (segId: string) => ProjectLayout
  updateSegmentLayout: (segId: string, patch: Partial<ProjectLayout>) => void
  addSegment: (startSec: number, endSec: number) => string
  removeSegment: (segId: string) => void
  splitSegment: (atSec: number, durationSec?: number) => void
  updateSegmentBounds: (segId: string, startSec: number, endSec: number) => void
  /** 段属性过渡（v4：过渡属于段落本身；boundary='in' 段首淡入 | 'out' 段尾淡出；patch = 时长/曲线，0–3s 钳制） */
  updateSegmentTransition: (
    segId: string,
    boundary: 'in' | 'out',
    patch: Partial<CutTransitionSpec>
  ) => void
  /** 段关键帧整体替换（T5；t 相对片段起点） */
  updateSegmentTracks: (segId: string, tracks: PropertyTrack[]) => void
  /** 全局基线关键帧整体替换（1.1.0 #3；t 绝对秒） */
  updateDocKeyframes: (tracks: PropertyTrack[]) => void
  /** 裸创建关键帧（空帧槽；segId=null → 全局） */
  addEmptyFrame: (segId: string | null, atSec: number) => void
  /** 空帧槽整体替换（段内 t 相对段起点） */
  updateFrameSlots: (segId: string | null, slots: number[]) => void
  /** 音频长度变化边界修正（T9；无改动时 no-op 不入历史） */
  clampTimelineToDuration: (durationSec: number) => void
  applySegmentToAll: (segId: string) => void
  /** 图层（0.9.0）：隐藏/锁定切换（None-null 时物化默认序） */
  updateLayerState: (id: string, patch: Partial<Pick<LayerItem, 'hidden' | 'locked'>>) => void
  /** 图层（0.9.0）：z 序上移/下移 */
  moveLayerState: (id: string, dir: -1 | 1) => void
  /** 编辑器选项（0.9.0）：吸附开关等 */
  updateEditor: (patch: Partial<EditorConfig>) => void
  setAudioFile: (file: File | null) => void
  setBgFile: (file: File | null) => void
  clearBgImage: () => void
  saveProject: () => Promise<boolean>
  /** 1.0.0 自动保存：静默写上次保存路径（无路径 → false，不弹对话框） */
  saveProjectSilent: () => Promise<boolean>
  loadProject: () => Promise<void>
  resetProject: () => void
  undo: () => void
  redo: () => void
  canUndo: boolean
  canRedo: boolean
  /** 是否有未保存修改（布局/素材相对最近一次保存/加载/新建） */
  dirty: boolean
  clearNotice: () => void
  buildProjectFile: () => Promise<ProjectFile>
  applyProjectFile: (pf: ProjectFile) => Promise<string[]>
} {
  const [layout, setLayout] = useState<ProjectLayout>(() => structuredClone(DEFAULT_LAYOUT))
  const [assets, setAssetState] = useState<ProjectAssets>(EMPTY_ASSETS)
  const [fileError, setFileError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const layoutRef = useRef(layout)
  const assetsRef = useRef(assets)
  const setAssets = useCallback((change: (prev: ProjectAssets) => ProjectAssets) => {
    const next = change(assetsRef.current)
    assetsRef.current = next
    setAssetState(next)
  }, [])
  const sessionRef = useRef(0)
  const openRequestRef = useRef(0)
  const savingRef = useRef<Promise<boolean> | null>(null)
  /** 最近一次保存/打开的路径（1.0.0 自动保存：saveProjectSilent 静默写、无对话框） */
  const lastSavePathRef = useRef('')
  /** 撤销/重做历史（布局快照 JSON 栈；用 ref + 版本号驱动按钮状态） */
  const pastRef = useRef<ReturnType<typeof historyEntry>[]>([])
  const futureRef = useRef<ReturnType<typeof historyEntry>[]>([])
  const [histLen, setHistLen] = useState({ past: 0, future: 0 })
  /** 最近一次保存/加载/新建时的快照（判断未保存修改） */
  const [savedSnapshot, setSavedState] = useState(() => snapshotOf(layout, EMPTY_ASSETS))
  const savedRef = useRef(savedSnapshot)
  const setSavedSnapshot = useCallback((snapshot: ReturnType<typeof snapshotOf>) => {
    savedRef.current = snapshot
    setSavedState(snapshot)
  }, [])
  const currentSnapshot = useMemo(() => snapshotOf(layout, assets), [layout, assets])
  const dirty = !sameSnapshot(currentSnapshot, savedSnapshot)
  useEffect(() => () => releaseAssets(assetsRef.current), [])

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
  const view: ProjectLayout = editSeg?.layout
    ? { ...editSeg.layout, timeline: layout.timeline }
    : layout

  const bumpHistory = useCallback(() => {
    setHistLen({ past: pastRef.current.length, future: futureRef.current.length })
  }, [])

  /** 同步应用布局并更新 ref（保证连续操作的快照准确） */
  const applyLayout = useCallback((next: ProjectLayout) => {
    layoutRef.current = next
    setLayout(next)
  }, [])

  /** 提交前把当前布局压入撤销栈 */
  const pushHistory = useCallback(() => {
    pastRef.current.push(historyEntry(layoutRef.current, assetsRef.current))
    if (pastRef.current.length > 100) pastRef.current.shift()
    futureRef.current = []
    bumpHistory()
  }, [bumpHistory])

  /**
   * 提交布局补丁：路由到当前编辑目标。
   * 全局基线 → 直接应用；段视图 → 写时复制（base = seg.layout ?? 全局，首次改动自动物化「一改即拆」）。
   */
  const commit = useCallback(
    (fn: (l: ProjectLayout) => ProjectLayout) => {
      pushHistory()
      const base = layoutRef.current
      const segId = editSegIdRef.current
      const seg = segId ? (base.timeline?.segments ?? []).find((s) => s.id === segId) : null
      const viewBase = seg?.layout ? { ...seg.layout, timeline: base.timeline } : base
      const next = fn(viewBase)
      // ── PR 式 auto-keyframe：可关键帧路径变更 → 写播放头处帧（自动开=首次即建帧；关=需已有轨道） ──
      const curT = kfCurTRef.current
      if (curT != null) {
        const changedPath = firstChangedKeyframePath(viewBase, next, collectKeyframePaths(viewBase))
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
      commit((l) => ({ ...l, visualizer: { ...l.visualizer, ...patch } }))
    },
    [commit]
  )

  const updateBackgroundFx = useCallback(
    (patch: Partial<BackgroundConfig['fx']>) => {
      commit((l) => ({
        ...l,
        background: { ...l.background, fx: { ...l.background.fx, ...patch } }
      }))
    },
    [commit]
  )

  const updateImageFx = useCallback(
    (patch: Partial<MainImageConfig['fx']>) => {
      commit((l) => ({
        ...l,
        mainImage: { ...l.mainImage, fx: { ...l.mainImage.fx, ...patch } }
      }))
    },
    [commit]
  )

  const updateTextEntry = useCallback(
    (kind: 'songTitle' | 'artist', patch: Partial<TextLayerConfig['entry']>) => {
      commit((l) => ({
        ...l,
        texts: {
          ...l.texts,
          [kind]: { ...l.texts[kind], entry: { ...l.texts[kind].entry, ...patch } }
        }
      }))
    },
    [commit]
  )

  const updateCanvasFx = useCallback(
    (patch: Partial<CanvasFxConfig>) => {
      commit((l) => ({ ...l, canvasFx: { ...l.canvasFx, ...patch } }))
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
      commit((l) => ({ ...l, beat: { ...l.beat, ...patch } }))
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

  const loadCoverUrl = useCallback(
    (url: string, file: File | null, name = file?.name ?? 'cover.png') => {
      setAssets((prev) => {
        if (prev.coverUrl?.startsWith('blob:')) URL.revokeObjectURL(prev.coverUrl)
        return { ...prev, coverUrl: url, coverFile: file, coverName: name, coverElement: null }
      })
      const img = new Image()
      img.onload = () => {
        if (assetsRef.current.coverUrl === url)
          setAssets((prev) => ({ ...prev, coverElement: capImage(img) }))
      }
      img.onerror = () => {
        if (assetsRef.current.coverUrl === url) setFileError(t('project.coverLoadFail'))
      }
      img.src = url
    },
    [setAssets]
  )

  const loadBgUrl = useCallback(
    (url: string | null, file: File | null, name = file?.name ?? 'background.png') => {
      setAssets((prev) => {
        if (prev.bgUrl?.startsWith('blob:')) URL.revokeObjectURL(prev.bgUrl)
        return { ...prev, bgUrl: url, bgFile: file, bgName: name, bgElement: null }
      })
      if (!url) return
      const img = new Image()
      img.onload = () => {
        if (assetsRef.current.bgUrl === url)
          setAssets((prev) => ({ ...prev, bgElement: capImage(img) }))
      }
      img.onerror = () => {
        if (assetsRef.current.bgUrl === url) setFileError(t('project.bgLoadFail'))
      }
      img.src = url
    },
    [setAssets]
  )

  const setCoverFile = useCallback(
    (file: File | null) => {
      if (!file) return
      const ext = (file.name.split('.').pop() ?? '').toLowerCase()
      if (!COVER_EXTENSIONS.includes(ext)) {
        setFileError(t('project.coverType', { ext }))
        return
      }
      setFileError(null)
      loadCoverUrl(URL.createObjectURL(file), file)
    },
    [loadCoverUrl]
  )

  const setCoverFromUrl = useCallback(
    (url: string) => {
      setFileError(null)
      loadCoverUrl(url, null)
    },
    [loadCoverUrl]
  )

  // ── 0.8.0 附加图像层：资产（id 平行存放）与层 CRUD（z 序=数组序）──

  const loadOverlayUrl = useCallback(
    (id: string, url: string | null, file: File | null, name = file?.name ?? 'overlay.png') => {
      setAssets((prev) => {
        const old = prev.overlayImages[id]
        if (old?.url.startsWith('blob:')) URL.revokeObjectURL(old.url)
        const overlayImages = { ...prev.overlayImages }
        if (url) overlayImages[id] = { url, file, name, element: null }
        else delete overlayImages[id]
        return { ...prev, overlayImages }
      })
      if (!url) return
      const img = new Image()
      img.onload = () => {
        const entry = assetsRef.current.overlayImages[id]
        if (entry?.url === url)
          setAssets((prev) => ({
            ...prev,
            overlayImages: { ...prev.overlayImages, [id]: { ...entry, element: capImage(img) } }
          }))
      }
      img.onerror = () => {
        if (assetsRef.current.overlayImages[id]?.url === url)
          setFileError(t('project.overlayLoadFail'))
      }
      img.src = url
    },
    [setAssets]
  )

  const setOverlayFile = useCallback(
    (id: string, file: File | null) => {
      const iid = String(id)
      if (!file) {
        pushHistory()
        loadOverlayUrl(id, null, null)
        return
      }
      const ext = (file.name.split('.').pop() ?? '').toLowerCase()
      if (!COVER_EXTENSIONS.includes(ext)) {
        setFileError(t('project.overlayType', { ext }))
        return
      }
      setFileError(null)
      pushHistory()
      loadOverlayUrl(iid, URL.createObjectURL(file), file)
    },
    [loadOverlayUrl, pushHistory]
  )

  const setOverlayFromUrl = useCallback(
    (id: string, url: string) => loadOverlayUrl(String(id), url, null),
    [loadOverlayUrl]
  )

  const overlayDefaults = useCallback((): OverlayLayerConfig => {
    return {
      id: crypto.randomUUID(),
      // 默认落位：右下角（水印位），用户可拖/摆位
      rect: { x: 0.7, y: 0.66, w: 0.2, h: 0.15 },
      opacity: 1,
      fx: {
        breathe: 0,
        breathePeriod: 4,
        rotateDeg: 0,
        glowPulse: 0,
        mask: 'none',
        border: 0,
        borderColor: '#ffffff'
      },
      entry: { type: 'none', durationSec: 1.2, delaySec: 0 },
      fillMode: 'contain'
    }
  }, [])

  /** 图层清单物化（0.9.0）：layers=null 时按默认序展开；已有清单则补入缺失项（如新附加层/新文本） */
  const materializeLayers = useCallback((cur: ProjectLayout): LayerItem[] => {
    const def = defaultLayerOrder(
      (cur.overlayLayers ?? []).map((o) => 'overlay:' + o.id),
      Object.keys(cur.texts.extraTexts ?? {}).map((id) => 'text:' + id)
    )
    if (!cur.layers) return def.map((id) => ({ id, hidden: false, locked: false }))
    const ids = new Set(cur.layers.map((x) => x.id))
    const missing = def.filter((id) => !ids.has(id))
    if (missing.length === 0) return cur.layers
    const out = [...cur.layers]
    const mi = out.findIndex((x) => x.id === 'main')
    out.splice(
      mi < 0 ? out.length : mi + 1,
      0,
      ...missing.map((id) => ({ id, hidden: false, locked: false }))
    )
    return out
  }, [])

  /**
   * P1 结构操作全局化（用户 #5）：图层的增/删/排序 = 全局结构（各段快照同步镜像），
   * 不再随段级编辑目标路由——删除不再"只删本段"导致跨段残留/资产泄漏。
   * 隐藏/锁定/参数值仍保持段级可差异化。
   */
  const mirrorSegments = (
    fn: (l: ProjectLayout) => ProjectLayout
  ): ProjectLayout['timeline'] | undefined => {
    const cur = layoutRef.current
    if (!cur.timeline?.segments?.length) return undefined
    const hasMat = cur.timeline.segments.some((s) => s.layout != null)
    if (!hasMat) return undefined
    return {
      ...cur.timeline,
      segments: cur.timeline.segments.map((s) =>
        s.layout ? { ...s, layout: sceneOf(fn({ ...s.layout, timeline: cur.timeline })) } : s
      )
    }
  }

  const addOverlayLayer = useCallback((): string => {
    const layer = overlayDefaults()
    pushHistory()
    const cur = layoutRef.current
    const addTo = (l: ProjectLayout): ProjectLayout => ({
      ...l,
      overlayLayers: [...l.overlayLayers, layer],
      layers: l.layers
        ? materializeLayers({ ...l, overlayLayers: [...l.overlayLayers, layer] })
        : null
    })
    const next = addTo(cur)
    const tl = mirrorSegments(addTo)
    applyLayout(tl ? { ...next, timeline: tl } : next)
    return layer.id
  }, [applyLayout, materializeLayers, overlayDefaults, pushHistory])

  const updateOverlayLayer = useCallback(
    (id: string, patch: Partial<OverlayLayerConfig>) => {
      commit((l) => ({
        ...l,
        overlayLayers: l.overlayLayers.map((o) => (o.id === id ? { ...o, ...patch, id: o.id } : o))
      }))
    },
    [commit]
  )

  const removeOverlayLayer = useCallback(
    (id: string) => {
      pushHistory()
      const cur = layoutRef.current
      const strip = (l: ProjectLayout): ProjectLayout => ({
        ...l,
        overlayLayers: l.overlayLayers.filter((o) => o.id !== id),
        layers: l.layers ? l.layers.filter((x) => x.id !== 'overlay:' + id) : null
      })
      const next = strip(cur)
      const tl = mirrorSegments(strip) ?? cur.timeline
      const keep = (tr: PropertyTrack): boolean => !tr.path.startsWith(overlayPathPrefix(id))
      applyLayout({
        ...next,
        timeline: {
          ...tl,
          keyframes: tl.keyframes?.filter(keep),
          segments: tl.segments.map((s) => ({ ...s, keyframes: (s.keyframes ?? []).filter(keep) }))
        }
      })
      loadOverlayUrl(id, null, null)
    },
    [applyLayout, pushHistory, loadOverlayUrl]
  )

  const moveOverlayLayer = useCallback(
    (id: string, dir: -1 | 1) => {
      const mover = (cur: ProjectLayout): ProjectLayout => {
        const arr = [...cur.overlayLayers]
        const i = arr.findIndex((o) => o.id === id)
        const j = i + dir
        if (i < 0 || j < 0 || j >= arr.length) return cur
        const tmp = arr[i]
        arr[i] = arr[j]
        arr[j] = tmp
        // 已物化图层清单：同步交换两个附加层条目（保持与 overlayLayers 数组序一致）
        let layers = cur.layers
        if (layers) {
          const la = layers.findIndex((x) => x.id === 'overlay:' + arr[i].id)
          const lb = layers.findIndex((x) => x.id === 'overlay:' + arr[j].id)
          if (la >= 0 && lb >= 0) {
            const out = [...layers]
            const tt = out[la]
            out[la] = out[lb]
            out[lb] = tt
            layers = out
          }
        }
        return { ...cur, overlayLayers: arr, layers }
      }
      pushHistory()
      const cur = layoutRef.current
      const next = mover(cur)
      const tl = mirrorSegments(mover)
      applyLayout(tl ? { ...next, timeline: tl } : next)
    },
    [applyLayout, pushHistory]
  )

  // ── 1.1.1 自定义文本框（texts.extraTexts: Record<id, TextLayerConfig>）──
  // 新文本框默认位：歌名下方（y≈0.36 右侧），样式与作者一致（易辨、可直接拖调）；
  // id 用短随机（crypto.randomUUID 太长——关键帧路径/图层 id 都不需要全局唯一碰撞防御）
  const addTextLayer = useCallback((): string => {
    pushHistory()
    const id = 'tx-' + Math.random().toString(36).slice(2, 8)
    const cfg: TextLayerConfig = {
      text: t('textPanel.defaultCustomText'),
      style: {
        fontFamily: CJK_FONT_STACK,
        fontSize: 0.05,
        color: '#ffffff',
        strokeColor: '#000000',
        strokeWidth: 0.002,
        glowColor: '#000000',
        glowBlur: 0.008,
        glowEnabled: true,
        bold: false,
        align: 'left'
      },
      rect: { x: 0.54, y: 0.36, w: 0.4, h: 0.07 },
      entry: { type: 'none', durationSec: 1.2, delaySec: 0 }
    }
    const addTo = (l: ProjectLayout): ProjectLayout => ({
      ...l,
      texts: { ...l.texts, extraTexts: { ...l.texts.extraTexts, [id]: cfg } },
      // 已物化图层清单：把新文本插入歌名前（文本区整体在附加层与可视化之间）
      layers: l.layers
        ? materializeLayers({
            ...l,
            texts: { ...l.texts, extraTexts: { ...l.texts.extraTexts, [id]: cfg } }
          })
        : null
    })
    const next = addTo(layoutRef.current)
    const tl = mirrorSegments(addTo)
    applyLayout(tl ? { ...next, timeline: tl } : next)
    return id
  }, [applyLayout, materializeLayers, pushHistory])

  const updateTextLayer = useCallback(
    (id: string, patch: Partial<TextLayerConfig>) => {
      commit((l) => {
        const cur = l.texts.extraTexts[id]
        if (!cur) return l
        return {
          ...l,
          texts: { ...l.texts, extraTexts: { ...l.texts.extraTexts, [id]: { ...cur, ...patch } } }
        }
      })
    },
    [commit]
  )

  const removeTextLayer = useCallback(
    (id: string) => {
      pushHistory()
      const strip = (l: ProjectLayout): ProjectLayout => {
        const next: Record<string, TextLayerConfig> = {}
        for (const [k, v] of Object.entries(l.texts.extraTexts)) {
          if (k !== id) next[k] = v
        }
        return {
          ...l,
          texts: { ...l.texts, extraTexts: next },
          layers: l.layers ? l.layers.filter((x) => x.id !== 'text:' + id) : null
        }
      }
      const cur = layoutRef.current
      const next = strip(cur)
      const tl = mirrorSegments(strip)
      applyLayout(tl ? { ...next, timeline: tl } : next)
    },
    [applyLayout, pushHistory]
  )

  /** 0.9.0：图层隐藏/锁定（首次编辑物化清单） */
  const updateLayerState = useCallback(
    (id: string, patch: Partial<Pick<LayerItem, 'hidden' | 'locked'>>) => {
      commit((cur) => {
        const next = materializeLayers(cur).map((item) => ({ ...item }))
        const hit = next.find((x) => x.id === id)
        if (hit) {
          Object.assign(hit, patch)
        } else {
          next.push({ id, hidden: patch.hidden ?? false, locked: patch.locked ?? false })
        }
        return { ...cur, layers: next }
      })
    },
    [commit, materializeLayers]
  )

  /** 0.9.0：图层 z 序上移/下移 */
  const moveLayerState = useCallback(
    (id: string, dir: -1 | 1) => {
      commit((cur) => {
        const arr = [...materializeLayers(cur)]
        const i = arr.findIndex((x) => x.id === id)
        const j = i + dir
        if (i < 0 || j < 0 || j >= arr.length) return cur
        const tmp = arr[i]
        arr[i] = arr[j]
        arr[j] = tmp
        return { ...cur, layers: arr }
      })
    },
    [commit, materializeLayers]
  )

  /** 0.9.0：编辑器选项（吸附开关等） */
  const updateEditor = useCallback(
    (patch: Partial<EditorConfig>) => {
      pushHistory()
      applyLayout({ ...layoutRef.current, editor: { ...layoutRef.current.editor, ...patch } })
    },
    [applyLayout, pushHistory]
  )

  // ── 1.0.0 时间轴：继承式全局基线（写时复制——改某段即物化）──

  /** 段视图：该段布局（null=继承）或全局基线（面板读取用） */
  const getSegmentLayoutView = useCallback((segId: string): ProjectLayout => {
    const seg = (layoutRef.current.timeline?.segments ?? []).find((s) => s.id === segId)
    return seg?.layout ? { ...seg.layout, timeline: layoutRef.current.timeline } : layoutRef.current
  }, [])

  /** 段更新：写时复制——改为段视图 + patch，然后物化存回 seg.layout（其余段不受影响） */
  const updateSegmentLayout = useCallback(
    (segId: string, patch: Partial<ProjectLayout>) => {
      pushHistory()
      const cur = layoutRef.current
      const segments = (cur.timeline?.segments ?? []).map((s) =>
        s.id === segId ? { ...s, layout: sceneOf({ ...(s.layout ?? cur), ...patch }) } : s
      )
      applyLayout({ ...cur, timeline: { ...cur.timeline, segments } })
    },
    [applyLayout, pushHistory]
  )

  const addSegment = useCallback(
    (startSec: number, endSec: number): string => {
      pushHistory()
      const cur = layoutRef.current
      const id = crypto.randomUUID()
      const segments = [
        ...(cur.timeline?.segments ?? []),
        { id, startSec, endSec, layout: null, keyframes: [] as PropertyTrack[] }
      ].sort((a, b) => a.startSec - b.startSec)
      applyLayout({ ...cur, timeline: { ...cur.timeline, segments } })
      return id
    },
    [applyLayout, pushHistory]
  )

  const removeSegment = useCallback(
    (segId: string) => {
      pushHistory()
      const cur = layoutRef.current
      applyLayout({
        ...cur,
        timeline: {
          ...cur.timeline,
          segments: (cur.timeline?.segments ?? []).filter((s) => s.id !== segId)
        }
      })
    },
    [applyLayout, pushHistory]
  )

  /**
   * 分割：atSec（绝对）把所在段切成两段（布局继承/克隆；关键帧按相对时间拆轨平移）。
   * 1.0.0 UX 修复：**无任何片段时** = 整首是全局基线——此时分割 = 把整首切成两段
   * （[0,at) / [at,dur)，均 layout:null 继承全局，视觉不变但可分别编辑（主歌/副歌场景）。
   */
  const splitSegment = useCallback(
    (atSec: number, durationSec?: number) => {
      const cur = layoutRef.current
      // 纯函数（含无片段=整首切两段；连续多次分割无重叠——单测覆盖）
      const res = splitTimelineAt({ segments: cur.timeline?.segments ?? [] }, atSec, durationSec)
      if (!res.changed) return
      const segments = res.segments
      pushHistory()
      applyLayout({
        ...cur,
        timeline: { ...(cur.timeline ?? { segments: [] }), segments }
      })
    },
    [applyLayout, pushHistory]
  )

  /** 边界调整（move/resize）：钳制到相邻段（用户反馈"段间重叠"——不再允许侵入；保留 0.05s 最小缝） */
  const updateSegmentBounds = useCallback(
    (segId: string, startSec: number, endSec: number) => {
      pushHistory()
      const cur = layoutRef.current
      const curSegs = cur.timeline?.segments ?? []
      const [a, b] = clampSegmentBoundsToNeighbors(curSegs, segId, startSec, endSec)
      const segments = curSegs
        .map((s) => (s.id === segId ? { ...s, startSec: a, endSec: b } : s))
        .sort((x, y) => x.startSec - y.startSec)
      applyLayout({ ...cur, timeline: { ...cur.timeline, segments } })
    },
    [applyLayout, pushHistory]
  )

  /** 段属性过渡（v4，过渡属于段落本身——改长度/增删相邻段都不失效）：
   * boundary='in' 段首淡入（全局→段）| 'out' 段尾淡出（段→全局）；patch = 时长/曲线；
   * 时长 0–3s，<0.05 视为未配置 → 删除（快路径/序列化干净）；easing 默认 linear */
  const updateSegmentTransition = useCallback(
    (segId: string, boundary: 'in' | 'out', patch: Partial<CutTransitionSpec>) => {
      pushHistory()
      const cur = layoutRef.current
      const segments = (cur.timeline?.segments ?? []).map((s) => {
        if (s.id !== segId) return s
        const prev = boundary === 'in' ? s.transitionIn : s.transitionOut
        const spec: CutTransitionSpec = {
          durationSec: Number.isFinite(patch.durationSec)
            ? Math.min(3, Math.max(0, patch.durationSec as number))
            : (prev?.durationSec ?? 0),
          easing: patch.easing ?? prev?.easing ?? 'linear'
        }
        if (spec.durationSec >= 0.05) {
          return boundary === 'in' ? { ...s, transitionIn: spec } : { ...s, transitionOut: spec }
        }
        return boundary === 'in'
          ? { ...s, transitionIn: undefined }
          : { ...s, transitionOut: undefined }
      })
      applyLayout({ ...cur, timeline: { ...(cur.timeline ?? { segments: [] }), segments } })
    },
    [applyLayout, pushHistory]
  )

  /** 音频长度变化边界修正（T9）：超界片段删除、endSec 钳制；无改动不入历史 */
  const clampTimelineToDuration = useCallback(
    (durationSec: number) => {
      const cur = layoutRef.current
      const r = clampSegmentsToDuration({ segments: cur.timeline?.segments ?? [] }, durationSec)
      if (!r.changed) return
      pushHistory()
      applyLayout({ ...cur, timeline: { ...cur.timeline, segments: r.segments } })
    },
    [applyLayout, pushHistory]
  )

  /** 全局基线关键帧整体替换（1.1.0 用户 #3：不分割时间轴也能打帧；t 为绝对秒） */
  const updateDocKeyframes = useCallback(
    (tracks: PropertyTrack[]) => {
      pushHistory()
      const cur = layoutRef.current
      applyLayout({
        ...cur,
        timeline: { ...cur.timeline, keyframes: bindOverlayTracks(tracks, cur) }
      })
    },
    [applyLayout, pushHistory]
  )

  /** 裸创建关键帧（空帧槽：无属性、可点开后逐属性添加；segId=null → 全局基线） */
  const addEmptyFrame = useCallback(
    (segId: string | null, atSec: number) => {
      pushHistory()
      const cur = layoutRef.current
      if (segId) {
        const segments = (cur.timeline?.segments ?? []).map((s) =>
          s.id === segId
            ? {
                ...s,
                frameSlots: [...(s.frameSlots ?? []), atSec - s.startSec].sort((a, b) => a - b)
              }
            : s
        )
        applyLayout({ ...cur, timeline: { ...(cur.timeline ?? { segments: [] }), segments } })
      } else {
        const doc = cur.timeline ?? { segments: [] }
        applyLayout({
          ...cur,
          timeline: { ...doc, frameSlots: [...(doc.frameSlots ?? []), atSec].sort((a, b) => a - b) }
        })
      }
    },
    [applyLayout, pushHistory]
  )

  /** 空帧槽整体替换（segId=null → 全局；段内 t 相对段起点） */
  const updateFrameSlots = useCallback(
    (segId: string | null, slots: number[]) => {
      pushHistory()
      const cur = layoutRef.current
      if (segId) {
        const segments = (cur.timeline?.segments ?? []).map((s) =>
          s.id === segId ? { ...s, frameSlots: slots } : s
        )
        applyLayout({ ...cur, timeline: { ...(cur.timeline ?? { segments: [] }), segments } })
      } else {
        const doc = cur.timeline ?? { segments: [] }
        applyLayout({ ...cur, timeline: { ...doc, frameSlots: slots } })
      }
    },
    [applyLayout, pushHistory]
  )

  /** 段关键帧整体替换（1.0.0 T5：关键帧编辑器提交；t 相对片段起点） */
  const updateSegmentTracks = useCallback(
    (segId: string, tracks: PropertyTrack[]) => {
      pushHistory()
      const cur = layoutRef.current
      const segments = (cur.timeline?.segments ?? []).map((s) =>
        s.id === segId ? { ...s, keyframes: bindOverlayTracks(tracks, s.layout ?? cur) } : s
      )
      applyLayout({ ...cur, timeline: { ...cur.timeline, segments } })
    },
    [applyLayout, pushHistory]
  )

  /** 将该段布局（视图）复制给全部其他段（批量覆盖；关键帧不动） */
  const applySegmentToAll = useCallback(
    (segId: string) => {
      pushHistory()
      const cur = layoutRef.current
      const src = (cur.timeline?.segments ?? []).find((s) => s.id === segId)
      if (!src) return
      const snapshot = sceneOf(src.layout ?? cur)
      applyLayout({
        ...cur,
        timeline: {
          ...cur.timeline,
          segments: (cur.timeline?.segments ?? []).map((s) =>
            s.id === segId ? s : { ...s, layout: structuredClone(snapshot) }
          )
        }
      })
    },
    [applyLayout, pushHistory]
  )

  const setAudioFile = useCallback(
    (file: File | null) => {
      if (!file) return
      const ext = (file.name.split('.').pop() ?? '').toLowerCase()
      if (!AUDIO_EXTENSIONS.includes(ext)) {
        setFileError(t('project.audioType', { ext }))
        return
      }
      setFileError(null)
      setAssets((prev) => {
        if (prev.audioUrl) URL.revokeObjectURL(prev.audioUrl)
        return {
          ...prev,
          audioUrl: URL.createObjectURL(file),
          audioFile: file,
          audioSource: { name: file.name, path: window.api.getFilePath(file) }
        }
      })
    },
    [setAssets]
  )

  /** 自定义字体（0.8.0）：ttf/otf；路径引用（注册由 useCustomFont 完成） */
  const setFontFile = useCallback(
    (file: File | null) => {
      setFileError(null)
      setAssets((prev) => ({
        ...prev,
        fontFile: file,
        fontSource: file ? { name: file.name, path: window.api.getFilePath(file) } : null
      }))
    },
    [setAssets]
  )

  const buildProjectFile = useCallback(
    () => serializeProject(layoutRef.current, assetsRef.current),
    []
  )

  const replaceProject = useCallback(
    (next: ProjectLayout, initial: ProjectAssets, path: string) => {
      sessionRef.current++
      lastSavePathRef.current = path
      pastRef.current = []
      futureRef.current = []
      bumpHistory()
      setEditSegment(null)
      kfCurTRef.current = null
      releaseAssets(assetsRef.current)
      setAssets(() => initial)
      applyLayout(next)
      setFileError(null)
      setNotice(null)
    },
    [applyLayout, bumpHistory, setAssets, setEditSegment]
  )

  // 等待外部素材读完再整体切换。取消、损坏的文件和过期请求不能改变当前工程及写入路径。
  const restoreProject = useCallback(
    async (pf: ProjectFile, path: string, request: number) => {
      const next = restoreLayout(pf.layout)
      const warnings: string[] = []
      const audioFile = await readSource(pf.audio, 'audio', warnings)
      const fontFile = await readSource(pf.font, 'font', warnings)
      if (request !== openRequestRef.current) return warnings
      replaceProject(
        next,
        {
          ...EMPTY_ASSETS,
          audioFile,
          fontFile,
          audioUrl: audioFile ? URL.createObjectURL(audioFile) : null,
          audioSource: pf.audio ?? null,
          fontSource: pf.font ?? null
        },
        path
      )
      if (pf.cover?.dataUrl) loadCoverUrl(pf.cover.dataUrl, null, pf.cover.name)
      if (pf.backgroundImage?.dataUrl)
        loadBgUrl(pf.backgroundImage.dataUrl, null, pf.backgroundImage.name)
      for (const ov of pf.overlays ?? []) {
        if (ov?.dataUrl && next.overlayLayers.some((o) => o.id === ov.layerId))
          loadOverlayUrl(ov.layerId, ov.dataUrl, null, ov.name)
      }
      setSavedSnapshot(snapshotOf(next, assetsRef.current))
      return warnings
    },
    [loadBgUrl, loadCoverUrl, loadOverlayUrl, replaceProject, setSavedSnapshot]
  )

  const applyProjectFile = useCallback(
    (pf: ProjectFile) => restoreProject(pf, '', ++openRequestRef.current),
    [restoreProject]
  )

  // 自动保存和手动保存共用一个写入队列；保存点必须对应真正写入的快照。
  const save = useCallback(
    async (silent: boolean): Promise<boolean> => {
      const session = sessionRef.current
      while (savingRef.current) {
        if (silent) return false
        await savingRef.current
        if (session !== sessionRef.current) return false
      }
      const path = lastSavePathRef.current
      if (silent && !path) return false
      const write = async (): Promise<boolean> => {
        try {
          const doc = layoutRef.current
          const sources = assetsRef.current
          const snapshot = snapshotOf(doc, sources)
          if (silent && sameSnapshot(snapshot, savedRef.current)) return true
          const json = JSON.stringify(await serializeProject(doc, sources), null, 2)
          if (session !== sessionRef.current) return false
          const res = silent
            ? await window.api.project.saveTo(json, path)
            : await window.api.project.save(
                json,
                doc.texts.songTitle.text || t('project.defaultName')
              )
          if (session !== sessionRef.current || res.canceled) return false
          if (!res.ok) {
            if (!silent) setNotice(t('project.saveFailed'))
            return false
          }
          lastSavePathRef.current = res.path ?? path
          setSavedSnapshot(snapshot)
          if (!silent) setNotice(t('project.saved', { path: res.path ?? '' }))
          return true
        } catch (e) {
          if (!silent && session === sessionRef.current)
            setFileError(t('project.saveError', { err: String(e) }))
          return false
        }
      }
      savingRef.current = write()
      try {
        return await savingRef.current
      } finally {
        savingRef.current = null
      }
    },
    [setSavedSnapshot]
  )
  const saveProject = useCallback(() => save(false), [save])
  const saveProjectSilent = useCallback(() => save(true), [save])

  const loadProject = useCallback(async () => {
    const request = ++openRequestRef.current
    try {
      const res = await window.api.project.load()
      if (request !== openRequestRef.current || res.canceled) return
      if (!res.ok || !res.json) {
        setFileError(t('project.openFailed', { err: res.error ?? '未知错误' }))
        return
      }
      const pf = JSON.parse(res.json) as ProjectFile
      if (!pf || pf.version !== 1 || !pf.layout) {
        setFileError(t('project.badFormat'))
        return
      }
      const warnings = await restoreProject(pf, res.path ?? '', request)
      if (request === openRequestRef.current)
        setNotice(warnings.length ? warnings.join('；') : t('project.opened'))
    } catch (e) {
      if (request === openRequestRef.current)
        setFileError(t('project.openFailed', { err: String(e) }))
    }
  }, [restoreProject])

  const stepHistory = useCallback(
    (back: boolean) => {
      const from = back ? pastRef.current : futureRef.current
      const to = back ? futureRef.current : pastRef.current
      const target = from.pop()
      if (!target) return
      const a = assetsRef.current
      to.push(historyEntry(layoutRef.current, a))
      const next = JSON.parse(target.json) as ProjectLayout
      applyLayout(next)
      if (
        editSegIdRef.current &&
        !next.timeline.segments.some((s) => s.id === editSegIdRef.current)
      )
        setEditSegment(null)
      const bg = target.bg
      if ((bg?.file ?? bg?.url ?? null) !== (a.bgFile ?? a.bgUrl)) {
        loadBgUrl(
          bg?.file ? URL.createObjectURL(bg.file) : (bg?.url ?? null),
          bg?.file ?? null,
          bg?.name
        )
      }
      for (const id of new Set([
        ...Object.keys(a.overlayImages),
        ...Object.keys(target.overlays)
      ])) {
        const old = a.overlayImages[id]
        const source = target.overlays[id]
        if ((old?.file ?? old?.url) === (source?.file ?? source?.url)) continue
        loadOverlayUrl(
          id,
          source?.file ? URL.createObjectURL(source.file) : (source?.url ?? null),
          source?.file ?? null,
          source?.name
        )
      }
      bumpHistory()
    },
    [applyLayout, bumpHistory, setEditSegment, loadOverlayUrl, loadBgUrl]
  )
  const undo = useCallback(() => stepHistory(true), [stepHistory])
  const redo = useCallback(() => stepHistory(false), [stepHistory])
  const canUndo = histLen.past > 0
  const canRedo = histLen.future > 0

  const resetProject = useCallback(() => {
    openRequestRef.current++
    const next = structuredClone(DEFAULT_LAYOUT)
    replaceProject(next, EMPTY_ASSETS, '')
    setSavedSnapshot(snapshotOf(next, EMPTY_ASSETS))
  }, [replaceProject, setSavedSnapshot])

  const setBgFile = useCallback(
    (file: File | null) => {
      if (!file) return
      const ext = (file.name.split('.').pop() ?? '').toLowerCase()
      if (!COVER_EXTENSIONS.includes(ext)) {
        setFileError(t('project.bgType', { ext }))
        return
      }
      setFileError(null)
      commit((l) => ({ ...l, background: { ...l.background, imageSource: 'custom' } }))
      loadBgUrl(URL.createObjectURL(file), file)
    },
    [commit, loadBgUrl]
  )
  const clearBgImage = useCallback(() => {
    commit((l) => ({ ...l, background: { ...l.background, imageSource: 'cover' } }))
    loadBgUrl(null, null)
  }, [commit, loadBgUrl])

  return {
    layout,
    /** 当前编辑视图（1.0.0 T4：段视图或全局基线） */
    view,
    /** 当前编辑目标（null=全局） */
    editSegId,
    /** 1-based 片段序号（0=全局） */
    editSegIndex,
    setEditSegment,
    setKfCurT,
    setKfAuto,
    assets,
    fileError,
    notice,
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
    updateIntroOutro,
    updateBeatFx,
    updateAudioEngine,
    updateExport,
    setCoverFile,
    setCoverFromUrl,
    setAudioFile,
    setBgFile,
    clearBgImage,
    setOverlayFile,
    setOverlayFromUrl,
    setFontFile,
    addOverlayLayer,
    updateOverlayLayer,
    removeOverlayLayer,
    moveOverlayLayer,
    addTextLayer,
    updateTextLayer,
    removeTextLayer,
    updateLayerState,
    moveLayerState,
    updateEditor,
    getSegmentLayoutView,
    updateSegmentLayout,
    addSegment,
    removeSegment,
    splitSegment,
    updateSegmentBounds,
    updateSegmentTransition,
    updateSegmentTracks,
    updateDocKeyframes,
    addEmptyFrame,
    updateFrameSlots,
    clampTimelineToDuration,
    applySegmentToAll,
    saveProject,
    saveProjectSilent,
    loadProject,
    resetProject,
    undo,
    redo,
    canUndo,
    canRedo,
    dirty,
    clearNotice: () => setNotice(null),
    buildProjectFile,
    applyProjectFile
  }
}

export type ProjectController = ReturnType<typeof useProject>
