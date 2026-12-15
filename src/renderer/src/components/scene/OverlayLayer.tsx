import { useEffect, useRef } from 'react'
import type { NormRect, CanvasSize, OverlayLayerConfig } from '@shared/layout'
import type { CanvasImageElement } from '../../hooks/useProject'
import type { SelectableId, SnapCtx } from './types'
import { SharedImageLayer } from './SharedImageFxLayer'

/** 附加图像层（0.8.0）：多层自由增删（z 序=数组序）；共享图片层实现（拖动/缩放/完整 fx/入场/透明度）。 */
export function OverlayLayer({
  cfg,
  imageElement,
  canvas,
  selected,
  locked,
  snapCtxRef,
  onSelect,
  onRectChange,
  slotRegistryRef,
  beatPulse,
  beatPeriodSec,
  beatsAt,
  beatLeadSec
}: {
  cfg: OverlayLayerConfig
  imageElement: CanvasImageElement | null
  canvas: CanvasSize
  selected: boolean
  /** 0.9.0 画布锁定 */
  locked?: boolean
  /** 0.9.0 吸附上下文 */
  snapCtxRef?: { current: SnapCtx }
  onSelect: (id: SelectableId) => void
  onRectChange: (rect: NormRect) => void
  /** 动效槽注册表（SceneLayers 持有）；本层自持 ref，经 effect 注册/注销 */
  slotRegistryRef: {
    current: Map<string, { current: ((t: number, audioT: number) => void) | null }>
  }
  beatPulse: number
  beatPeriodSec: number | null
  /** 变 BPM 蓄积拍数（可选：跨段变速节拍相位连续） */
  beatsAt?: ((t: number) => number) | null
  /** 1.2.0 节拍起点偏移秒（拍包络用 tb） */
  beatLeadSec: number
}): React.JSX.Element {
  const localSlotRef = useRef<((t: number, audioT: number) => void) | null>(null)
  useEffect(() => {
    const registry = slotRegistryRef.current // 快照：effect 执行期注册表（ref 对象本身恒不变）
    registry.set(cfg.id, localSlotRef)
    return () => {
      registry.delete(cfg.id)
    }
  }, [slotRegistryRef, cfg.id])
  return (
    <SharedImageLayer
      imageElement={imageElement}
      rect={cfg.rect}
      fillMode={cfg.fillMode}
      fx={cfg.fx}
      opacity={cfg.opacity}
      beatPulse={beatPulse}
      beatPeriodSec={beatPeriodSec}
      beatsAt={beatsAt}
      beatLeadSec={beatLeadSec}
      entry={cfg.entry}
      selected={selected}
      locked={locked}
      snapCtxRef={snapCtxRef}
      onSelect={() => onSelect(`overlay:${cfg.id}`)}
      onRectChange={onRectChange}
      canvas={canvas}
      layerFxSlotRef={localSlotRef}
      placeholderLabelKey="canvas.overlayPlaceholder"
    />
  )
}
