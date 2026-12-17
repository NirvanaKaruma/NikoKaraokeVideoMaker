import { drawCoverFx } from './coverFx'
import type Konva from 'konva'
import { useEffect, useRef } from 'react'
import {
  Shape,
  Circle,
  Group,
  Image as KonvaImage,
  Line as KonvaLine,
  Rect,
  Text as KonvaText,
  Transformer
} from 'react-konva'
import type { KonvaEventObject } from 'konva/lib/Node'
import {
  type NormRect,
  normToPixel,
  pixelToNorm,
  type CanvasSize,
  type ImageFxConfig,
  type MainImageConfig,
  type OverlayEntryConfig,
  type PixelRect
} from '@shared/layout'
import { beatEnvelope, beatEnvelopeCurve, bounceIn, easeOutCubic, entryProgress } from '@shared/fx'
import { useLocale } from '../../hooks/useLocale'
import type { CanvasImageElement } from '../../hooks/useProject'
import type { SnapCtx } from './types'
import { snapDragNode, imgW, imgH, clampPos, SELECT_BORDER } from './geometry'

/** 五角星顶点（中心锚定 0,0；外径 R、内径 r） */
function starPoints(R: number, r: number, n = 5): number[] {
  const pts: number[] = []
  for (let i = 0; i < n * 2; i++) {
    const rad = i % 2 === 0 ? R : r
    const a = (Math.PI * i) / n - Math.PI / 2
    pts.push(Math.cos(a) * rad, Math.sin(a) * rad)
  }
  return pts
}

/** 共享图片动效内容（0.8.0 提取）：中心锚定图像（按 fillMode 落位）+ mask 裁剪 + 描边 + 整体透明度 +
 * 命令式动效槽（呼吸/微旋转/发光脉冲/手动节拍 kick——音频轴 audioT 驱动，默认全关）。
 * MainImageLayer 与附加层共用同一实现（核心约束 A：预览/导出同源渲染）。 */
