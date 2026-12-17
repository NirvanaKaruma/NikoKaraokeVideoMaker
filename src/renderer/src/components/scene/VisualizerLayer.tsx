import type { ThemeSettings } from '@shared/themes'
import { drawThemeSpectrum } from './themeSpectrum'
import { drawSpectrumFx } from './spectrumFx'
import type Konva from 'konva'
import { useEffect, useMemo, useRef } from 'react'
import { Shape, Circle, Group, Line as KonvaLine, Rect, Transformer } from 'react-konva'
import type { KonvaEventObject } from 'konva/lib/Node'
import {
  type NormRect,
  type VisualizerConfig,
  normToPixel,
  pixelToNorm,
  type CanvasSize
} from '@shared/layout'
import { colorAt } from '@shared/color'
import { barGeometry, lineHeights, wedgeGeometry } from '@shared/fx'
import type { SelectableId, SnapCtx } from './types'
import { snapDragNode, clampPos, SELECT_BORDER } from './geometry'

interface VisualizerLayerProps {
  theme?: ThemeSettings
  config: VisualizerConfig
  /** 0–1 柱高数组（长度 = barCount）；预览=实时频谱，导出=逐帧频谱 */
  bars: number[]
  canvas: CanvasSize
  selected: boolean
  /** 0.9.0 画布锁定 */
  locked?: boolean
  /** 0.9.0 吸附上下文 */
  snapCtxRef?: { current: SnapCtx }
  onSelect: (id: SelectableId) => void
  onRectChange: (rect: NormRect) => void
  barsHandleRef?: { current: ((bars: number[]) => void) | null }
  frameTRef?: { current: ((t: number) => void) | null }
}

/** 可视化层：可拖动选择位置；支持命令式逐帧更新（导出）。
 * 形态：bars（默认，旧几何）/ radial / wave / area / dots / flow（0.4.0）。
 * 全部形态共享同一 bars[] 数据与同一命令式更新通道（核心约束 A）。 */
const DOT_LEVELS = 6
/** Line 的 points 稳定空引用：React 渲染期仅用于建节点，实际值由命令式路径独占更新 */
const NO_POINTS: number[] = []

/** 折线高度 → 像素坐标点（纯函数；slot/baseY/maxH 由调用方传入） */
function linePts(heights: number[], slot: number, baseY: number, maxH: number): number[] {
  const pts: number[] = []
  for (let i = 0; i < heights.length; i++) {
    const v = Math.min(Math.max(heights[i] ?? 0, 0), 1)
    pts.push(i * slot, baseY - Math.max(4, v * maxH))
  }
  return pts
}

