import { describe, it, expect } from 'vitest'
import { DEFAULT_LAYOUT, hasDynamicFx } from './layout'
import { lyricOverlaps } from './lyrics'
import { lerpLayouts } from './timeline'
import {
  THEME_IDS,
  builtinTheme,
  captureTheme,
  colorTheme,
  installTheme,
  PALETTES,
  restoreTheme,
  songProgress
} from './themes'

describe('v1.4 主题与素材槽', () => {
  it.each(THEME_IDS)('%s 的四组配色可以独立保存、恢复，视觉组件在双行歌词区上方', (id) => {
    expect(PALETTES[id]).toHaveLength(4)
    const palettes = new Set<string>()
    for (let n = 0; n < 4; n++) {
      const preset = builtinTheme(id, n)
      const layout = installTheme(DEFAULT_LAYOUT, preset)
      expect(layout.theme?.variant).toBe(n)
      expect(restoreTheme(JSON.parse(JSON.stringify(layout.theme)))).toEqual(layout.theme)
      expect(hasDynamicFx(layout)).toBe(true)
      expect(lyricOverlaps(layout)).toEqual(new Set())
      expect(layout.lyricZone.height).toBe(0.36)
      expect(layout.visualizer.barCount).toBe(120)
      expect(captureTheme(layout)).toEqual(preset)
      palettes.add(layout.visualizer.colors.join())
      layout.visualizer.colors[0] = '#000000'
      expect(preset.visualizer.colors[0]).not.toBe('#000000')
    }
    expect(palettes.size).toBe(4)
  })
  it('个人模板不携带歌曲、外部素材、额外文本、节拍或时间轴', () => {
    const source = installTheme(DEFAULT_LAYOUT, builtinTheme('orbit'))
    source.texts.songTitle.text = 'private song'
    source.texts.artist.text = 'private artist'
    source.texts.extraTexts = { secret: { ...source.texts.artist, text: 'private notes' } }
    source.visualizer.bpm = 171
    source.visualizer.offsetMs = -74
    source.theme!.speed = 1.6
    source.theme!.reflection = 0.52
    source.mainImage.rect.x = 0.17
    const preset = colorTheme(captureTheme(source), 2)
    expect(JSON.stringify(preset)).not.toMatch(
      /private|timeline|offsetMs|bpm|extraTexts|audio|overlayLayers/
    )
    const target = structuredClone(DEFAULT_LAYOUT)
    target.audio.leadMs = 2010
    target.visualizer.bpm = 90
    target.visualizer.beatLeadSec = 2.5
    target.visualizer.offsetMs = 33
    target.texts.songTitle.text = '另一首歌'
    const next = installTheme(target, preset)
    expect(next.texts.songTitle.text).toBe('另一首歌')
    expect(next.visualizer).toMatchObject({ bpm: 90, beatLeadSec: 2.5, offsetMs: 33 })
    expect(next.theme).toMatchObject({ variant: 2, speed: 1.6, reflection: 0.52 })
    expect(next.mainImage.rect.x).toBe(0.17)
    for (const key of [
      'audio',
      'export',
      'timeline',
      'overlayLayers',
      'layers',
      'beat',
      'canvasFx'
    ] as const)
      expect(next[key]).toBe(target[key])
    expect(installTheme(next, null)).toEqual(target)
  })
  it('片段过渡只使用可解码的背景与离散配色，同时兼容无主题工程', () => {
    const a = installTheme(DEFAULT_LAYOUT, builtinTheme('neon', 3))
    const b = installTheme(DEFAULT_LAYOUT, builtinTheme('dusk'))
    for (const p of [0.2, 0.49, 0.51, 0.9]) {
      expect(lerpLayouts(a, b, p).theme).toEqual((p < 0.5 ? a : b).theme)
      expect(lerpLayouts(a, DEFAULT_LAYOUT, p).theme).toEqual(p < 0.5 ? a.theme : undefined)
      expect(lerpLayouts(DEFAULT_LAYOUT, b, p).theme).toEqual(p < 0.5 ? undefined : b.theme)
    }
    expect(DEFAULT_LAYOUT.theme).toBeUndefined()
    expect(restoreTheme({ id: '../bad' })).toBeUndefined()
    expect(
      restoreTheme({
        id: 'snow',
        variant: 1.5,
        ticks: Infinity,
        speed: 100,
        density: -2,
        accent: 'bad'
      })
    ).toMatchObject({ variant: 0, speed: 3, density: 0, ticks: 0, accent: PALETTES.snow[0][1] })
  })
  it('进度移入歌词区将提示碰撞', () => {
    const layout = installTheme(DEFAULT_LAYOUT, builtinTheme('snow'))
    layout.theme!.y = 0.7
    expect(lyricOverlaps(layout)).toContain('theme-progress')
    layout.theme!.progress = false
    expect(lyricOverlaps(layout).size).toBe(0)
  })
  it.each([30, 60])('%i fps 进度只跟随音频，含前导且时长未对齐帧时末帧到达终点', (fps) => {
    for (const duration of [12, 10.014, 310.735, 221.902]) {
      const lead = 0.513
      expect(songProgress(-lead, duration, fps, lead)).toBe(0)
      expect(songProgress(0, duration, fps, lead)).toBe(0)
      expect(songProgress(duration / 2, duration, fps, lead)).toBe(0.5)
      const end = (Math.round((duration + lead) * fps) - 1) / fps - lead
      expect(songProgress(end, duration, fps, lead)).toBe(1)
      expect(songProgress(end - 1 / fps, duration, fps, lead)).toBeLessThan(1)
    }
  })
})
