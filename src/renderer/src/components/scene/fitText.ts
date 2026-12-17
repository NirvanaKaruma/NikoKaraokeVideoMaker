import { type TextLayerConfig, LOGICAL_HEIGHT, LOGICAL_WIDTH } from '@shared/layout'
import { textFontStack } from './geometry'

let measurer: CanvasRenderingContext2D | null = null
export function textWeight(style: TextLayerConfig['style']): string {
  return (
    [style.italic ? 'italic' : '', style.bold ? 'bold' : ''].filter(Boolean).join(' ') || 'normal'
  )
}

type Fit = { size: number; wrap: boolean; text: string; spacing: number }
const words = new Intl.Segmenter('ja', { granularity: 'word' })
const clusters = new Intl.Segmenter('ja', { granularity: 'grapheme' })

// Compare the two halves in font units. Keep punctuation next to its word and never
// split an emoji or an accent cluster when the input is one uninterrupted token.
export function balancedBreak(text: string, measure: (s: string) => number): string {
  const width = measure(text)
  function choose(segmenter: Intl.Segmenter): number {
    let best = Infinity,
      at = 0,
      used = 0
    for (const { index, segment } of segmenter.segment(text)) {
      if (
        index > 0 &&
        !/^[\s、。！？：；，…’”」』）】.,:;!?)]/.test(segment) &&
        !/[「『（【“‘(]/.test(text[index - 1])
      ) {
        const error = Math.abs(used - width / 2)
        if (error < best) {
          best = error
          at = index
        }
      }
      used += measure(segment)
    }
    return at
  }
  const at = choose(words) || choose(clusters)
  return at ? text.slice(0, at) + '\n' + text.slice(at) : text
}

/** Use logical units so that all resolutions get the same breaks. Only the displayed
 * string receives a soft break. The editor, project and template retain the source. */
export function fitText({ text, rect, style }: TextLayerConfig): Fit {
  const orig = style.fontSize
  const tracking = style.letterSpacing ?? 0
  if (!text || !style.autoFit) return { size: orig, wrap: false, text, spacing: tracking }
  const ctx = (measurer ??= document.createElement('canvas').getContext('2d')!)
  ctx.font = textWeight(style) + ' 100px ' + textFontStack(style.fontFamily)
  const width = (rect.w * LOGICAL_WIDTH * (style.italic ? 0.92 : 0.965)) / LOGICAL_HEIGHT
  const height = rect.h / (style.lineHeight || 1)
  let spacing = tracking
  const measure = (s: string): number =>
    ctx.measureText(s).width / 100 + Array.from(s).length * spacing
  const fit = (lines: string[]): number => {
    const units = lines.reduce((largest, line) => Math.max(largest, measure(line)), 0.01)
    return Math.min(orig, height / lines.length, width / units)
  }
  const lines = text.split('\n')
  let size = fit(lines)
  if (size < Math.min(orig, 0.039)) {
    spacing = Math.min(spacing, 0.055)
    size = fit(lines)
  }
  if (lines.length === 1 && size < Math.min(orig, 0.039) && height / 2 > size * 1.08) {
    const balanced = balancedBreak(text, measure)
    const two = fit(balanced.split('\n'))
    if (two > size * 1.08) return { size: two, wrap: true, text: balanced, spacing }
  }
  return { size, wrap: lines.length > 1, text, spacing }
}