function SharedImageFxLayer({
  floatSpeed = 0,
  imageElement,
  px,
  canvas,
  fillMode,
  fx,
  opacity,
  beatPulse,
  beatPeriodSec,
  beatsAt,
  beatLeadSec,
  entry,
  layerFxSlotRef
}: {
  floatSpeed?: number
  imageElement: CanvasImageElement | null
  /** 归一化矩形换算后的像素矩形（外层 Group 坐标系；内容以 rect 中心锚定） */
  px: PixelRect
  canvas: CanvasSize
  fillMode: MainImageConfig['fillMode']
  fx: ImageFxConfig
  /** 整体不透明度 0–1（附加层用；主图恒 1） */
  opacity: number
  /** 手动节拍 kick 强度（layout.beat.pulse） */
  beatPulse: number
  /** 手动节拍周期秒（null=节拍关） */
  beatPeriodSec: number | null
  /** 变 BPM 蓄积拍数（可选：跨段变速节拍相位连续；缺省回退 beatEnvelope） */
  beatsAt?: ((t: number) => number) | null
  /** 1.2.0 节拍起点偏移秒（拍包络用 tb，跳过前奏空白） */
  beatLeadSec: number
  /** 入场动画（0.8.0 附加层专用：fade/slide/bounce；主图不传 = 无） */
  entry?: OverlayEntryConfig | null
  /** 每帧动效槽（SceneLayers 分发 frame(t, audioT)） */
  layerFxSlotRef?: { current: ((t: number, audioT: number) => void) | null }
}): React.JSX.Element {
  const fxGroupRef = useRef<Konva.Group>(null)
  const trimRef = useRef<Konva.Shape>(null)
  const imgRef = useRef<Konva.Image>(null)

  // 图片（中心锚定：fxGroup 位于 rect 中心，图片以自身中心为原点，缩放/旋转绕中心）
  let imageNode: React.JSX.Element | null = null
  let dw = 0
  let dh = 0
  if (imageElement) {
    const iw = imgW(imageElement)
    const ih = imgH(imageElement)
    if (iw > 0 && ih > 0) {
      if (fillMode === 'stretch') {
        dw = px.w
        dh = px.h
        imageNode = (
          <KonvaImage
            ref={imgRef}
            image={imageElement}
            x={-px.w / 2}
            y={-px.h / 2}
            width={px.w}
            height={px.h}
            listening={false}
          />
        )
      } else {
        const s =
          fillMode === 'contain' ? Math.min(px.w / iw, px.h / ih) : Math.max(px.w / iw, px.h / ih)
        dw = iw * s
        dh = ih * s
        imageNode = (
          <KonvaImage
            ref={imgRef}
            image={imageElement}
            x={-dw / 2}
            y={-dh / 2}
            width={dw}
            height={dh}
            listening={false}
          />
        )
      }
    }
  }

  // 形状遮罩（React 静态驱动；随图像中心 0,0）：none=无 / circle=圆 / star=五角星
  const mR = Math.min(dw, dh) / 2
  const clipFn = (ctx: Konva.Context): void => {
    if (fx.mask === 'circle') {
      ctx.arc(0, 0, Math.max(1, mR), 0, Math.PI * 2)
    } else if (fx.mask === 'star') {
      const pts = starPoints(mR, mR * 0.4)
      ctx.moveTo(pts[0], pts[1])
      for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1])
    }
  }

  // 边框装饰（React 静态驱动；围绕遮罩形状描边；0=关）
  const borderW = fx.border > 0 ? Math.max(1, fx.border * canvas.height) : 0
  let borderNode: React.JSX.Element | null = null
  if (borderW > 0 && dw > 0 && dh > 0) {
    const stroke = { stroke: fx.borderColor, strokeWidth: borderW, listening: false }
    if (fx.mask === 'circle') {
      borderNode = <Circle x={0} y={0} radius={Math.max(1, mR)} {...stroke} />
    } else if (fx.mask === 'star') {
      borderNode = <KonvaLine points={starPoints(mR, mR * 0.4)} closed {...stroke} />
    } else {
      borderNode = (
        <Rect x={-dw / 2} y={-dh / 2} width={dw} height={dh} cornerRadius={borderW} {...stroke} />
      )
    }
  }

  // 每帧动效：呼吸缩放 + 微旋转 + 发光脉冲（shadowBlur 动画；默认全部关闭时复位）
  useEffect(() => {
    if (!layerFxSlotRef) return
    layerFxSlotRef.current = (tt: number, audioT: number): void => {
      const fg = fxGroupRef.current
      if (!fg) return
      const twoPi = Math.PI * 2
      // 呼吸：±强度×4% 缩放；周期 breathePeriod 秒
      const breatheS =
        fx.breathe > 0
          ? 1 +
            fx.breathe * 0.04 * (0.5 + 0.5 * Math.sin((twoPi * tt) / Math.max(1, fx.breathePeriod)))
          : 1
      // 微旋转：±rotateDeg° 慢速往复（16s 周期）
      const rotDeg = fx.rotateDeg > 0 ? fx.rotateDeg * Math.sin((twoPi * tt) / 16) : 0
      // 手动节拍 Kick 缩放（beat 起点微弹）——音频驱动 → 音频时间轴（前导期间无 kick）
      // 1.2.0：拍包络用 tb（跳前奏空白）
      const tb = Math.max(0, audioT - (beatLeadSec ?? 0))
      const env =
        beatPeriodSec != null
          ? beatsAt
            ? beatEnvelopeCurve(tb, beatPeriodSec, 0.18, (u: number) => beatsAt(Math.max(0, u)))
            : beatEnvelope(tb, beatPeriodSec)
          : 0
      const kick = env * beatPulse * 0.04
      fg.scale({ x: breatheS + kick, y: breatheS + kick })
      fg.rotation(
        rotDeg + (fx.spin ?? 0) * 6 * tt + (floatSpeed ? Math.sin(tt * floatSpeed * 0.5) * 1.25 : 0)
      )
      if (!entry)
        fg.y(px.h / 2 + (floatSpeed ? Math.sin(tt * floatSpeed * 0.77) * px.h * 0.024 : 0))
      if (trimRef.current) {
        const beat = beatPeriodSec ? (beatsAt ? beatsAt(tb) : tb / beatPeriodSec) : tt / 1.35
        trimRef.current.setAttrs({ clock: tt, beat })
      }
      // 发光脉冲：shadowBlur 0→强度×60px（2.4s 周期）；无脉冲时关阴影
      const glow =
        fx.glowPulse > 0 ? fx.glowPulse * 60 * (0.5 + 0.5 * Math.sin((twoPi * tt) / 2.4)) : 0
      // 发光载体=图片节点（Konva Group 运行时不支持 shadow；图片=Shape）。
      // 注意：mask≠none 时图像被裁剪组包住，辉光会被裁剪（组合场景较少见，先接受）。
      const img = imgRef.current
      if (img) {
        img.shadowColor('#ffffff')
        img.shadowBlur(glow)
        img.shadowOpacity(glow > 0 ? 0.75 : 0)
        img.shadowOffset({ x: 0, y: 0 })
      }
      // 入场动画（0.8.0 附加层）：fade/slide/bounce——语义同文本入场（确定性时间函数）；
      // 完成后复位最终态（opacity 基准 + 中心基准），防止残留半透明/位移
      if (entry && entry.type !== 'none') {
        const p = entryProgress(tt, entry.delaySec, entry.durationSec)
        const e = easeOutCubic(p)
        if (p >= 1) {
          fg.opacity(opacity)
          fg.x(px.w / 2)
          fg.y(px.h / 2)
        } else {
          switch (entry.type) {
            case 'fade':
              fg.opacity(opacity * e)
              break
            case 'slide':
              fg.opacity(opacity * Math.min(1, p * 1.5))
              fg.x(px.w / 2 + (1 - e) * px.w * 0.6)
              break
            case 'bounce':
              fg.opacity(opacity * Math.min(1, p * 2))
              fg.y(px.h / 2 - (1 - bounceIn(p)) * px.h * 0.45 + 6 * (1 - p))
              break
            default:
              break
          }
        }
      } else if (fg.opacity() !== opacity) {
        fg.opacity(opacity)
      }
      fg.getLayer()?.batchDraw()
    }
    return () => {
      layerFxSlotRef.current = null
    }
  }, [
    layerFxSlotRef,
    floatSpeed,
    imageElement,
    px.w,
    px.h,
    beatsAt,
    fx.breathe,
    fx.breathePeriod,
    fx.rotateDeg,
    fx.spin,
    fx.glowPulse,
    beatPulse,
    beatPeriodSec,
    beatLeadSec,
    entry,
    opacity
  ])

  return (
    <Group ref={fxGroupRef} name="img-kick" x={px.w / 2} y={px.h / 2} opacity={opacity}>
      <Group clipFunc={fx.mask === 'none' ? undefined : clipFn}>{imageNode}</Group>
      {borderNode}
      {dw > 0 &&
        dh > 0 &&
        ((fx.neon ?? 0) > 0 || (fx.chase ?? 0) > 0 || (fx.shockwave ?? 0) > 0) && (
          <Shape
            ref={trimRef}
            listening={false}
            perfectDrawEnabled={false}
            sceneFunc={(context, shape) => {
              const rect = fillMode === 'cover' && fx.mask === 'none'
              drawCoverFx(
                context._context,
                fx,
                rect ? px.w : dw,
                rect ? px.h : dh,
                canvas.height,
                fx.mask === 'star' ? starPoints(mR, mR * 0.4) : [],
                shape.getAttr('clock') ?? 0,
                shape.getAttr('beat') ?? 0,
                fillMode === 'cover'
              )
            }}
          />
        )}
    </Group>
  )
}

