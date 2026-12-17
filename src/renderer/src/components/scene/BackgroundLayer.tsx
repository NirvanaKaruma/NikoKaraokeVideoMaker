import type Konva from 'konva'
import { useEffect, useMemo, useRef } from 'react'
import { Group, Image as KonvaImage, Rect } from 'react-konva'
import { Blur } from 'konva/lib/filters/Blur'
import type { ProjectLayout, CanvasSize } from '@shared/layout'
import { bandEnergySmoothed, kenBurns, type BandEnergies } from '@shared/fx'
import { bandEnergiesAt, type SpectrumAnalyzer } from '@shared/spectrum'
import type { CanvasImageElement } from '../../hooks/useProject'
import { imgW, imgH } from './geometry'

/** 背景动效种子（确定性；Ken Burns 随时间推进） */
const SEED_BG_FX = 987654321

/** 背景层：背景色（透明图合成基底）+ 封面铺满 + 高斯模糊 + 压暗遮罩（0.5.0：Ken Burns + bass 呼吸）。
 * 动效走命令式每帧更新（layerFxSlot）：Ken Burns 应用于缓存组变换（不触发重缓存），
 * 呼吸用组外叠色 Rect（仅改 opacity，廉价且预览/导出同源）。 */
export function BackgroundLayer({
  layout,
  coverElement,
  bgElement,
  analyzer,
  canvas,
  layerFxSlotRef
}: {
  layout: ProjectLayout
  coverElement: CanvasImageElement | null
  bgElement: CanvasImageElement | null
  /** 共享频谱分析器（0.5.0：bass 呼吸等按 t 采样） */
  analyzer?: SpectrumAnalyzer | null
  canvas: CanvasSize
  /** 每帧动效更新槽（SceneLayers 分发 frame(t, audioT)）；命名以 Ref 结尾（react-hooks 规范） */
  layerFxSlotRef?: { current: ((t: number, audioT: number) => void) | null }
}): React.JSX.Element {
  const background = layout.background
  const bgRef = useRef<Konva.Group>(null)
  const breatheBrightRef = useRef<Konva.Rect>(null)
  const breatheHueRef = useRef<Konva.Rect>(null)
  /** 半分辨率缓存：模糊是低频效果，0.5 倍像素比视觉几乎无差、性能约 4 倍（模糊半径同步缩放） */
  const CACHE_RATIO = 0.5
  const blurRadius = (background.blur / 100) * 60 * CACHE_RATIO
  const showBlur = background.blur > 0
  /**
   * filters 数组必须 useMemo：Konva setter（filters/blurRadius）每次调用都会置
   * _filterUpToDate=false → 下帧 drawScene 重滤（getImageData/putImageData 全缓存像素）。
   * 导出期间 App 每帧 setState → 本组件每帧重渲染 → 若直接传 [Blur] 每帧重建数组 → react-konva
   * 每帧重设 filters → 每帧全量重滤（1080p 35ms/4K 120ms——P1a 逐层计量定位）。固定身份即一次缓存。
   */
  const blurFilters = useMemo(() => (showBlur ? [Blur] : []), [showBlur])
  const blurRadiusMemo = useMemo(() => blurRadius, [blurRadius])

  // 图片来源：自定义（用户额外上传）优先，否则封面图
  const isPlate = background.imageSource === 'theme'
  const sourceImage = isPlate
    ? bgElement
    : background.imageSource === 'custom' && bgElement
      ? bgElement
      : coverElement

  // 背景专用半分辨率画布副本：Konva 缓存会污染共享图片元素的纹理（主图会被画成背景缓存内容），
  // 因此背景永远使用自己的私有副本，主图继续用原始图片（性能与正确性兼得）
  const bgSource = useMemo(() => {
    if (!sourceImage) return null
    if (isPlate) return sourceImage
    const iw = imgW(sourceImage)
    const ih = imgH(sourceImage)
    if (iw === 0 || ih === 0) return null
    const c = document.createElement('canvas')
    c.width = Math.max(1, Math.round(iw * 0.5))
    c.height = Math.max(1, Math.round(ih * 0.5))
    const ctx = c.getContext('2d')
    if (ctx) ctx.drawImage(sourceImage, 0, 0, c.width, c.height)
    return c
  }, [sourceImage, isPlate])

  let cover: React.JSX.Element | null = null
  if (background.useImage && bgSource) {
    const iw = bgSource.width
    const ih = bgSource.height
    if (iw > 0 && ih > 0) {
      const s = Math.max(canvas.width / iw, canvas.height / ih)
      cover = (
        <KonvaImage
          image={bgSource}
          x={(canvas.width - iw * s) / 2}
          y={(canvas.height - ih * s) / 2}
          width={iw * s}
          height={ih * s}
          listening={false}
        />
      )
    }
  }

  // 透明图先与背景色合成（rect+image 同组），整组缓存后统一模糊
  useEffect(() => {
    const node = bgRef.current
    if (node) {
      if (isPlate && !showBlur) node.clearCache()
      else node.cache({ pixelRatio: CACHE_RATIO })
      node.getLayer()?.batchDraw()
    }
  }, [
    isPlate,
    showBlur,
    background.useImage,
    background.color,
    background.blur,
    bgSource,
    canvas.width,
    canvas.height
  ])

  // 每帧动效：Ken Burns（缓存组变换，中心锚定、无露边）+ bass 呼吸（brightness/hue 叠色 opacity）
  useEffect(() => {
    if (!layerFxSlotRef) return
    layerFxSlotRef.current = (t: number, audioT: number): void => {
      const g = bgRef.current
      const offsetVis = layout.visualizer.offsetMs / 1000
      const sample = (tt: number): BandEnergies =>
        bandEnergiesAt(
          analyzer!,
          tt + offsetVis,
          layout.visualizer.barCount,
          layout.visualizer.sensitivity
        )
      const tVis = t + offsetVis // Ken Burns 等连续运镜：wall 轴（前导期间不冻结）
      const aVis = audioT + offsetVis // bass 呼吸：音频驱动 → 音频轴 + 偏移
      // Ken Burns：仅在启用时施加变换；关闭时复位（防切开关后残留）
      if (background.fx.kenBurns > 0 && g) {
        const [s, dx, dy] = kenBurns(
          tVis,
          SEED_BG_FX,
          Math.max(1, background.fx.kenBurnsDuration),
          background.fx.kenBurns * 0.35
        )
        g.scale({ x: s, y: s })
        g.x((canvas.width - canvas.width * s) / 2 + dx * canvas.width)
        g.y((canvas.height - canvas.height * s) / 2 + dy * canvas.height)
      } else if (g && g.scaleX() !== 1) {
        g.scale({ x: 1, y: 1 })
        g.x(0)
        g.y(0)
      }
      // bass 呼吸：0–0.4s 窗口平滑（灯光随低音起伏）。
      // 呼吸未启用时跳过窗口采样（省 5×FFT/帧——曾导致播放中持续卡顿/GC 尖刺）
      const wantBreath = background.fx.bassBrightness > 0 || background.fx.bassHue > 0
      const bassV = wantBreath && analyzer ? bandEnergySmoothed(sample, aVis, 'bass', 0.4) : 0
      // 1.2.0：全屏节拍闪光已从「踩点脉冲」移除——统一归特效列表的踩点闪光/乐拍闪光
      // （自带强度控制与关键帧）；本层白闪叠色只保留 bass 呼吸职责
      const bright = breatheBrightRef.current
      if (bright) {
        const bv = Math.min(1, bassV * background.fx.bassBrightness * 1.4)
        bright.opacity(bv)
        // opacity≈0 时隐藏跳过全屏 fill（软件光栅化下每帧 ≤4 次全屏 fill 是背景层主成本）
        bright.visible(bv > 0.001)
      }
      const hue = breatheHueRef.current
      if (hue) {
        const hv = Math.min(0.7, bassV * background.fx.bassHue * 0.7)
        hue.opacity(hv)
        hue.visible(hv > 0.001)
      }
      g?.getLayer()?.batchDraw()
    }
    return () => {
      layerFxSlotRef.current = null
    }
  }, [
    layerFxSlotRef,
    layout,
    analyzer,
    canvas.width,
    canvas.height,
    background.fx.kenBurns,
    background.fx.kenBurnsDuration,
    background.fx.bassBrightness,
    background.fx.bassHue
  ])

  return (
    <>
      <Group ref={bgRef} filters={blurFilters} blurRadius={blurRadiusMemo}>
        <Rect
          x={0}
          y={0}
          width={canvas.width}
          height={canvas.height}
          fill={background.color}
          listening={false}
        />
        {cover}
      </Group>
      <Rect
        ref={breatheBrightRef}
        name="bg-pulse"
        x={0}
        y={0}
        width={canvas.width}
        height={canvas.height}
        fill="#ffffff"
        opacity={0}
        listening={false}
      />
      <Rect
        ref={breatheHueRef}
        x={0}
        y={0}
        width={canvas.width}
        height={canvas.height}
        fill="#ff8a3d"
        globalCompositeOperation="hue"
        opacity={0}
        listening={false}
      />
      {background.dimOpacity > 0 && (
        <Rect
          x={0}
          y={0}
          width={canvas.width}
          height={canvas.height}
          fill="#000000"
          opacity={background.dimOpacity}
          listening={false}
        />
      )}
    </>
  )
}
