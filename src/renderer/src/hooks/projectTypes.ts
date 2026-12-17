import type { RefObject } from 'react'
import type {
  AudioEngineConfig,
  LyricZone,
  BackgroundConfig,
  BeatFxConfig,
  CanvasFxConfig,
  EditorConfig,
  ExportConfig,
  IntroOutroConfig,
  LayerItem,
  MainImageConfig,
  NormRect,
  OverlayLayerConfig,
  ProjectLayout,
  TextLayerConfig,
  VisualizerConfig
} from '@shared/layout'
import type { CutTransitionSpec, PropertyTrack } from '@shared/timeline'
import type { ProjectFile } from '@shared/project'
import type { ProjectAssets } from './projectAssets'

/**
 * 项目状态：归一化布局（唯一数据源）+ 输入资产。
 * 预览与导出都从这份状态读取，保证所见即所得（核心约束 A）。
 */
export interface ProjectController {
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
  applyThemeToAll: (template: import('@shared/themes').ThemeTemplate) => void
  applyTheme: (template: import('@shared/themes').ThemeTemplate | null) => void
  updateTheme: (patch: Partial<import('@shared/themes').ThemeSettings>) => void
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
  updateLyricZone: (patch: Partial<LyricZone>) => void
  updateCanvasFx: (patch: Partial<CanvasFxConfig>, strengthId?: string | null) => void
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
  updateTextLayer: (
    id: string,
    patch: Partial<TextLayerConfig>,
    entryKey?: keyof TextLayerConfig['entry']
  ) => void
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
  previewSession: number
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
}
export interface LayoutActions {
  layoutRef: RefObject<ProjectLayout>
  applyLayout: (next: ProjectLayout) => void
  pushHistory: () => void
  commit: (fn: (l: ProjectLayout) => ProjectLayout, targetPath?: string | null) => void
}
