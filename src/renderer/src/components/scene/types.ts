import type { NormRect, ProjectLayout, CanvasSize } from '@shared/layout'
import type { SpectrumAnalyzer } from '@shared/spectrum'
import type { SnapLine, SnapRect } from '@shared/snap'
import type { CanvasImageElement } from '../../hooks/useProject'

/** 可选中元素：主图 / 歌名 / 作者 / 可视化 / 附加层（overlay:<id>）/ 自定义文本（text:<id>） */
export type SelectableId =
  | 'mainImage'
  | 'songTitle'
  | 'artist'
  | 'visualizer'
  | `overlay:${string}`
  | `text:${string}`
  | null

export type SceneLayerName =
  | 'background'
  | 'main'
  | 'overlay'
  | 'songTitle'
  | 'artist'
  | 'text'
  | 'visualizer'
  | 'fx'
  | 'snap-guides'

/** 吸附上下文（0.9.0）：拖动中读取目标集与开关，写回引导线 */
export interface SnapCtx {
  enabled: boolean
  targets: SnapRect[]
  setGuides: (lines: SnapLine[]) => void
}

export interface SceneLayersProps {
  layout: ProjectLayout
  coverElement: CanvasImageElement | null
  /** 独立背景图（用户额外上传）；null 时按 imageSource 回退封面图 */
  bgElement: CanvasImageElement | null
  selectedId: SelectableId
  onSelect: (id: SelectableId) => void
  onMainRectChange: (rect: NormRect) => void
  onTextRectChange: (kind: 'songTitle' | 'artist', rect: NormRect) => void
  /** 1.1.1 自定义文本框：拖动/缩放矩形变更（id → rect） */
  onExtraTextRectChange?: (id: string, rect: NormRect) => void
  onVisualizerRectChange: (rect: NormRect) => void
  /** 可视化柱高数组（0–1），长度 = layout.visualizer.barCount */
  bars: number[]
  /** 渲染画布尺寸：预览 = 1920×1080 逻辑，导出 = 目标分辨率（核心约束 B） */
  canvasSize?: CanvasSize
  /** 只渲染指定图层（导出拆分静态/动态用）；缺省 = 全部 */
  layers?: SceneLayerName[]
  /** 导出专用：命令式更新频谱柱（绕过 React 每帧渲染，绘制代码仍是本组件） */
  barsHandleRef?: { current: ((bars: number[]) => void) | null }
  /** 动效帧时间（秒）：命令式更新随时间变化的元素（flow 相位等） */
  frameTRef?: { current: ((t: number) => void) | null }
  /** 共享频谱分析器（动效层按时间 t 计算分带能量；预览/导出同一数据源） */
  analyzer?: SpectrumAnalyzer | null
  /** 非可视化动效帧分发（背景/主图/文本/片头片尾每帧更新；预览 rAF 与导出逐帧同源）。
   * 第二参 audioT = 音频时间轴（0.7.0 导出 lead>0 时 ≠ t；预览缺省 = t）。 */
  layerFxRef?: { current: ((t: number, audioT?: number) => void) | null }
  /** 前导留白秒（0.7.0）：片头黑场/标题卡时间轴用（预览/导出同传——所见即所得） */
  audioLeadSec?: number
  /** 音频总时长秒（片尾时间轴用） */
  mediaDurationSec?: number
  /** 附加层图像元素（0.8.0）：layerId → 解码后元素（layout.overlayLayers 平行） */
  overlayElements?: Record<string, CanvasImageElement | null>
  /** 附加层矩形变化（0.8.0，拖动/缩放提交） */
  onOverlayRectChange?: (id: string, rect: NormRect) => void
  /** 变 BPM 蓄积拍数（节拍相位跨段变速连续；缺省按本布局推导） */
  beatsAt?: ((t: number) => number) | null
}
