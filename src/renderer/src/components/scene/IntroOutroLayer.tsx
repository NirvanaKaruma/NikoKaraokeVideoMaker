import type Konva from 'konva'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { Group, Rect, Text as KonvaText } from 'react-konva'
import { type ProjectLayout, relToPixel, type CanvasSize } from '@shared/layout'
import { introOutroAlpha } from '@shared/fx'
import { textFontStack } from './geometry'

/** 标题可能换行，按实际排版高度缩进各自的区域，避免盖住署名。 */
function fitLine(text: Konva.Text, centerX: number, centerY: number, height: number): void {
  const scale = Math.min(1, height / Math.max(1, text.height()))
  text.scale({ x: scale, y: scale })
  text.position({
    x: centerX - (text.width() * scale) / 2,
    y: centerY - (text.height() * scale) / 2
  })
}

function cardTone(color: string): string {
  const rgb = parseInt(color.slice(1), 16)
  const y = (rgb >> 16) * 0.213 + ((rgb >> 8) & 255) * 0.715 + (rgb & 255) * 0.072
  return y < 115 ? '#ecedf4' : '#11131e'
}

/** 片头/片尾层（0.5.0）：黑场淡入/淡出 + 标题卡（复用歌名/作者样式居中）。
 * 时间函数纯确定性（introOutroAlpha）；由 fxSlot 逐帧驱动（预览/导出同源）。 */
export function IntroOutroLayer({
  layout,
  canvas,
  mediaDurationSec,
  leadSec,
  fxSlotRef
}: {
  layout: ProjectLayout
  canvas: CanvasSize
  /** 音频总时长秒（片尾时间轴用；无音频=0 → 片尾不生效） */
  mediaDurationSec?: number
  /** 前导留白秒：总轴 = 音频轴 + leadSec */
  leadSec?: number
  /** 每帧更新槽（SceneLayers 分发 frame(t, audioT)） */
  fxSlotRef?: { current: ((t: number, audioT: number) => void) | null }
}): React.JSX.Element {
  const blackRef = useRef<Konva.Rect>(null)
  const tcGroupRef = useRef<Konva.Group>(null)
  const backdropRef = useRef<Konva.Rect>(null)
  const standalone =
    layout.introOutro.finalComposite === true &&
    layout.introOutro.introTitleCard > 0 &&
    !!(layout.texts.songTitle.text.trim() || layout.texts.artist.text.trim())
  const titleRef = useRef<Konva.Text>(null)
  const artistRef = useRef<Konva.Text>(null)

  useLayoutEffect(() => {
    if (!standalone || !titleRef.current || !artistRef.current) return
    const { width, height } = canvas
    fitLine(
      titleRef.current,
      width / 2,
      height * (layout.texts.artist.text.trim() ? 0.415 : 0.5),
      height * 0.21
    )
    fitLine(
      artistRef.current,
      width / 2,
      height * (layout.texts.songTitle.text.trim() ? 0.613 : 0.5),
      height * 0.123
    )
  }, [standalone, canvas, layout.texts])

  useEffect(() => {
    if (!fxSlotRef) return
    fxSlotRef.current = (t: number): void => {
      const a = introOutroAlpha(
        t,
        mediaDurationSec ?? 0,
        layout.introOutro,
        leadSec ?? 0,
        layout.export.fps
      )
      const black = blackRef.current
      if (black) {
        const opacity = Math.min(1, Math.max(a.intro, a.outro))
        if (black.opacity() !== opacity) black.opacity(opacity)
      }
      const tc = tcGroupRef.current
      // 黑场直接淡入标题卡底色。退场时先隐字，再让底色淡出，避免短暂露出两份标题。
      const { introFade, introTitleCard } = layout.introOutro
      const exiting = t - (leadSec ?? 0) >= introFade + introTitleCard / 2
      const fade = standalone && exiting ? Math.max(0, 2 * a.titleCard - 1) : a.titleCard
      if (tc && tc.opacity() !== fade) tc.opacity(fade)
      backdropRef.current?.opacity(exiting ? Math.min(1, 2 * a.titleCard) : 1)
      ;(black ?? tc)?.getLayer()?.batchDraw()
    }
    return () => {
      fxSlotRef.current = null
    }
  }, [fxSlotRef, layout.introOutro, layout.export.fps, mediaDurationSec, leadSec, standalone])

  const title = layout.texts.songTitle
  const artist = layout.texts.artist
  const tcW = canvas.width * 0.72
  const tcX = (canvas.width - tcW) / 2
  const titleStyle = title.style
  const artistStyle = artist.style

  const blackLayer = (
    <Rect
      ref={blackRef}
      name="fx-black"
      x={0}
      y={0}
      width={canvas.width}
      height={canvas.height}
      fill="#000000"
      opacity={0}
      listening={false}
    />
  )
  return (
    <>
      {!standalone && blackLayer}
      {standalone && (
        <Rect
          ref={backdropRef}
          name="fx-title-background"
          width={canvas.width}
          height={canvas.height}
          opacity={0}
          fillLinearGradientStartPoint={{ x: 0, y: 0 }}
          fillLinearGradientEndPoint={{ x: 0, y: canvas.height }}
          fillLinearGradientColorStops={[
            0,
            '#38354f',
            0.31,
            cardTone(titleStyle.color),
            0.51,
            cardTone(titleStyle.color),
            0.56,
            cardTone(artistStyle.color),
            0.69,
            cardTone(artistStyle.color),
            1,
            '#212c3a'
          ]}
          listening={false}
        />
      )}
      <Group
        key={standalone ? 'standalone' : 'overlay'}
        ref={tcGroupRef}
        opacity={0}
        listening={false}
      >
        <KonvaText
          ref={titleRef}
          text={title.text}
          x={tcX}
          y={canvas.height * 0.34}
          width={tcW}
          align="center"
          wrap="word"
          fontFamily={textFontStack(titleStyle.fontFamily)}
          fontSize={relToPixel(titleStyle.fontSize * 1.7, canvas)}
          fontStyle={titleStyle.bold ? 'bold' : 'normal'}
          fill={titleStyle.color}
          stroke={titleStyle.strokeColor}
          strokeWidth={relToPixel(titleStyle.strokeWidth, canvas)}
          shadowEnabled={titleStyle.glowEnabled}
          shadowColor={titleStyle.glowColor}
          shadowBlur={relToPixel(titleStyle.glowBlur, canvas)}
          shadowOpacity={1}
          listening={false}
        />
        <KonvaText
          ref={artistRef}
          text={artist.text}
          x={tcX}
          y={canvas.height * 0.56}
          width={tcW}
          align="center"
          wrap="word"
          fontFamily={textFontStack(artistStyle.fontFamily)}
          fontSize={relToPixel(artistStyle.fontSize * 1.6, canvas)}
          fill={artistStyle.color}
          stroke={artistStyle.strokeColor}
          strokeWidth={relToPixel(artistStyle.strokeWidth, canvas)}
          shadowEnabled={artistStyle.glowEnabled}
          shadowColor={artistStyle.glowColor}
          shadowBlur={relToPixel(artistStyle.glowBlur, canvas)}
          shadowOpacity={1}
          listening={false}
        />
      </Group>
      {standalone && blackLayer}
    </>
  )
}
