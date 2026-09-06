import { useEffect, useRef, useState } from 'react'
import { Layer, Rect, Stage } from 'react-konva'
import type Konva from 'konva'
import {
  BeatFxConfig,
  CanvasFxConfig,
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
  NormRect,
  ProjectLayout,
  VisualizerConfig
} from '@shared/layout'
import { bandEnergiesAt, type SpectrumAnalyzer } from '@shared/spectrum'
import { drawCanvasFx, type CanvasFxDrawOpts } from '@shared/canvasfx'
import { beatEnvelope, beatPeriod } from '@shared/fx'
import { drawParticles, particlesAt } from '@shared/particles'
import { SceneLayers, SelectableId } from './SceneLayers'
import type { CanvasImageElement } from '../hooks/useProject'

/** 非可视化动效帧分发（背景/主图/文本每帧更新）；第二参 audioT 为音频轴（预览缺省 = t） */
export type LayerFxRef = { current: ((t: number, audioT?: number) => void) | null }

/** 全局后期叠加（0.5.0）：独立 2D canvas 置于 Konva 舞台之上，rAF 自绘（有动效才跑）；
 * 与导出 compose 共用 drawCanvasFx（核心约束 A）。 */
function CanvasFxOverlay({
  canvasFx,
  beat,
  visualizer,
  analyzer,
  playTimeRef,
  leadSec,
  scale,
  offX,
  offY,
  beatsAt
}: {
  canvasFx: CanvasFxConfig
  beat: BeatFxConfig
  visualizer: VisualizerConfig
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
  const lastSigRef = useRef<string>('')
  const enabled =
    Object.values(canvasFx.effects ?? {}).some((e) => e.strength > 0) || beat.particleDensity > 0

  useEffect(() => {
    if (!enabled) return
    let raf = 0
    const draw = (): void => {
      raf = requestAnimationFrame(draw)
      // 空闲跳过：暂停/未加载且信号未变时整帧跳过（省全画布 clear+重绘）
      const offset = visualizer.offsetMs / 1000
      // 音频时间轴：playTimeRef 为总轴（含前导）；前导期间 < 0 → 不叠加（与导出一致）
      const tAudio = (playTimeRef?.current ?? 0) - (leadSec ?? 0)
      const t = Math.max(0, tAudio) + offset
      // 1.2.0：特效列表序列化进 sig（增删/强度/类型变化都触发重绘）
      const fxSig = Object.entries(canvasFx.effects ?? {})
        .map(([id, e]) => id + ':' + e.type + ':' + e.strength)
        .join(',')
      const sig = [
        tAudio.toFixed(3),
        fxSig,
        beat.pulse,
        beat.burst,
        beat.particlePreset,
        beat.particleDensity,
        visualizer.bpm,
        visualizer.beatIntervalSec,
        visualizer.beatLeadSec ?? 0,
        analyzer ? 1 : 0
      ].join('|')
      if (sig === lastSigRef.current) return
      lastSigRef.current = sig
      const c = canvasRef.current
      if (!c) return
      const ctx = c.getContext('2d')
      if (!ctx) return
      ctx.clearRect(0, 0, c.width, c.height)
      // 前导段：纯黑（舞台内 intro 黑幕）——粒子/后期全部跳过，防止把黑场打扫成"灰"
      if (tAudio < 0) return
      const period = beatPeriod(visualizer.bpm, visualizer.beatIntervalSec)
      // 1.2.0 节拍起点偏移：拍包络用 tb（跳过前奏空白）；粒子/闪光同拍
      const tb = Math.max(0, t - (visualizer.beatLeadSec ?? 0))
      const env = period != null ? beatEnvelope(tb, period) : 0
      // 粒子：beat 爆发 boost（音乐响应）
      if (beat.particleDensity > 0) {
        const particles = particlesAt(
          tb,
          beat.particlePreset,
          beat.particleDensity,
          env * beat.burst,
          c.width,
          c.height
        )
        drawParticles(ctx, particles)
      }
      // 1.2.0：特效列表铺平（渲染顺序 = 插入序）
      const cfxFlat = Object.values(canvasFx.effects ?? {}).reduce<Record<string, number>>(
        (acc, e) => {
          acc[e.type] = e.strength
          return acc
        },
        {}
      )
      const fxStr = (type: string): number => cfxFlat[type] ?? 0
      const feed: CanvasFxDrawOpts = {
        t,
        vignette: fxStr('vignette'),
        grain: fxStr('grain'),
        scanline: fxStr('scanline'),
        beatFlash: fxStr('beatFlash'),
        lightLeak: fxStr('lightLeak'),
        grayscale: fxStr('grayscale'),
        beatScreenFlash: fxStr('beatScreenFlash'),
        energy: analyzer
          ? (tt: number) =>
              bandEnergiesAt(analyzer, tt + offset, visualizer.barCount, visualizer.sensitivity)
          : undefined,
        beatPeriodSec: period,
        beatsAt,
        beatLeadSec: visualizer.beatLeadSec ?? 0,
        leakSprite: undefined
      }
      drawCanvasFx(ctx, feed, c.width, c.height)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [enabled, canvasFx, beat, visualizer, analyzer, playTimeRef, leadSec, beatsAt])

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

  const scale = Math.min(box.w / LOGICAL_WIDTH, box.h / LOGICAL_HEIGHT)
  const offX = (box.w - LOGICAL_WIDTH * scale) / 2
  const offY = (box.h - LOGICAL_HEIGHT * scale) / 2

  return (
    <div ref={containerRef} className="canvas-container">
      <CanvasFxOverlay
        canvasFx={layout.canvasFx}
        beat={layout.beat}
        visualizer={layout.visualizer}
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