/** 共享图片层（0.8.0 提取，主图与附加层复用——同一实现=预览/导出同源）：
 * 外层可拖拽 Group（拖动/等比缩放/边界 clamp）+ Transformer 选中 + 无图占位提示 +
 * SharedImageFxLayer 内容。 */
export function SharedImageLayer({
  chamfer,
  floatSpeed,
  imageElement,
  rect,
  fillMode,
  fx,
  opacity,
  beatPulse,
  beatPeriodSec,
  beatsAt,
  beatLeadSec,
  entry,
  selected,
  locked,
  snapCtxRef,
  onSelect,
  onRectChange,
  canvas,
  layerFxSlotRef,
  placeholderLabelKey
}: {
  chamfer?: boolean
  floatSpeed?: number
  imageElement: CanvasImageElement | null
  rect: NormRect
  fillMode: MainImageConfig['fillMode']
  fx: ImageFxConfig
  opacity: number
  beatPulse: number
  beatPeriodSec: number | null
  /** 变 BPM 蓄积拍数（可选：跨段变速节拍相位连续） */
  beatsAt?: ((t: number) => number) | null
  /** 1.2.0 节拍起点偏移秒（拍包络用 tb） */
  beatLeadSec: number
  /** 入场动画（附加层专用；主图不传 = 无） */
  entry?: OverlayEntryConfig | null
  selected: boolean
  /** 0.9.0 画布锁定：不可选中/拖动/缩放（参数面板仍可调） */
  locked?: boolean
  /** 0.9.0 吸附上下文（SceneLayers 提供） */
  snapCtxRef?: { current: SnapCtx }
  onSelect: () => void
  onRectChange: (rect: NormRect) => void
  canvas: CanvasSize
  layerFxSlotRef?: { current: ((t: number, audioT: number) => void) | null }
  /** 无图占位提示文案 key（主图=拖入封面；附加层=添加图像） */
  placeholderLabelKey: string
}): React.JSX.Element {
  const { t } = useLocale()
  const groupRef = useRef<Konva.Group>(null)
  const trRef = useRef<Konva.Transformer>(null)
  const px = normToPixel(rect, canvas)
  const isCover = fillMode === 'cover'

  useEffect(() => {
    const tr = trRef.current
    const node = groupRef.current
    if (tr && node && selected && !locked) {
      tr.nodes([node])
      tr.getLayer()?.batchDraw()
    }
  }, [selected, locked, imageElement, fillMode])

  const commitFromGroup = (node: Konva.Group): void => {
    const r = {
      x: node.x(),
      y: node.y(),
      w: node.width() * node.scaleX(),
      h: node.height() * node.scaleY()
    }
    onRectChange(pixelToNorm(r, canvas))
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
          if (!locked) onSelect()
        }}
        onTap={() => {
          if (!locked) onSelect()
        }}
        onDragStart={() => {
          if (!locked) onSelect()
        }}
        onDragMove={(e: KonvaEventObject<DragEvent>) =>
          snapDragNode(e.target as Konva.Group, snapCtxRef?.current ?? null, canvas)
        }
        onDragEnd={(e: KonvaEventObject<DragEvent>) => {
          snapCtxRef?.current?.setGuides([])
          commitFromGroup(e.target as Konva.Group)
        }}
        onTransformEnd={(e: KonvaEventObject<Event>) => {
          const node = e.target as Konva.Group
          const sx = node.scaleX()
          const sy = node.scaleY()
          node.scale({ x: 1, y: 1 })
          node.width(node.width() * sx)
          node.height(node.height() * sy)
          commitFromGroup(node)
        }}
        dragBoundFunc={(pos) => {
          const node = groupRef.current
          if (!node) return pos
          return clampPos(pos, node.width() * node.scaleX(), node.height() * node.scaleY(), canvas)
        }}
        clipFunc={
          chamfer
            ? (c) => {
                const d = Math.min(px.w, px.h) * 0.088
                c.moveTo(d, 0)
                c.lineTo(px.w, 0)
                c.lineTo(px.w, px.h - d)
                c.lineTo(px.w - d, px.h)
                c.lineTo(0, px.h)
                c.lineTo(0, d)
                c.closePath()
              }
            : undefined
        }
        clipX={isCover ? 0 : undefined}
        clipY={isCover ? 0 : undefined}
        clipWidth={isCover ? px.w : undefined}
        clipHeight={isCover ? px.h : undefined}
      >
        {/* 透明命中区：让整个矩形（含透明留白）都可拖动/选中 */}
        <Rect width={px.w} height={px.h} fill="rgba(0,0,0,0.01)" />
        {imageElement ? (
          <SharedImageFxLayer
            floatSpeed={floatSpeed}
            imageElement={imageElement}
            px={px}
            canvas={canvas}
            fillMode={fillMode}
            fx={fx}
            opacity={opacity}
            beatPulse={beatPulse}
            beatPeriodSec={beatPeriodSec}
            beatsAt={beatsAt}
            beatLeadSec={beatLeadSec}
            entry={entry}
            layerFxSlotRef={layerFxSlotRef}
          />
        ) : (
          <>
            <Rect
              width={px.w}
              height={px.h}
              stroke="#5a5f6a"
              strokeWidth={2}
              dash={[12, 8]}
              cornerRadius={10}
              listening={false}
            />
            <KonvaText
              text={t(placeholderLabelKey)}
              x={0}
              y={px.h / 2 - 26}
              width={px.w}
              fontSize={44}
              fill="#7a808d"
              align="center"
              listening={false}
            />
          </>
        )}
      </Group>
      {selected && !locked && imageElement && (
        <Transformer
          ref={trRef}
          keepRatio
          rotateEnabled={false}
          borderStroke={SELECT_BORDER}
          anchorStroke={SELECT_BORDER}
          anchorFill="#ffffff"
          anchorSize={12}
          boundBoxFunc={(oldBox, newBox) => {
            if (newBox.width < 60 || newBox.height < 60) return oldBox
            if (
              newBox.x < 0 ||
              newBox.y < 0 ||
              newBox.x + newBox.width > canvas.width ||
              newBox.y + newBox.height > canvas.height
            ) {
              return oldBox
            }
            return newBox
          }}
        />
      )}
    </>
  )
}
