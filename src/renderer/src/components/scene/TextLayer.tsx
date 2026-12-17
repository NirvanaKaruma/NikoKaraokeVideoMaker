import { fitText, textWeight } from './fitText'
import { stringToArray } from 'konva/lib/shapes/Text'
import type Konva from 'konva'
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { Group, Rect, Text as KonvaText, Transformer } from 'react-konva'
import type { KonvaEventObject } from 'konva/lib/Node'
import {
  type NormRect,
  LOGICAL_HEIGHT,
  type TextLayerConfig,
  normToPixel,
  pixelToNorm,
  relToPixel,
  type CanvasSize
} from '@shared/layout'
import { bounceIn, easeOutCubic, entryProgress } from '@shared/fx'
import type { SelectableId, SnapCtx } from './types'
import { snapDragNode, clampPos, SELECT_BORDER, textFontStack } from './geometry'

/** 文本层：歌曲名/作者——可拖动、可缩放文本框（字号不变，宽度驱动自动换行；选中显示虚线框）。
 * 0.5.0：入场动画（fade/slide/typewriter/bounce）——作用于内部文字节点（不动可拖组），
 * 由 textFxSlot 逐帧驱动（时间轴语义：进入即生效，暂停/seek 同步，预览/导出同源）。 */
/**
 * 1.1.1 自定义文本框包装：持有 slot ref 对象，effect 注册/注销到父级 Map——
 * 渲染期不读任何 ref（react-hooks/refs），入场动画与歌名/作者同机制。
 */
export function ExtraTextBox({
  tid,
  cfg,
  canvas,
  selected,
  locked,
  snapCtxRef,
  onSelect,
  onRectChange,
  textSlotsRef
}: {
  tid: string
  cfg: TextLayerConfig
  canvas: CanvasSize
  selected: boolean
  locked: boolean
  snapCtxRef?: { current: SnapCtx }
  onSelect: (id: SelectableId) => void
  onRectChange: (rect: NormRect) => void
  textSlotsRef: React.MutableRefObject<Map<string, { current: ((t: number) => void) | null }>>
}): React.JSX.Element {
  // slotRef 为稳定裸 { current: fn } 对象（TextNode 直接消费；map 值 = 同一对象引用）
  const slotRef = useMemo(() => ({ current: null as ((t: number) => void) | null }), [])
  useEffect(() => {
    const map = textSlotsRef.current
    map.set(tid, slotRef)
    return () => {
      // cleanup 时 map 可能在组件树外已变（ref 快照安全）：恒等才删
      if (map.get(tid) === slotRef) {
        map.delete(tid)
      }
    }
  }, [tid, textSlotsRef, slotRef])
  return (
    <TextNode
      kind="songTitle"
      cfg={cfg}
      canvas={canvas}
      selected={selected}
      locked={locked}
      snapCtxRef={snapCtxRef}
      onSelect={onSelect}
      onRectChange={onRectChange}
      textFxSlotRef={slotRef}
      selectId={('text:' + tid) as `text:${string}`}
    />
  )
}

