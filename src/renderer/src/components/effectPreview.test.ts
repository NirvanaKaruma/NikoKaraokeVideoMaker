import { describe, expect, it } from 'vitest'
import {
  DEFAULT_LAYOUT,
  DEFAULT_LYRIC_ZONE,
  CANVAS_FX_TYPES,
  hasDynamicFx,
  sceneOf
} from '@shared/layout'
import { drawFrameOverlay, hasFrameOverlay } from '@shared/frameAudio'
import { lyricOverlaps, restoreLyricZone } from '@shared/lyrics'
import { restoreLayout } from '../hooks/projectAssets'
import { previewLayout, defaultParameter } from './effectPreview'
import { particlesAt } from '@shared/particles'
import {
  ENTRY_TYPES,
  SPECTRUM_OPTIONS,
  PARTICLE_OPTIONS,
  KEYFRAME_CATALOG
} from '@shared/keyframeCatalog'
import { t } from '@shared/i18n'

describe('v1.3 兼容与预览', () => {
  it('旧全局、已物化片段及旧式后期保留原值，新效果默认为关', () => {
    const old = structuredClone(DEFAULT_LAYOUT)
    old.mainImage.fx.rotateDeg = 4
    old.visualizer.style = 'wave'
    const segment = structuredClone(sceneOf(old))
    old.timeline.segments = [{ id: 's', startSec: 0, endSec: 1, layout: segment, keyframes: [] }]
    for (const s of [old, segment]) {
      Reflect.deleteProperty(s, 'lyricZone')
      for (const key of ['neon', 'chase', 'spin', 'shockwave'])
        Reflect.deleteProperty(s.mainImage.fx, key)
      Object.assign(s, { canvasFx: { vignette: 0.25, grain: 0.12 } })
    }
    const next = restoreLayout(old)
    for (const s of [next, next.timeline.segments[0].layout!]) {
      expect(s.lyricZone).toEqual(DEFAULT_LYRIC_ZONE)
      expect(s.mainImage.fx).toMatchObject({
        rotateDeg: 4,
        neon: 0,
        chase: 0,
        spin: 0,
        shockwave: 0
      })
      expect(s.visualizer.style).toBe('wave')
      expect(Object.keys(s.canvasFx.effects)).toHaveLength(5)
      expect(s.canvasFx.effects.vignette.strength).toBe(0.25)
    }
    expect(old).not.toHaveProperty('lyricZone')
  })
  it('关闭时无后期绘制和动态导出开销，负转速启用动态路径', () => {
    const scene = structuredClone(DEFAULT_LAYOUT)
    expect(hasDynamicFx(scene)).toBe(false)
    expect(hasFrameOverlay(scene)).toBe(false)
    const ctx = { canvas: { width: 1920, height: 1080 } } as CanvasRenderingContext2D
    expect(() => drawFrameOverlay(ctx, scene, null, 0)).not.toThrow()
    scene.mainImage.fx.spin = -2
    expect(hasDynamicFx(scene)).toBe(true)
  })
  it('预览不改变工程、时间轴或未编辑参数，临时关闭可恢复', () => {
    const base = structuredClone(DEFAULT_LAYOUT)
    base.mainImage.fx.spin = 3
    base.texts.songTitle.entry.type = 'shine'
    base.canvasFx.effects.ch = { type: 'bloom', strength: 0.65 }
    const before = structuredClone(base)
    const path = 'canvasFx.effects.ch.strength'
    expect(previewLayout(base, null, new Set())).toBe(base)
    const p = previewLayout(base, { path: 'mainImage.fx.spin', value: -6 }, new Set([path]))
    expect(p.mainImage.fx.spin).toBe(-6)
    expect(p.canvasFx.effects.ch.strength).toBe(0)
    expect(p.timeline).toBe(base.timeline)
    const muted = previewLayout(base, null, new Set(['*']))
    expect(hasFrameOverlay(muted)).toBe(false)
    expect(hasDynamicFx(muted)).toBe(false)
    expect(defaultParameter(path)).toBe(0)
    expect(defaultParameter('texts.extraTexts.id.entry.durationSec')).toBe(1.2)
    expect(defaultParameter('lyricZone.height')).toBe(0.24)
    expect(base).toEqual(before)
  })
  it('安全区按边界框相交判断，排除隐藏或画布外图层', () => {
    const s = structuredClone(DEFAULT_LAYOUT)
    expect(lyricOverlaps(s).size).toBe(0)
    s.lyricZone.enabled = true
    s.visualizer.rect.y = 0.7
    s.texts.artist.rect.y = 0.9
    s.texts.songTitle.rect.y = 0.9
    s.texts.songTitle.rect.x = 1.1
    expect([...lyricOverlaps(s)].sort()).toEqual(['artist', 'main', 'visualizer'])
    s.layers = [
      { id: 'main', hidden: true, locked: false },
      { id: 'artist', hidden: false, locked: true }
    ]
    expect([...lyricOverlaps(s)]).toEqual(['artist'])
    s.lyricZone.guides = false
    expect(lyricOverlaps(s).size).toBe(0)
    expect(restoreLyricZone({ height: 99, dim: NaN, attenuation: -2 })).toMatchObject({
      height: 0.55,
      dim: 0,
      attenuation: 0
    })
  })
  it.each(['rain', 'spark', 'firefly', 'dust'] as const)(
    '%s 同时刻、不同帧率与分辨率的轨迹一致',
    (preset) => {
      const a = particlesAt(42 / 30, preset, 0.7, 0.35, 1920, 1080)
      const b = particlesAt(84 / 60, preset, 0.7, 0.35, 3840, 2160)
      expect(a.length).toBeGreaterThan(10)
      expect(a).toEqual(particlesAt(84 / 60, preset, 0.7, 0.35, 1920, 1080))
      for (const [i, p] of a.entries()) {
        expect(b[i].x).toBeCloseTo(2 * p.x)
        expect(b[i].y).toBeCloseTo(2 * p.y)
        expect(b[i].r).toBeCloseTo(2 * p.r)
        expect(p.alpha).toBeGreaterThanOrEqual(0)
        expect(p.alpha).toBeLessThanOrEqual(1)
      }
    }
  )
  it('选项与动态构造的多语言标签齐全', () => {
    const keys = [
      ...CANVAS_FX_TYPES.map((type) => 'fx.effect.' + type),
      ...['neon', 'chase', 'spin', 'shockwave'].map((k) => 'fx.img.' + k),
      ...[...ENTRY_TYPES, ...SPECTRUM_OPTIONS, ...PARTICLE_OPTIONS, ...KEYFRAME_CATALOG].map(
        (o) => o.labelKey
      )
    ]
    for (const key of keys) expect(t(key), key).not.toBe(key)
  })
})