export function VisualizerLayer({
  config,
  theme,
  bars,
  canvas,
  selected,
  locked,
  snapCtxRef,
  onSelect,
  onRectChange,
  barsHandleRef,
  frameTRef
}: VisualizerLayerProps): React.JSX.Element {
  const configLocked = locked === true
  const groupRef = useRef<Konva.Group>(null)
  const trRef = useRef<Konva.Transformer>(null)
  const spectrumRef = useRef<Konva.Shape>(null)
  const barNodes = useRef<(Konva.Rect | null)[]>([])
  const wedgeNodes = useRef<(Konva.Line | null)[]>([])
  const dotGroups = useRef<(Konva.Group | null)[]>([])
  const lineRef = useRef<Konva.Line | null>(null)
  const line2Ref = useRef<Konva.Line | null>(null)
  const lastTRef = useRef(0)
  // barsRef = "最近一次实际绘制的柱数据"：
  // 命令式路径（applyBars）每帧写入 → frame(t) 通道（flow 相位重绘）使用同一份最新数据，
  // 避免 React bars state 在播放中冻结 → 包络回退为旧谱（只剩细波动）。
  const barsRef = useRef<number[]>(bars)
  useEffect(() => {
    barsRef.current = bars
  }, [bars])
  const px = normToPixel(config.rect, canvas)
  const slot = px.w / config.barCount
  const maxH = px.h * config.heightRatio
  const baseY = px.h
  const style = config.style
  const isLine = style === 'wave' || style === 'flow'

  useEffect(() => {
    const tr = trRef.current
    const node = groupRef.current
    if (tr && node && selected) {
      tr.nodes([node])
      tr.getLayer()?.batchDraw()
    }
  }, [selected, config.rect, style])

  const applyBars = (next: number[]): void => {
    barsRef.current = next
    const g = groupRef.current?.getLayer()
    if (spectrumRef.current) {
      spectrumRef.current.setAttr('levels', next)
      g?.batchDraw()
      return
    }
    if (isLine) {
      if (style === 'flow') {
        const line = lineRef.current
        const line2 = line2Ref.current
        if (line) {
          line.points(
            linePts(
              lineHeights('flow', next, lastTRef.current, 0, config.flowWave),
              slot,
              baseY,
              maxH
            )
          )
          line.getLayer()?.batchDraw()
        }
        if (line2) {
          // 副波：半周期相位滞后 → 双层流动
          line2.points(
            linePts(
              lineHeights('flow', next, lastTRef.current, Math.PI, config.flowWave),
              slot,
              baseY,
              maxH
            )
          )
          line2.getLayer()?.batchDraw()
        }
      } else {
        const line = lineRef.current
        if (line) {
          line.points(linePts(lineHeights('wave', next, 0), slot, baseY, maxH))
          line.getLayer()?.batchDraw()
        }
      }
      return
    }
    if (style === 'dots') {
      dotGroups.current.forEach((group, i) => {
        if (!group) return
        const v = Math.min(Math.max(next[i] ?? 0, 0), 1)
        const h = v * maxH
        const dotH = maxH / DOT_LEVELS
        for (let lvl = 0; lvl < DOT_LEVELS; lvl++) {
          const dot = group.children[lvl] as Konva.Circle | undefined
          if (!dot) continue
          const y = baseY - dotH * (lvl + 0.5)
          dot.y(y)
          const active = h > dotH * lvl
          dot.visible(active)
          if (active) dot.opacity(Math.min(1, (h - dotH * lvl) / dotH + 0.4))
        }
      })
      g?.batchDraw()
      return
    }
    if (style === 'radial') {
      wedgeNodes.current.forEach((node, i) => {
        if (!node) return
        node.points(
          wedgeGeometry(i, next[i] ?? 0, config.barCount, px.w, px.h, config.barWidthRatio)
        )
      })
      g?.batchDraw()
      return
    }
    barNodes.current.forEach((node, i) => {
      if (!node) return
      const gGeo = barGeometry(
        style,
        i,
        next[i] ?? 0,
        config.barCount,
        px.w,
        px.h,
        config.barWidthRatio,
        config.gapRatio,
        config.heightRatio
      )
      node.x(gGeo.x)
      node.y(gGeo.y)
      node.width(gGeo.w)
      node.height(gGeo.h)
      node.rotation(gGeo.rotation)
    })
    g?.batchDraw()
  }

  // 命令式更新注册（一次）——内部读 implRef 的最新实现，任何重渲染不丢 sink
  const implRef = useRef<{ bars: (b: number[]) => void; frame: (t: number) => void }>({
    bars: () => undefined,
    frame: () => undefined
  })
  useEffect(() => {
    implRef.current.bars = applyBars
    implRef.current.frame = (t: number) => {
      lastTRef.current = t
      if (style === 'bars' && theme?.spectrum === 'wave')
        spectrumRef.current?.setAttr('waveSeconds', t)
      if (style === 'flow') applyBars(barsRef.current)
    }
  })

  // pause/seek 走 state 路径后立即重绘（须在 implRef 注册之后）：
  // flow 渲染点独占命令式（React 不参与），若不重绘，本次 state 更新会留下
  // "旧包络+新相位"直到下次播放触发。
  useEffect(() => {
    if (style === 'flow' || spectrumRef.current) implRef.current.bars(bars)
  }, [bars, style, theme?.spectrum])

  // 首绘：style/几何变化后，等 refs 绑定完成再跑一次全量更新（React props 不驱动 Line points）。
  useEffect(() => {
    const id = requestAnimationFrame(() => implRef.current.bars(barsRef.current))
    return () => cancelAnimationFrame(id)
  }, [
    style,
    config.rect,
    config.barCount,
    config.barWidthRatio,
    config.gapRatio,
    config.heightRatio,
    config.colors
  ])

  useEffect(() => {
    if (!barsHandleRef) return
    barsHandleRef.current = (b: number[]) => implRef.current.bars(b)
    return () => {
      barsHandleRef.current = null
    }
  }, [barsHandleRef])

  useEffect(() => {
    if (!frameTRef) return
    frameTRef.current = (t: number) => implRef.current.frame(t)
    return () => {
      frameTRef.current = null
    }
  }, [frameTRef])

  // 渲染期几何：bars/radial 用 Rect；dots 用点组；wave 单线、flow 双线。
  // ⚠ Line 的 points 不由 React props 提供（数组新引用会覆盖命令式更新）：
  // React 只建节点，points 由命令式路径（applyBars）独占，绑定后立即首绘。
  const bindLine = (
    node: Konva.Line | null,
    ref: React.MutableRefObject<Konva.Line | null>
  ): void => {
    ref.current = node
  }

  // 渲染期 points（useMemo 稳定：bars state 更新 → 重算 → React 更新节点；
  // 命令式更新期间 bars 引用不变 → 返回旧引用 → react-konva 判未变 → 不覆盖命令式值）
  const renderPts = useMemo(() => {
    if (style !== 'wave') return NO_POINTS
    return linePts(lineHeights('wave', bars, 0), slot, baseY, maxH)
  }, [style, bars, slot, baseY, maxH])

  // flow 不做渲染期 points（React 不参与 flow 绘制）：
  // 相位/波形全部由命令式路径独占更新（frameT 通道），暂停/seek 时也会触发一次
  // 命令式更新 → 与播放末帧连续，无突变，也无 React 覆盖风险。

  const renderShape = (): React.JSX.Element[] | React.JSX.Element => {
    const themed = style === 'bars' && theme && theme.spectrum !== 'classic'
    if (themed || style === 'mirror' || style === 'neon' || style === 'doubleRing') {
      return (
        <Shape
          ref={spectrumRef}
          width={px.w}
          height={px.h}
          listening={false}
          perfectDrawEnabled={false}
          sceneFunc={(context, node) =>
            themed
              ? drawThemeSpectrum(
                  context._context,
                  theme,
                  config,
                  node.getAttr('levels') ?? bars,
                  px.w,
                  px.h,
                  node.getAttr('waveSeconds') ?? 0
                )
              : drawSpectrumFx(context._context, config, node.getAttr('levels') ?? bars, px.w, px.h)
          }
        />
      )
    }
    if (isLine) {
      const firstColor = config.colors[0] ?? '#ff5f9e'
      const lastColor = config.colors[config.colors.length - 1] ?? firstColor
      if (style === 'flow') {
        return (
          <>
            <KonvaLine
              key="flow-secondary"
              name="viz-line-2"
              ref={(el) => bindLine(el, line2Ref)}
              points={NO_POINTS}
              stroke={lastColor}
              strokeWidth={2}
              opacity={0.55}
              lineCap="round"
              lineJoin="round"
              listening={false}
            />
            <KonvaLine
              key="flow-primary"
              name="viz-line"
              ref={(el) => bindLine(el, lineRef)}
              points={NO_POINTS}
              stroke={firstColor}
              strokeWidth={3}
              lineCap="round"
              lineJoin="round"
              listening={false}
            />
          </>
        )
      }
      return (
        <KonvaLine
          name="viz-line"
          ref={(el) => bindLine(el, lineRef)}
          points={renderPts}
          stroke={firstColor}
          strokeWidth={3}
          lineCap="round"
          lineJoin="round"
          listening={false}
        />
      )
    }
    if (style === 'dots') {
      const dotR = Math.max(2, Math.min(slot, maxH / DOT_LEVELS) * 0.32)
      const arr: React.JSX.Element[] = []
      for (let i = 0; i < config.barCount; i++) {
        arr.push(
          <Group
            key={i}
            ref={(el) => {
              dotGroups.current[i] = el
            }}
            x={i * slot + slot / 2}
          >
            {Array.from({ length: DOT_LEVELS }, (_, lvl) => (
              <Circle
                key={lvl}
                radius={dotR}
                y={baseY - (maxH / DOT_LEVELS) * (lvl + 0.5)}
                fill={colorAt(config.colors, i / Math.max(1, config.barCount - 1))}
                listening={false}
              />
            ))}
          </Group>
        )
      }
      return arr
    }
    if (style === 'radial') {
      const bindWedge = (node: Konva.Line | null, i: number): void => {
        wedgeNodes.current[i] = node
      }
      return Array.from({ length: config.barCount }, (_, i) => (
        <KonvaLine
          key={i}
          ref={(el) => bindWedge(el, i)}
          points={NO_POINTS}
          closed
          fill={colorAt(config.colors, i / Math.max(1, config.barCount - 1))}
          listening={false}
        />
      ))
    }
    return Array.from({ length: config.barCount }, (_, i) => {
      const v = Math.min(Math.max(bars[i] ?? 0, 0), 1)
      const gGeo = barGeometry(
        style,
        i,
        v,
        config.barCount,
        px.w,
        px.h,
        config.barWidthRatio,
        config.gapRatio,
        config.heightRatio
      )
      return (
        <Rect
          key={i}
          ref={(el) => {
            barNodes.current[i] = el
          }}
          x={gGeo.x}
          y={gGeo.y}
          width={gGeo.w}
          height={gGeo.h}
          rotation={gGeo.rotation}
          fill={colorAt(config.colors, i / Math.max(1, config.barCount - 1))}
          cornerRadius={style === 'bars' ? config.roundness : 0}
          listening={false}
        />
      )
    })
  }

  return (
    <>
      <Group
        ref={groupRef}
        x={px.x}
        y={px.y}
        width={px.w}
        height={px.h}
        draggable={!configLocked}
        onClick={() => {
          if (!configLocked) onSelect('visualizer')
        }}
        onTap={() => {
          if (!configLocked) onSelect('visualizer')
        }}
        onDragStart={() => {
          if (!configLocked) onSelect('visualizer')
        }}
        onDragMove={(e: KonvaEventObject<DragEvent>) =>
          snapDragNode(e.target as Konva.Group, snapCtxRef?.current ?? null, canvas)
        }
        onDragEnd={(e: KonvaEventObject<DragEvent>) => {
          snapCtxRef?.current?.setGuides([])
          const node = e.target as Konva.Group
          const w = Math.max(40, node.width())
          const h = Math.max(20, node.height())
          onRectChange(pixelToNorm({ x: node.x(), y: node.y(), w, h }, canvas))
        }}
        dragBoundFunc={(pos) => {
          const node = groupRef.current
          if (!node) return pos
          return clampPos(pos, node.width(), node.height(), canvas)
        }}
      >
        {/* 透明命中区：整个矩形（含柱子间空隙）都可拖动/选中 */}
        <Rect width={px.w} height={px.h} fill="rgba(0,0,0,0.01)" />
        {renderShape()}
      </Group>
      {selected && !configLocked && (
        <Transformer
          ref={trRef}
          rotateEnabled={false}
          resizeEnabled={true}
          keepRatio={false}
          enabledAnchors={['top-left', 'top-right', 'bottom-left', 'bottom-right']}
          borderStroke={SELECT_BORDER}
          borderDash={[6, 4]}
          anchorStroke={SELECT_BORDER}
          anchorFill="#ffffff"
          anchorSize={10}
          boundBoxFunc={(oldBox, newBox) => {
            if (newBox.width < 40 || newBox.height < 20) return oldBox
            return newBox
          }}
          onTransformEnd={(e) => {
            const node = e.target as Konva.Group
            onRectChange(
              pixelToNorm(
                {
                  x: node.x(),
                  y: node.y(),
                  w: Math.max(40, node.width() * node.scaleX()),
                  h: Math.max(20, node.height() * node.scaleY())
                },
                canvas
              )
            )
            node.scale({ x: 1, y: 1 })
          }}
        />
      )}
    </>
  )
}
