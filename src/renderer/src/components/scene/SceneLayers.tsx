import type Konva from 'konva'
import { Shape } from 'react-konva'
import { songProgress } from '@shared/themes'
import { imgW, imgH } from './geometry'
import { useThemeArt, coverMatte } from './themeArt'
import { drawAtmosphere } from './themeAtmosphere'
import { drawCaption, drawFrame, drawProgress } from './themeShapes'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Line as SnapLineNode, Layer } from 'react-konva'
import {
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
  type NormRect,
  normToPixel,
  defaultLayerOrder
} from '@shared/layout'
import { beatPeriod } from '@shared/fx'
import { beatTimeAt } from '@shared/timeline'
import type { SnapLine, SnapRect } from '@shared/snap'
import type { SceneLayerName, SnapCtx, SceneLayersProps } from './types'
import { ExtraTextBox, TextNode } from './TextLayer'
import { BackgroundLayer } from './BackgroundLayer'
import { MainImageLayer } from './MainImageLayer'
import { OverlayLayer } from './OverlayLayer'
import { IntroOutroLayer } from './IntroOutroLayer'
import { VisualizerLayer } from './VisualizerLayer'

/** 四层场景（从下到上）：背景 → 主图 → 文本 → 可视化。预览与导出共用本组件。 */
export function SceneLayers(props: SceneLayersProps): React.JSX.Element {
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
    canvasSize,
    layers,
    barsHandleRef,
    frameTRef,
    analyzer,
    layerFxRef,
    audioLeadSec,
    mediaDurationSec,
    overlayElements,
    onOverlayRectChange,
    beatsAt
  } = props
  /** 变 BPM 蓄积拍数（缺省按本布局推导：分段常量积分——含分段节拍源/轨道关键帧）；
   * useMemo 稳定（预览由 App 传入（项目布局闭包）；导出缺省按本布局推导） */
  const beatsAtFn = useMemo(
    () => beatsAt ?? ((u: number): number => beatTimeAt(layout, u)),
    [layout, beatsAt]
  )
  const defaultCanvas = useMemo(() => ({ width: LOGICAL_WIDTH, height: LOGICAL_HEIGHT }), [])
  const canvas = canvasSize ?? defaultCanvas
  const { theme } = layout
  const art = useThemeArt(theme)
  const main = theme?.useArtwork
    ? (art?.whale ?? art?.sleeve ?? null)
    : (coverElement ?? art?.sleeve ?? null)
  const { rect, fillMode, fx } = layout.mainImage
  const needsMatte =
    theme &&
    theme.id !== 'ocean' &&
    theme.decoration > 0 &&
    main &&
    fx.mask === 'none' &&
    fillMode === 'contain' &&
    imgW(main) > 0 &&
    imgH(main) > 0 &&
    Math.abs(imgW(main) / imgH(main) - (rect.w * canvas.width) / (rect.h * canvas.height)) > 0.01
  const matte = useMemo(() => (needsMatte && main ? coverMatte(main) : null), [needsMatte, main])
  const atmosphereRef = useRef<Konva.Shape>(null)
  const frameRef = useRef<Konva.Shape>(null)
  const progressRef = useRef<Konva.Shape>(null)
  const spectrumSlot = useRef<((values: number[]) => void) | null>(null)
  useEffect(() => {
    if (!barsHandleRef) return
    barsHandleRef.current = (values) => {
      spectrumSlot.current?.(values)
      if (theme?.id === 'clock') frameRef.current?.setAttr('levels', values)
    }
    return () => {
      barsHandleRef.current = null
    }
  }, [barsHandleRef, theme?.id])
  useEffect(() => {
    frameRef.current?.setAttr('levels', bars)
  }, [bars])
  const paint = (
    pass: 'background' | 'frame' | 'progress' | 'caption'
  ): React.JSX.Element | null => {
    if (!theme) return null
    return (
      <Shape
        name={'theme-' + pass}
        listening={false}
        perfectDrawEnabled={false}
        ref={
          pass === 'background'
            ? atmosphereRef
            : pass === 'frame'
              ? frameRef
              : pass === 'progress'
                ? progressRef
                : undefined
        }
        sceneFunc={(context, node) => {
          const c = context._context
          const seconds = (node.getAttr('seconds') ?? 0) * theme.speed
          const p = songProgress(
            node.getAttr('audioTime') ?? 0,
            mediaDurationSec ?? 0,
            layout.export.fps,
            audioLeadSec ?? 0
          )
          c.save()
          c.scale(canvas.width / 1920, canvas.height / 1080)
          switch (pass) {
            case 'background':
              drawAtmosphere(c, theme, seconds, p, layout)
              break
            case 'frame':
              drawFrame(c, layout, theme, seconds, node.getAttr('levels') ?? bars, matte)
              break
            case 'caption':
              drawCaption(c, layout, theme)
              break
            case 'progress':
              drawProgress(c, theme, p)
              break
          }
          c.restore()
        }}
      />
    )
  }
  const show = (name: SceneLayerName): boolean => !layers || layers.includes(name)
  // 吸附上下文（0.9.0）：目标集（排除自身由拖动组负责）+ 开关；引导线 state 驱动 SnapGuidesLayer
  const [snapGuides, setSnapGuides] = useState<SnapLine[]>([])
  const snapCtxRef = useRef<SnapCtx>({ enabled: true, targets: [], setGuides: () => undefined })
  useEffect(() => {
    const cw = canvas
    const hiddenIds = new Set((layout.layers ?? []).filter((l) => l.hidden).map((l) => l.id))
    const targets: SnapRect[] = []
    const push = (id: string, r: NormRect): void => {
      if (hiddenIds.has(id)) return
      targets.push(normToPixel(r, cw))
    }
    push('main', layout.mainImage.rect)
    push('songTitle', layout.texts.songTitle.rect)
    push('artist', layout.texts.artist.rect)
    for (const [tid, tcfg] of Object.entries(layout.texts.extraTexts ?? {}))
      push('text:' + tid, tcfg.rect)
    push('visualizer', layout.visualizer.rect)
    for (const o of layout.overlayLayers ?? []) push('overlay:' + o.id, o.rect)
    snapCtxRef.current = {
      enabled: layout.editor.snapEnabled,
      targets,
      setGuides: setSnapGuides
    }
  }, [layout, canvas])
  // 非可视化动效每帧分发：SceneLayers 统一注册外部 layerFxRef，
  // 各子层（背景/主图/文本/片头片尾）写入自己的 slot（getter 惰性读取不回退重绘）。
  // 0.7.0：audioT = 音频时间轴（导出 lead>0 时由 setFrame 传入；预览缺省 = t）。
  const bgFxSlot = useRef<((t: number, audioT: number) => void) | null>(null)
  const imgFxSlot = useRef<((t: number, audioT: number) => void) | null>(null)
  const titleFxSlot = useRef<((t: number) => void) | null>(null)
  const artistFxSlot = useRef<((t: number) => void) | null>(null)
  const introFxSlot = useRef<((t: number, audioT: number) => void) | null>(null)
  // 附加层动效槽注册表（0.8.0）：OverlayLayer 自持 ref 对象，经 effect 注册/注销
  const overlaySlotsRef = useRef(
    new Map<string, { current: ((t: number, audioT: number) => void) | null }>()
  )
  // 1.1.1 自定义文本框入场槽：子组件持 ref + effect 注册/注销（渲染期不读 map——满足 react-hooks/refs）
  const textSlotsRef = useRef<Map<string, { current: ((t: number) => void) | null }>>(new Map())
  useEffect(() => {
    if (!layerFxRef) return
    layerFxRef.current = (t: number, audioT?: number) => {
      const at = audioT ?? t
      atmosphereRef.current?.setAttrs({ seconds: t, audioTime: at })
      frameRef.current?.setAttr('seconds', t)
      progressRef.current?.setAttr('audioTime', at)
      bgFxSlot.current?.(t, at)
      imgFxSlot.current?.(t, at)
      titleFxSlot.current?.(t)
      artistFxSlot.current?.(t)
      textSlotsRef.current.forEach((slot) => slot.current?.(t))
      introFxSlot.current?.(t, at)
      overlaySlotsRef.current.forEach((slot) => slot.current?.(t, at))
    }
    return () => {
      layerFxRef.current = null
    }
  }, [layerFxRef])

  // 0.9.0：按图层顺序渲染（layers 数组序；null = 默认序：背景→主图→附加层→歌名→作者→可视化）；
  // hidden 不渲染、locked 画布禁选禁拖（预览/导出同一渲染代码 → 同源）；fx 特效层永远最后（置顶）
  const layerItems: { id: string; hidden: boolean; locked: boolean }[] =
    layout.layers ??
    defaultLayerOrder(
      (layout.overlayLayers ?? []).map((o) => 'overlay:' + o.id),
      Object.keys(layout.texts.extraTexts ?? {}).map((id) => 'text:' + id)
    ).map((id) => ({
      id,
      hidden: false,
      locked: false
    }))
  const elemName = (id: string): SceneLayerName =>
    id.startsWith('overlay:') ? 'overlay' : id.startsWith('text:') ? 'text' : (id as SceneLayerName)
  return (
    <>
      {layerItems.map((item) => {
        if (item.hidden) {
          if (item.id === 'visualizer' && theme?.progress && show('visualizer'))
            return (
              <Layer key="progress" name="theme-progress" listening={false}>
                {paint('progress')}
              </Layer>
            )
          return null
        }
        if (!show(elemName(item.id))) return null
        switch (item.id) {
          case 'background':
            return (
              <Layer key={item.id} name="background" listening={false}>
                <BackgroundLayer
                  layout={layout}
                  coverElement={coverElement}
                  bgElement={
                    layout.background.imageSource === 'theme' && theme
                      ? (art?.plate ?? null)
                      : bgElement
                  }
                  analyzer={analyzer}
                  canvas={canvas}
                  layerFxSlotRef={bgFxSlot}
                />
                {paint('background')}
              </Layer>
            )
          case 'main':
            return (
              <Layer key={item.id} name="main">
                {paint('frame')}
                <MainImageLayer
                  layout={layout}
                  coverElement={main}
                  canvas={canvas}
                  selectedId={selectedId}
                  locked={item.locked}
                  snapCtxRef={snapCtxRef}
                  onSelect={onSelect}
                  onMainRectChange={onMainRectChange}
                  layerFxSlotRef={imgFxSlot}
                  beatsAt={beatsAtFn}
                />
              </Layer>
            )
          case 'songTitle':
          case 'artist': {
            const kind = item.id
            return (
              <Layer key={item.id} name={kind}>
                {kind === 'songTitle' && paint('caption')}
                <TextNode
                  kind={kind}
                  cfg={kind === 'songTitle' ? layout.texts.songTitle : layout.texts.artist}
                  canvas={canvas}
                  selected={selectedId === kind}
                  locked={item.locked}
                  snapCtxRef={snapCtxRef}
                  onSelect={onSelect}
                  onRectChange={(rect) => onTextRectChange(kind, rect)}
                  textFxSlotRef={kind === 'songTitle' ? titleFxSlot : artistFxSlot}
                />
              </Layer>
            )
          }
          case 'visualizer':
            return (
              <Layer key={item.id} name="visualizer">
                {paint('progress')}
                <VisualizerLayer
                  theme={theme}
                  config={layout.visualizer}
                  bars={bars}
                  canvas={canvas}
                  selected={selectedId === 'visualizer'}
                  locked={item.locked}
                  snapCtxRef={snapCtxRef}
                  onSelect={onSelect}
                  onRectChange={onVisualizerRectChange}
                  barsHandleRef={spectrumSlot}
                  frameTRef={frameTRef}
                />
              </Layer>
            )
          default: {
            if (typeof item.id !== 'string') return null
            if (item.id.startsWith('text:')) {
              // 1.1.1 自定义文本框：与歌曲名/作者同渲染（TextNode）+ 同选中/拖动/入场动画；
              // slot 由 ExtraTextBox 自持（渲染期零 ref 读取——react-hooks/refs）
              const tid = item.id.slice('text:'.length)
              const tcfg = (layout.texts.extraTexts ?? {})[tid]
              if (!tcfg) return null
              return (
                <Layer key={item.id} name="text">
                  <ExtraTextBox
                    tid={tid}
                    cfg={tcfg}
                    canvas={canvas}
                    selected={selectedId === 'text:' + tid}
                    locked={item.locked}
                    snapCtxRef={snapCtxRef}
                    onSelect={onSelect}
                    onRectChange={(rect) => onExtraTextRectChange?.(tid, rect)}
                    textSlotsRef={textSlotsRef}
                  />
                </Layer>
              )
            }
            if (!item.id.startsWith('overlay:')) return null
            const o = (layout.overlayLayers ?? []).find((x) => 'overlay:' + x.id === item.id)
            if (!o) return null
            return (
              <Layer key={item.id} name="overlay">
                <OverlayLayer
                  cfg={o}
                  imageElement={overlayElements?.[o.id] ?? null}
                  canvas={canvas}
                  selected={selectedId === 'overlay:' + o.id}
                  locked={item.locked}
                  snapCtxRef={snapCtxRef}
                  onSelect={onSelect}
                  onRectChange={(rect) => onOverlayRectChange?.(o.id, rect)}
                  slotRegistryRef={overlaySlotsRef}
                  beatPulse={layout.beat.pulse}
                  beatPeriodSec={beatPeriod(
                    layout.visualizer.bpm,
                    layout.visualizer.beatIntervalSec
                  )}
                  beatsAt={beatsAtFn}
                  beatLeadSec={layout.visualizer.beatLeadSec ?? 0}
                />
              </Layer>
            )
          }
        }
      })}
      {snapGuides.length > 0 && (
        <Layer key="snap-guides" name="snap-guides" listening={false}>
          {snapGuides.map((l, i) => (
            <SnapLineNode
              key={i}
              points={
                l.axis === 'v' ? [l.pos, 0, l.pos, canvas.height] : [0, l.pos, canvas.width, l.pos]
              }
              stroke="#ff5f9e"
              strokeWidth={1}
              dash={[6, 4]}
              listening={false}
            />
          ))}
        </Layer>
      )}
      {show('fx') && (
        <Layer key="fx" name="fx" listening={false}>
          <IntroOutroLayer
            layout={layout}
            canvas={canvas}
            mediaDurationSec={mediaDurationSec}
            leadSec={audioLeadSec}
            fxSlotRef={introFxSlot}
          />
        </Layer>
      )}
    </>
  )
}
