import { useEffect, useRef, useState } from 'react'
import { Layer, Rect, Stage } from 'react-konva'
import type Konva from 'konva'
import { LOGICAL_HEIGHT, LOGICAL_WIDTH, NormRect, ProjectLayout } from '@shared/layout'
import type { SpectrumAnalyzer } from '@shared/spectrum'
import { drawFrameOverlay, hasFrameOverlay, finishAfterEffects } from '@shared/frameAudio'
import { SceneLayers, SelectableId } from './SceneLayers'
import type { CanvasImageElement } from '../hooks/useProject'

/** 非可视化动效帧分发（背景/主图/文本每帧更新）；第二参 audioT 为音频轴（预览缺省 = t） */
export type LayerFxRef = { current: ((t: number, audioT?: number) => void) | null }

/** 全局后期叠加（0.5.0）：独立 2D canvas 置于 Konva 舞台之上，rAF 自绘（有动效才跑）；
 * 与导出 compose 共用 drawFrameOverlay（核心约束 A）。 */
function CanvasFxOverlay({
  stageRef,
  layout,
  analyzer,
  playTimeRef,
  leadSec,
  scale,
  offX,
  offY,
  beatsAt
}: {
  stageRef: { current: Konva.Stage | null }
  layout: ProjectLayout
  analyzer?: SpectrumAnalyzer | null
  playTimeRef?: { current: number }
  /** 前导秒（0.7.0）：前导期间不叠加粒子/后期（与导出同口径） */
  leadSec?: number
  /** 变 BPM 蓄积拍数（可选：跨段变速节拍相位连续） */
  beatsAt?: (t: number) => number
  scale: number
  offX: number
  offY: number
}): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    if (!hasFrameOverlay(layout)) {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      return
    }
    // 灰调、胶片颗粒和漏光需要真实底色。直接在透明画布上混合会使灰调变成一整块灰色。
    const finishLast = finishAfterEffects(layout)
    const needsScene =
      (layout.lyricZone?.enabled && layout.lyricZone.attenuation > 0) ||
      Object.values(layout.canvasFx.effects).some(
        (fx) =>
          fx.strength > 0 &&
          ['grayscale', 'grain', 'lightLeak', 'rgbSplit', 'glitch', 'bloom', 'shake'].includes(
            fx.type
          )
      )
    const layers = needsScene || finishLast ? [...(stageRef.current?.getLayers() ?? [])] : []
    const finish = finishLast ? layers.find((layer) => layer.name() === 'fx') : undefined
    const copy = (layer: Konva.Layer): void => {
      if (!layer.isVisible()) return
      const source = layer.getNativeCanvasElement()
      if (source.width && source.height) ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
    }
    let lastT = NaN
    const invalidate = (): void => {
      lastT = NaN
    }
    for (const layer of layers) layer.on('draw', invalidate)
    let raf = 0
    const draw = (): void => {
      raf = requestAnimationFrame(draw)
      const audioT = (playTimeRef?.current ?? 0) - (leadSec ?? 0)
      if (lastT === audioT) return
      lastT = audioT
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      if (audioT < 0) return
      // 透明的后期画布下方已含舞台。片头或片尾可见时，从不含 fx 的底图重新合成一次。
      const active = finish?.isVisible() && finish.getChildren().some((node) => node.opacity() > 0)
      if (needsScene || active) {
        for (const layer of layers) if (layer !== finish) copy(layer)
      }
      drawFrameOverlay(ctx, layout, analyzer, audioT, beatsAt)
      if (active && finish) copy(finish)
    }
    draw()
    return () => {
      cancelAnimationFrame(raf)
      for (const layer of layers) layer.off('draw', invalidate)
    }
  }, [stageRef, layout, analyzer, playTimeRef, leadSec, beatsAt])

  return (
    <canvas
      ref={canvasRef}
      className="fx-overlay"
      width={LOGICAL_WIDTH}
      height={LOGICAL_HEIGHT}
      style={{
        width: LOGICAL_WIDTH * scale,
        height: LOGICAL_HEIGHT * scale,
        left: offX,
        top: offY
      }}
    />
  )
}

export interface CanvasStageProps {
  sampleLyrics?: string[]
  layout: ProjectLayout
  coverElement: CanvasImageElement | null
  bgElement: CanvasImageElement | null
  selectedId: SelectableId
  onSelect: (id: SelectableId) => void
  onMainRectChange: (rect: NormRect) => void
  onTextRectChange: (kind: 'songTitle' | 'artist', rect: NormRect) => void
  /** 1.1.1 自定义文本框矩形变化 */
  onExtraTextRectChange?: (id: string, rect: NormRect) => void
  onVisualizerRectChange: (rect: NormRect) => void
  bars: number[]
  /** 播放中命令式更新频谱柱（性能优化：绕过 React 每帧重渲染） */
  barsHandleRef?: { current: ((bars: number[]) => void) | null }
  /** 播放中命令式更新帧时间（动效：flow 相位等） */
  frameTRef?: { current: ((t: number) => void) | null }
  /** 共享频谱分析器（动效层按时间 t 计算分带能量；预览/导出同一数据源） */
  analyzer?: SpectrumAnalyzer | null
  /** 非可视化动效帧分发（背景/主图/文本每帧更新） */
  layerFxRef?: LayerFxRef
  /** 变 BPM 蓄积拍数（timeline.beatTimeAt 包装；节拍源关键帧→跨段变速相位连续） */
  beatsAt?: (t: number) => number
  /** 音频总时长秒（片尾时间轴用） */
  mediaDurationSec?: number
  /** 附加层图像元素（0.8.0）：layerId → 解码后元素 */
  overlayElements?: Record<string, CanvasImageElement | null>
  /** 附加层矩形变化（拖动/缩放提交） */
  onOverlayRectChange?: (id: string, rect: NormRect) => void
  /** 播放时间值盒（CanvasFX overlay 等 rAF 自绘组件读取最新 t） */
  playTimeRef?: { current: number }
  onStageReady?: (stage: Konva.Stage | null) => void
}