export function TextNode({
  kind,
  cfg,
  canvas,
  selected,
  locked,
  snapCtxRef,
  onSelect,
  onRectChange,
  textFxSlotRef,
  selectId
}: {
  kind: 'songTitle' | 'artist'
  cfg: TextLayerConfig
  canvas: CanvasSize
  selected: boolean
  /** 0.9.0 画布锁定 */
  locked?: boolean
  /** 0.9.0 吸附上下文 */
  snapCtxRef?: { current: SnapCtx }
  onSelect: (id: SelectableId) => void
  onRectChange: (rect: NormRect) => void
  /** 每帧入场动画更新槽（SceneLayers 分发 frame(t)） */
  textFxSlotRef?: { current: ((t: number) => void) | null }
  /** 1.1.1 自定义文本框：点选回调的选中 id（缺省 = kind；ExtraTextBox 传 'text:<id>'） */
  selectId?: SelectableId
}): React.JSX.Element {
  const groupRef = useRef<Konva.Group>(null)
  const textRef = useRef<Konva.Text>(null)
  const trRef = useRef<Konva.Transformer>(null)
  const px = normToPixel(cfg.rect, canvas)
  const { style } = cfg
  const fit = useMemo(() => fitText(cfg), [cfg])
  // 4K 使用与预览相同的排版坐标，交由画布按原生分辨率光栅化字形。
  const textScale = Math.max(1, canvas.height / LOGICAL_HEIGHT)
  const inset = style.autoFit
    ? Math.max(
        0,
        (px.h - fit.size * canvas.height * (style.lineHeight ?? 1) * fit.text.split('\n').length) /
          2
      )
    : 0
  useLayoutEffect(() => {
    const text = textRef.current
    if (!text || textScale === 1) return
    // Konva 使用 M 的字体度量居中首行。让首行基线落在预览对应的整数像素上，
    // 避免同一基线分别在 1080p 和 4K 取整后相差一个输出像素。
    const metrics = text.measureSize('M')
    const baseline =
      (px.y + inset) / textScale +
      (metrics.fontBoundingBoxAscent -
        metrics.fontBoundingBoxDescent +
        text.fontSize() * text.lineHeight()) /
        2
    text.offsetY(baseline - Math.round(baseline) - inset / textScale)
    return () => {
      text.offsetY(-inset / textScale)
    }
  }, [
    textScale,
    inset,
    px.y,
    style.fontFamily,
    style.fontSize,
    style.bold,
    style.italic,
    style.lineHeight,
    fit.size
  ])

  useEffect(() => {
    const tr = trRef.current
    const node = groupRef.current
    if (tr && node && selected && !locked) {
      tr.nodes([node])
      tr.getLayer()?.batchDraw()
    }
  }, [selected, locked, cfg.rect])

  // 入场动画逐帧应用：进度→按类型变换；完成后复位到最终态（防止残留半透明/位移/字符截断）
  useEffect(() => {
    if (!textFxSlotRef) return
    textFxSlotRef.current = (t: number): void => {
      const te = textRef.current
      if (!te) return
      const en = cfg.entry
      const p = entryProgress(t, en.delaySec, en.durationSec)
      const done = en.type === 'none' || p >= 1
      // 复位最终态（React 只给基准值 0/0/全文，命令式仅在此覆盖）
      // 样式可被关键帧切换。清除上一种动效的绘制函数，避免回拖后残留渐变或模糊。
      if (te.charRenderFunc()) te.charRenderFunc(null)
      if (te.getAttr('sceneFunc')) te.setAttr('sceneFunc', undefined)
      if (te.fillPriority() !== 'color') te.fillPriority('color')
      if (!done) {
        if (en.type !== 'slide' && te.x() !== 0) te.x(0)
        if (en.type !== 'bounce' && te.y() !== 0) te.y(0)
        if (en.type !== 'typewriter' && te.text() !== fit.text) te.text(fit.text)
        if (en.type === 'charFade' || en.type === 'shine') te.opacity(1)
      }
      if (done) {
        te.opacity(1)
        te.x(0)
        te.y(0)
        if (te.text() !== fit.text) te.text(fit.text)
        te.getLayer()?.batchDraw()
        return
      }
      const e = easeOutCubic(p)
      switch (en.type) {
        case 'blurIn': {
          te.opacity(e)
          const radius = (1 - p) ** 2 * te.fontSize() * textScale * 0.24
          te.sceneFunc((context) => {
            context.save()
            context._context.filter = 'blur(' + radius + 'px)'
            te._sceneFunc(context)
            context.restore()
          })
          break
        }
        case 'charFade': {
          const length = te.textArr.reduce((sum, line) => sum + stringToArray(line.text).length, 0)
          const fade = Math.max(0.15, 1 / Math.max(1, length))
          te.charRenderFunc(({ context, index }) => {
            const delay = ((1 - fade) * index) / Math.max(1, length - 1)
            context._context.globalAlpha *= easeOutCubic(
              Math.min(1, Math.max(0, (p - delay) / fade))
            )
          })
          break
        }
        case 'shine': {
          const width = (px.w / textScale) * 0.36
          const x = ((px.w + px.h * 0.24) / textScale + width) * p - width
          te.fillLinearGradientStartPoint({ x, y: 0 })
          te.fillLinearGradientEndPoint({ x: x + width, y: -width * 0.24 })
          te.fillLinearGradientColorStops([
            0,
            style.color,
            0.28,
            '#63d7ff',
            0.5,
            '#ffffff',
            0.7,
            '#ffe18c',
            1,
            style.color
          ])
          te.fillPriority('linear-gradient')
          break
        }
        case 'fade':
          te.opacity(e)
          break
        case 'slide':
          te.opacity(Math.min(1, p * 1.5))
          te.x((1 - e) * px.w * 0.6)
          break
        case 'typewriter':
          te.opacity(1)
          te.text(fit.text.slice(0, Math.max(1, Math.round(p * fit.text.length))))
          break
        case 'bounce':
          te.opacity(Math.min(1, p * 2))
          te.y(-(1 - bounceIn(p)) * px.h * 0.45 + 6 * (1 - p))
          break
        default:
          break
      }
      te.getLayer()?.batchDraw()
    }
    return () => {
      textFxSlotRef.current = null
    }
  }, [textFxSlotRef, cfg.entry, fit.text, style.color, px.w, px.h, textScale])

  const commit = (node: Konva.Group): void => {
    onRectChange(
      pixelToNorm({ x: node.x(), y: node.y(), w: node.width(), h: node.height() }, canvas)
    )
  }

  return (
    <>
      <Group
        ref={groupRef}
        x={px.x}
        y={px.y}
        width={px.w}
        height={px.h}
        draggable={!locked}
        onClick={() => {
          if (!locked) onSelect(selectId ?? kind)
        }}
        onTap={() => {
          if (!locked) onSelect(selectId ?? kind)
        }}
        onDragStart={() => {
          if (!locked) onSelect(selectId ?? kind)
        }}
        onDragMove={(e: KonvaEventObject<DragEvent>) =>
          snapDragNode(e.target as Konva.Group, snapCtxRef?.current ?? null, canvas)
        }
        onDragEnd={(e: KonvaEventObject<DragEvent>) => {
          snapCtxRef?.current?.setGuides([])
          commit(e.target as Konva.Group)
        }}
        onTransform={() => {
          // 文本框缩放：字号保持不变，宽度实时重排文字
          const node = groupRef.current
          const tNode = textRef.current
          if (!node || !tNode) return
          const newW = Math.max(60, node.width() * node.scaleX())
          const newH = Math.max(20, node.height() * node.scaleY())
          node.scale({ x: 1, y: 1 })
          node.width(newW)
          node.height(newH)
          if (Math.abs(tNode.width() * textScale - newW) > 0.5) tNode.width(newW / textScale)
        }}
        onTransformEnd={(e: KonvaEventObject<Event>) => commit(e.target as Konva.Group)}
        dragBoundFunc={(pos) => {
          const node = groupRef.current
          if (!node) return pos
          return clampPos(pos, node.width(), node.height(), canvas)
        }}
      >
        {/* 透明命中区：让整个文本框区域都可点击选中/拖动 */}
        <Rect width={px.w} height={px.h} fill="rgba(0,0,0,0.01)" />
        {selected && (
          <Rect
            width={px.w}
            height={px.h}
            stroke={SELECT_BORDER}
            strokeWidth={1}
            dash={[6, 4]}
            listening={false}
          />
        )}
        <KonvaText
          ref={textRef}
          x={0}
          offsetY={-inset / textScale}
          y={0}
          width={px.w / textScale}
          scaleX={textScale}
          scaleY={textScale}
          text={fit.text}
          wrap={style.autoFit ? 'char' : 'word'}
          letterSpacing={(fit.spacing * fit.size * canvas.height) / textScale}
          lineHeight={style.lineHeight ?? 1}
          fontFamily={textFontStack(style.fontFamily)}
          fontSize={relToPixel(fit.size, canvas) / textScale}
          fontStyle={textWeight(style)}
          fill={style.color}
          stroke={style.strokeColor}
          strokeWidth={relToPixel(style.strokeWidth, canvas) / textScale}
          shadowEnabled={style.glowEnabled}
          shadowColor={style.glowColor}
          shadowBlur={relToPixel(style.glowBlur, canvas) / textScale}
          shadowOpacity={1}
          align={style.align}
          listening={false}
        />
      </Group>
      {selected && !locked && (
        <Transformer
          ref={trRef}
          rotateEnabled={false}
          keepRatio={false}
          borderStroke={SELECT_BORDER}
          anchorStroke={SELECT_BORDER}
          anchorFill="#ffffff"
          anchorSize={10}
          boundBoxFunc={(oldBox, newBox) => {
            if (newBox.width < 60 || newBox.height < 20) return oldBox
            return newBox
          }}
        />
      )}
    </>
  )
}
