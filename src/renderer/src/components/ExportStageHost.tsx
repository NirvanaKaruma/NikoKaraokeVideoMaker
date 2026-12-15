import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Stage } from 'react-konva'
import type Konva from 'konva'
import { beatTimeAt } from '@shared/timeline'
import type { ProjectLayout } from '@shared/layout'
import type { SpectrumAnalyzer } from '@shared/spectrum'
import { SceneLayers } from './SceneLayers'
import type { CanvasImageElement } from '../hooks/useProject'
import { drawStageLayers, type ExportPass } from '../export/drawStageLayers'

export interface ExportStageHandle {
  setBars: (bars: number[]) => void
  setFrame: (t: number, dynamic: boolean) => void
  draw: (ctx: CanvasRenderingContext2D, pass: ExportPass) => void
  /** 布局切换必须先于同一帧的频谱和动效。 */
  setLayout: (layout: ProjectLayout) => void
}

interface ExportStageHostProps {
  layout: ProjectLayout
  coverElement: CanvasImageElement | null
  bgElement: CanvasImageElement | null
  /** 共享频谱分析器（动效层按 t 计算分带能量） */
  analyzer?: SpectrumAnalyzer | null
  /** 音频总时长秒（片尾时间轴用） */
  mediaDurationSec?: number
  /** 前导留白秒（0.7.0）：setFrame 内部把音频驱动量换算到音频轴（audioT = max(0, t − lead)） */
  audioLeadSec?: number
  /** 附加层图像元素（0.8.0）：layerId → 解码后元素 */
  overlayElements?: Record<string, CanvasImageElement | null>
  width: number
  height: number
  onReady: (handle: ExportStageHandle) => void
}

const noop = (): void => undefined

/** 只挂载一次完整场景。静态路径缓存底图，动态路径保留用户图层顺序。 */
export const ExportStageHost = memo(function ExportStageHost({
  layout,
  coverElement,
  bgElement,
  analyzer,
  mediaDurationSec,
  audioLeadSec,
  overlayElements,
  width,
  height,
  onReady
}: ExportStageHostProps): React.JSX.Element {
  const leadSec = Math.max(0, audioLeadSec ?? 0)
  const [dl, setDl] = useState(layout)
  const beatsAt = useMemo(() => (u: number) => beatTimeAt(layout, u), [layout])
  const stageRef = useRef<Konva.Stage>(null)
  const barsHandleRef = useRef<((bars: number[]) => void) | null>(null)
  const frameTHandleRef = useRef<((t: number) => void) | null>(null)
  const fxHandleRef = useRef<((t: number, audioT?: number) => void) | null>(null)
  const bars = useMemo(() => Array(dl.visualizer.barCount).fill(0), [dl.visualizer.barCount])
  const canvasSize = useMemo(() => ({ width, height }), [width, height])

  useEffect(() => {
    // 等场景挂载并完成背景缓存，再交付同一组图层供同步绘制。
    const timer = setTimeout(() => {
      const stage = stageRef.current
      if (!stage) return
      onReady({
        setBars: (next) => barsHandleRef.current?.(next),
        setFrame: (tt, dynamic) => {
          const at = Math.max(0, tt - leadSec)
          if (dynamic) fxHandleRef.current?.(tt, at)
          frameTHandleRef.current?.(at)
        },
        draw: (ctx, pass) => drawStageLayers(ctx, stage.getLayers(), pass),
        setLayout: (next) => flushSync(() => setDl(next))
      })
    }, 500)
    return () => clearTimeout(timer)
  }, [layout, coverElement, width, height, onReady, leadSec])

  return (
    <div
      style={{
        position: 'fixed',
        left: -20000,
        top: 0,
        pointerEvents: 'none',
        visibility: 'hidden'
      }}
      aria-hidden
    >
      <Stage ref={stageRef} width={width} height={height} listening={false}>
        <SceneLayers
          layout={dl}
          beatsAt={beatsAt}
          coverElement={coverElement}
          bgElement={bgElement}
          selectedId={null}
          onSelect={noop}
          onMainRectChange={noop}
          onTextRectChange={noop}
          onVisualizerRectChange={noop}
          bars={bars}
          analyzer={analyzer}
          canvasSize={canvasSize}
          barsHandleRef={barsHandleRef}
          frameTRef={frameTHandleRef}
          layerFxRef={fxHandleRef}
          audioLeadSec={leadSec}
          mediaDurationSec={mediaDurationSec}
          overlayElements={overlayElements}
          onOverlayRectChange={noop}
        />
      </Stage>
    </div>
  )
})