/** 1920×1080 逻辑画布按容器自适应缩放并居中显示 */
export function CanvasStage(props: CanvasStageProps): React.JSX.Element {
  const {
    layout,
    coverElement,
    bgElement,
    selectedId,
    onSelect,
    onMainRectChange,
    onTextRectChange,
    onExtraTextRectChange,
    onVisualizerRectChange,
    bars,
    barsHandleRef,
    frameTRef,
    analyzer,
    layerFxRef,
    mediaDurationSec,
    overlayElements,
    onOverlayRectChange,
    playTimeRef,
    onStageReady,
    beatsAt
  } = props
  const containerRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<Konva.Stage>(null)
  const [box, setBox] = useState({ w: 960, h: 540 })

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const ro = new ResizeObserver((entries) => {
      const r = entries[0].contentRect
      setBox({ w: r.width, h: r.height })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    onStageReady?.(stageRef.current)
  }, [onStageReady])

  // 暂停定位跨段时，seek 可能先于新图层挂载。提交后用当前时间同步一次。
  useEffect(() => {
    const time = playTimeRef?.current ?? 0
    const audioT = Math.max(0, time - layout.audio.leadMs / 1000)
    frameTRef?.current?.(audioT)
    layerFxRef?.current?.(time, audioT)
  }, [layout, playTimeRef, frameTRef, layerFxRef])

  const scale = Math.min(box.w / LOGICAL_WIDTH, box.h / LOGICAL_HEIGHT)
  const offX = (box.w - LOGICAL_WIDTH * scale) / 2
  const offY = (box.h - LOGICAL_HEIGHT * scale) / 2

  return (
    <div ref={containerRef} className="canvas-container">
      {layout.lyricZone?.enabled && layout.lyricZone.guides && (
        <div
          className="lyric-guide"
          aria-hidden
          style={{
            left: offX,
            width: LOGICAL_WIDTH * scale,
            top: offY + LOGICAL_HEIGHT * scale * (1 - layout.lyricZone.height),
            height: LOGICAL_HEIGHT * scale * layout.lyricZone.height
          }}
        >
          {Array.from({ length: layout.lyricZone.lines }, (_, i) => (
            <div
              key={i}
              style={{ fontSize: Math.min(70, layout.lyricZone.height * 1080 * 0.2) * scale }}
            >
              {props.sampleLyrics?.[i] && (
                <span
                  className="theme-lyric"
                  style={{ color: layout.theme?.id === 'snow' ? '#193559' : 'white' }}
                >
                  {i === 0 ? (
                    <ruby>
                      星<rt>ほし</rt>の向<rt>む</rt>こうまで
                    </ruby>
                  ) : (
                    props.sampleLyrics[i]
                  )}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
      <CanvasFxOverlay
        stageRef={stageRef}
        layout={layout}
        analyzer={analyzer}
        playTimeRef={playTimeRef}
        leadSec={layout.audio.leadMs / 1000}
        scale={scale}
        offX={offX}
        offY={offY}
        beatsAt={beatsAt}
      />
      {/* 1.2.0 预览质量修正：舞台按逻辑 1920×1080 原生分辨率光栅化，用 CSS 缩放显示——
          此前在窗口小缓冲里直接 stage.scale 渲染，文字描边（thin feature）被低分辨率化，
          出现锯齿/笔画粘连（用户反馈“描边断裂”）；导出本就原生 1080p，预览/导出观感一致 */}
      <div
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          transform: `translate(${offX}px, ${offY}px) scale(${scale})`,
          transformOrigin: 'top left'
        }}
      >
        <Stage
          ref={stageRef}
          width={LOGICAL_WIDTH}
          height={LOGICAL_HEIGHT}
          onMouseDown={(e) => {
            if (e.target === e.target.getStage()) onSelect(null)
          }}
          onTouchStart={(e) => {
            if (e.target === e.target.getStage()) onSelect(null)
          }}
        >
          <Layer listening={false}>
            <Rect
              x={0}
              y={0}
              width={LOGICAL_WIDTH}
              height={LOGICAL_HEIGHT}
              fill="#0d0d12"
              listening={false}
            />
          </Layer>
          <SceneLayers
            layout={layout}
            coverElement={coverElement}
            bgElement={bgElement}
            selectedId={selectedId}
            onSelect={onSelect}
            onMainRectChange={onMainRectChange}
            onTextRectChange={onTextRectChange}
            onExtraTextRectChange={onExtraTextRectChange}
            onVisualizerRectChange={onVisualizerRectChange}
            bars={bars}
            barsHandleRef={barsHandleRef}
            frameTRef={frameTRef}
            analyzer={analyzer}
            layerFxRef={layerFxRef}
            audioLeadSec={layout.audio.leadMs / 1000}
            mediaDurationSec={mediaDurationSec}
            overlayElements={overlayElements}
            onOverlayRectChange={onOverlayRectChange}
            beatsAt={props.beatsAt}
          />
        </Stage>
      </div>
    </div>
  )
}
