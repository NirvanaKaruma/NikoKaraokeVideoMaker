import { outputFrameCount, previewFrameTime } from './frameTime'
import { describe, it, expect } from 'vitest'
import { DEFAULT_LAYOUT, sceneOf, type ProjectLayout } from './layout'
import { builtinTheme, installTheme, songProgress, THEME_IDS } from './themes'
import { resolveLayoutAt, lerpLayouts } from './timeline'

function mixedTimeline(): ProjectLayout {
  const project = structuredClone(DEFAULT_LAYOUT)
  const preset = installTheme(project, builtinTheme('clock'))
  project.timeline.segments = [
    {
      id: 'clock',
      startSec: 1,
      endSec: 12.5,
      layout: sceneOf(preset),
      keyframes: [],
      transitionIn: { durationSec: 1, easing: 'linear' },
      transitionOut: { durationSec: 1, easing: 'easeOutCubic' }
    }
  ]
  project.audio = { ...project.audio, leadMs: 500 }
  project.export = { ...project.export, fps: 60 }
  return project
}

describe('带主题的片段与旧版场景混合', () => {
  it.each([
    [30, 0, 74],
    [60, 0, 147],
    [30, 0.317, 83],
    [60, 0.317, 166]
  ])('前导与非整帧原声在 %i fps 对应同一末帧，前导 %f 秒', (fps, lead, count) => {
    const duration = 2.4533333333
    expect(outputFrameCount(duration, lead, fps)).toBe(count)
    expect(previewFrameTime(1.212, duration, lead, fps)).toBe(1.212)
    const frame = previewFrameTime(duration + lead, duration, lead, fps)
    expect(frame).toBe((count - 1) / fps)
    expect(songProgress(frame - lead, duration, fps, lead)).toBe(1)
  })
  it('跨主题过渡中的封面、标题、署名和频谱在同一帧切换版式', () => {
    const layouts = [
      DEFAULT_LAYOUT,
      ...THEME_IDS.map((id) => installTheme(DEFAULT_LAYOUT, builtinTheme(id)))
    ]
    for (const a of layouts)
      for (const b of layouts) {
        if (a === b) continue
        for (const t of [0.05, 0.3, 0.49, 0.5, 0.51, 0.7, 0.95]) {
          const next = lerpLayouts(a, b, t)
          const active = t < 0.5 ? a : b
          expect(next.mainImage.rect).toEqual(active.mainImage.rect)
          expect(next.texts.songTitle.rect).toEqual(active.texts.songTitle.rect)
          expect(next.texts.artist.rect).toEqual(active.texts.artist.rect)
          expect(next.texts.songTitle.style).toEqual(active.texts.songTitle.style)
          expect(next.visualizer.rect).toEqual(active.visualizer.rect)
          expect(next.visualizer.colors).toEqual(active.visualizer.colors)
        }
      }
  })
  it('同一主题的位置、跨主题的节拍和效果参数仍沿曲线变化', () => {
    const a = installTheme(DEFAULT_LAYOUT, builtinTheme('neon'))
    const b = structuredClone(a)
    b.mainImage.rect.x += 0.1
    expect(lerpLayouts(a, b, 0.4).mainImage.rect.x).toBeCloseTo(a.mainImage.rect.x + 0.04)
    const c = installTheme(DEFAULT_LAYOUT, builtinTheme('snow'))
    a.visualizer.bpm = 100
    c.visualizer.bpm = 140
    c.mainImage.fx.breathe = 0.2
    expect(lerpLayouts(a, c, 0.4).visualizer.bpm).toBe(116)
    expect(lerpLayouts(a, c, 0.4).mainImage.fx.breathe).toBeCloseTo(0.08)
  })
  it('切入切出时，每一帧都能按解析出的柱数分配导出缓冲', () => {
    const p = mixedTimeline()
    for (const start of [1, 11.5]) {
      for (let i = 0; i < 60; i++) {
        const { visualizer } = resolveLayoutAt(p, start + i / 60)
        expect(Array(visualizer.barCount).length).toBe(visualizer.barCount)
        expect(visualizer.barCount).toBeGreaterThanOrEqual(120)
        expect(visualizer.barCount).toBeLessThanOrEqual(128)
      }
    }
  })
  it('柱数关键帧在预览与导出中按同一整数分桶', () => {
    const p = mixedTimeline()
    p.timeline.segments[0].keyframes = [
      { path: 'visualizer.barCount', frames: [{ t: 4, value: 133, easing: 'linear' }] }
    ]
    expect(resolveLayoutAt(p, 3).visualizer.barCount).toBe(127)
    expect(p.timeline.segments[0].layout!.visualizer.barCount).toBe(120)
  })
  it('修改工程帧率后冻结的片段和过渡也按工程帧率推进，不会提前到达终点', () => {
    const p = mixedTimeline()
    delete p.timeline.segments[0].transitionOut
    for (const t of [1.25, 3, 12.5 - 2 / 60]) {
      const frame = resolveLayoutAt(p, t)
      expect(frame.audio.leadMs).toBe(500)
      expect(frame.export.fps).toBe(60)
      expect(songProgress(t - 0.5, 12, frame.export.fps, 0.5)).toBeLessThan(1)
    }
    expect(p.timeline.segments[0].layout!.export.fps).toBe(30)
  })
})
