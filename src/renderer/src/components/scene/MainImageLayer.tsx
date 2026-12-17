import type { NormRect, ProjectLayout, CanvasSize } from '@shared/layout'
import { beatPeriod } from '@shared/fx'
import type { CanvasImageElement } from '../../hooks/useProject'
import type { SelectableId, SnapCtx } from './types'
import { SharedImageLayer } from './SharedImageFxLayer'

interface MainImageLayerProps {
  layout: ProjectLayout
  coverElement: CanvasImageElement | null
  canvas: CanvasSize
  selectedId: SelectableId
  onSelect: (id: SelectableId) => void
  onMainRectChange: (rect: NormRect) => void
  /** 变 BPM 蓄积拍数（可选） */
  beatsAt?: ((t: number) => number) | null
}

/** 主图层：继承共享图片层（拖动/缩放/选中 + 完整 fx 与占位），形态与 0.5.0/0.7.0 完全一致（薄壳）。 */
export function MainImageLayer({
  layout,
  coverElement,
  canvas,
  selectedId,
  locked,
  snapCtxRef,
  onSelect,
  onMainRectChange,
  layerFxSlotRef,
  beatsAt
}: MainImageLayerProps & {
  /** 每帧动效更新槽（SceneLayers 分发 frame(t, audioT)） */
  layerFxSlotRef?: { current: ((t: number, audioT: number) => void) | null }
  /** 0.9.0 画布锁定 */
  locked?: boolean
  /** 0.9.0 吸附上下文 */
  snapCtxRef?: { current: SnapCtx }
}): React.JSX.Element {
  return (
    <SharedImageLayer
      chamfer={layout.theme?.id === 'neon' && layout.theme.decoration > 0}
      floatSpeed={layout.theme?.id === 'ocean' && layout.theme.useArtwork ? layout.theme.speed : 0}
      imageElement={coverElement}
      rect={layout.mainImage.rect}
      fillMode={layout.mainImage.fillMode}
      fx={layout.mainImage.fx}
      opacity={1}
      beatPulse={layout.beat.pulse}
      beatPeriodSec={beatPeriod(layout.visualizer.bpm, layout.visualizer.beatIntervalSec)}
      beatsAt={beatsAt}
      beatLeadSec={layout.visualizer.beatLeadSec ?? 0}
      selected={selectedId === 'mainImage'}
      locked={locked}
      snapCtxRef={snapCtxRef}
      onSelect={() => onSelect('mainImage')}
      onRectChange={onMainRectChange}
      canvas={canvas}
      layerFxSlotRef={layerFxSlotRef}
      placeholderLabelKey="canvas.dropCoverPlaceholder"
    />
  )
}
