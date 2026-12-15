import type Konva from 'konva'
import { useEffect, useRef } from 'react'
import { Group, Rect, Text as KonvaText } from 'react-konva'
import { type ProjectLayout, relToPixel, type CanvasSize } from '@shared/layout'
import { introOutroAlpha } from '@shared/fx'
import { textFontStack } from './geometry'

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
  /** 前导留白秒（0.7.0，仅导出侧）：总轴 = 音频轴 + leadSec */
  leadSec?: number
  /** 每帧更新槽（SceneLayers 分发 frame(t, audioT)） */
  fxSlotRef?: { current: ((t: number, audioT: number) => void) | null }
}): React.JSX.Element {
  const blackRef = useRef<Konva.Rect>(null)
  const tcGroupRef = useRef<Konva.Group>(null)

  useEffect(() => {
    if (!fxSlotRef) return
    fxSlotRef.current = (t: number): void => {
      const a = introOutroAlpha(t, mediaDurationSec ?? 0, layout.introOutro, leadSec ?? 0)
      const black = blackRef.current
      if (black) {
        const opacity = Math.min(1, Math.max(a.intro, a.outro))
        if (Math.abs(black.opacity() - opacity) > 0.001) black.opacity(opacity)
      }
      const tc = tcGroupRef.current
      if (tc) {
        if (Math.abs(tc.opacity() - a.titleCard) > 0.001) tc.opacity(a.titleCard)
      }
      ;(black ?? tc)?.getLayer()?.batchDraw()
    }
    return () => {
      fxSlotRef.current = null
    }
  }, [fxSlotRef, layout.introOutro, mediaDurationSec, leadSec])

  const title = layout.texts.songTitle
  const artist = layout.texts.artist
  const tcW = canvas.width * 0.72
  const tcX = (canvas.width - tcW) / 2
  const titleStyle = title.style
  const artistStyle = artist.style

  return (
    <>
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
      <Group ref={tcGroupRef} opacity={0} listening={false}>
        <KonvaText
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
    </>
  )
}
