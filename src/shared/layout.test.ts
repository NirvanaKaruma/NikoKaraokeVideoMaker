import { describe, expect, it } from 'vitest'
import {
  DEFAULT_LAYOUT,
  EXPORT_BITRATE_KBPS,
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
  RESOLUTIONS,
  clampNormRect,
  defaultCanvasFxConfig,
  migrateCanvasFx,
  videoBitrateKbpsFor,
  defaultLayerOrder,
  hasCustomLayerOrder,
  hasDynamicFx,
  normToPixel,
  pixelToNorm,
  sanitizeNormRect,
  type OverlayLayerConfig
} from './layout'

describe('归一化布局模型', () => {
  it('DEFAULT_LAYOUT 所有矩形都在 0–1 范围内且尺寸为正', () => {
    const rects = [
      DEFAULT_LAYOUT.mainImage.rect,
      DEFAULT_LAYOUT.texts.songTitle.rect,
      DEFAULT_LAYOUT.texts.artist.rect,
      DEFAULT_LAYOUT.visualizer.rect
    ]
    for (const r of rects) {
      expect(r.x).toBeGreaterThanOrEqual(0)
      expect(r.y).toBeGreaterThanOrEqual(0)
      expect(r.x + r.w).toBeLessThanOrEqual(1.0001)
      expect(r.y + r.h).toBeLessThanOrEqual(1.0001)
      expect(r.w).toBeGreaterThan(0)
      expect(r.h).toBeGreaterThan(0)
    }
  })

  it('可视化柱数默认 128，位于规格区间 100–160', () => {
    expect(DEFAULT_LAYOUT.visualizer.barCount).toBe(128)
    expect(DEFAULT_LAYOUT.visualizer.barCount).toBeGreaterThanOrEqual(100)
    expect(DEFAULT_LAYOUT.visualizer.barCount).toBeLessThanOrEqual(160)
  })

  it('可视化灵敏度默认 7（用户反馈原增益偏低）', () => {
    expect(DEFAULT_LAYOUT.visualizer.sensitivity).toBe(7)
  })

  it('可视化频率范围默认 30–8000Hz（用户反馈：原 30–16k 高频段音乐能量极少、右侧柱几乎不动）', () => {
    expect(DEFAULT_LAYOUT.visualizer.freqMin).toBe(30)
    expect(DEFAULT_LAYOUT.visualizer.freqMax).toBe(8000)
    expect(DEFAULT_LAYOUT.visualizer.freqMin).toBeLessThan(DEFAULT_LAYOUT.visualizer.freqMax)
  })

  it('导出默认 1080p@30fps，RESOLUTIONS 提供 4 档 16:9', () => {
    expect(DEFAULT_LAYOUT.export.resolutionId).toBe('1080p')
    expect(DEFAULT_LAYOUT.export.fps).toBe(30)
    expect(RESOLUTIONS).toHaveLength(4)
    for (const r of RESOLUTIONS) {
      expect(r.width / r.height).toBeCloseTo(16 / 9, 5)
    }
    expect(RESOLUTIONS.some((r) => r.id === '4k' && r.width === 3840)).toBe(true)
  })

  it('背景默认使用封面图（用户反馈：可额外上传独立背景图）', () => {
    expect(DEFAULT_LAYOUT.background.imageSource).toBe('cover')
  })

  it('主图默认填充模式为等比适配 contain（用户确认）', () => {
    expect(DEFAULT_LAYOUT.mainImage.fillMode).toBe('contain')
  })

  it('0.5.0 动效全部默认关闭（默认行为与 0.4.0 一致）', () => {
    const bg = DEFAULT_LAYOUT.background.fx
    expect(bg.kenBurns).toBe(0)
    expect(bg.bassBrightness).toBe(0)
    expect(bg.bassHue).toBe(0)
    const img = DEFAULT_LAYOUT.mainImage.fx
    expect(img.breathe).toBe(0)
    expect(img.rotateDeg).toBe(0)
    expect(img.glowPulse).toBe(0)
    expect(img.mask).toBe('none')
    expect(img.border).toBe(0)
    expect(DEFAULT_LAYOUT.texts.songTitle.entry.type).toBe('none')
    expect(DEFAULT_LAYOUT.texts.artist.entry.type).toBe('none')
    // 1.2.0 特效列表化：默认预置 5 项且强度全 0
    expect(Object.values(DEFAULT_LAYOUT.canvasFx.effects).every((e) => e.strength === 0)).toBe(true)
    expect(Object.values(DEFAULT_LAYOUT.canvasFx.effects)).toHaveLength(5)
    expect(DEFAULT_LAYOUT.introOutro.introFade).toBe(0)
    expect(DEFAULT_LAYOUT.introOutro.introTitleCard).toBe(0)
    expect(DEFAULT_LAYOUT.introOutro.outroFade).toBe(0)
    expect(DEFAULT_LAYOUT.beat.pulse).toBe(0)
    expect(DEFAULT_LAYOUT.beat.burst).toBe(0)
    expect(DEFAULT_LAYOUT.beat.particleDensity).toBe(0)
    expect(DEFAULT_LAYOUT.visualizer.bpm).toBeNull()
    expect(DEFAULT_LAYOUT.visualizer.beatIntervalSec).toBeNull()
    expect(DEFAULT_LAYOUT.audio.leadMs).toBe(0)
    expect(DEFAULT_LAYOUT.audio.fadeInSec).toBe(0)
    expect(DEFAULT_LAYOUT.audio.fadeOutSec).toBe(0)
    // 0.8.0 附加层：默认空（多层自由增删，z 序=数组序）
    expect(DEFAULT_LAYOUT.overlayLayers).toEqual([])
    // 0.9.0 图层：默认 null（= 默认顺序）；吸附默认开
    expect(DEFAULT_LAYOUT.layers).toBeNull()
    expect(DEFAULT_LAYOUT.editor.snapEnabled).toBe(true)
  })

  it('主图默认高≈90%、宽≈40%，左侧垂直居中（上移后 y=3%）', () => {
    const r = DEFAULT_LAYOUT.mainImage.rect
    expect(r.h).toBeCloseTo(0.9, 5)
    expect(r.w).toBeCloseTo(0.38, 5)
    expect(r.y).toBeCloseTo(0.03, 5)
    expect(r.x).toBeLessThan(0.1)
  })

  it('文本与可视化区域符合默认坐标（§4 基础上整体上移 2%）', () => {
    expect(DEFAULT_LAYOUT.texts.songTitle.rect.x).toBeCloseTo(0.54, 5)
    expect(DEFAULT_LAYOUT.texts.songTitle.rect.y).toBeCloseTo(0.13, 5)
    expect(DEFAULT_LAYOUT.texts.artist.rect.y).toBeGreaterThan(
      DEFAULT_LAYOUT.texts.songTitle.rect.y
    )
    const v = DEFAULT_LAYOUT.visualizer.rect
    expect(v.x).toBeCloseTo(0.49, 5)
    expect(v.x + v.w).toBeCloseTo(0.97, 5)
    expect(v.y + v.h / 2).toBeCloseTo(0.47, 5)
  })

  it('hasDynamicFx：默认全关 = false；任一特效开启 = true', () => {
    const base = structuredClone(DEFAULT_LAYOUT)
    expect(hasDynamicFx(base)).toBe(false)
    const withBg = structuredClone(base)
    withBg.background.fx.kenBurns = 0.05
    expect(hasDynamicFx(withBg)).toBe(true)
    const withEntry = structuredClone(base)
    withEntry.texts.songTitle.entry.type = 'fade'
    expect(hasDynamicFx(withEntry)).toBe(true)
    const withPost = structuredClone(base)
    withPost.canvasFx = { effects: { g: { type: 'grayscale', strength: 0.5 } } }
    expect(hasDynamicFx(withPost)).toBe(true)
    // 静态外观项（遮罩/边框）不触发动态路径
    const withMask = structuredClone(base)
    withMask.mainImage.fx.mask = 'star'
    withMask.mainImage.fx.border = 0.01
    expect(hasDynamicFx(withMask)).toBe(false)
  })

  it('视频码率：自定义值优先、自动按分辨率表格、钳制与未知分辨率回退', () => {
    expect(videoBitrateKbpsFor({ videoBitrateKbps: null }, '1080p')).toBe(
      EXPORT_BITRATE_KBPS['1080p']
    )
    expect(videoBitrateKbpsFor({ videoBitrateKbps: 5000 }, '720p')).toBe(5000)
    expect(videoBitrateKbpsFor({ videoBitrateKbps: 1 }, '1080p')).toBe(500) // 下限钳制
    expect(videoBitrateKbpsFor({ videoBitrateKbps: 999999 }, '1080p')).toBe(100000) // 上限钳制
    expect(videoBitrateKbpsFor({ videoBitrateKbps: 8000 }, 'unknown')).toBe(8000)
    expect(videoBitrateKbpsFor({ videoBitrateKbps: null }, 'unknown')).toBe(10000) // 回退
  })

  it('hasDynamicFx：附加层的呼吸/旋转/发光/入场 = true；纯静态（无图或者 mask/border）不触发', () => {
    const base = structuredClone(DEFAULT_LAYOUT)
    const mk = (patch: Partial<OverlayLayerConfig>): OverlayLayerConfig => ({
      id: 'o1',
      rect: { x: 0.7, y: 0.7, w: 0.2, h: 0.15 },
      opacity: 1,
      fx: {
        breathe: 0,
        breathePeriod: 4,
        rotateDeg: 0,
        glowPulse: 0,
        mask: 'none',
        border: 0,
        borderColor: '#fff'
      },
      entry: { type: 'none', durationSec: 1.2, delaySec: 0 },
      fillMode: 'contain',
      ...patch
    })
    expect(hasDynamicFx({ ...base, overlayLayers: [mk({})] })).toBe(false)
    expect(
      hasDynamicFx({
        ...base,
        overlayLayers: [
          mk({
            fx: {
              breathe: 0,
              breathePeriod: 4,
              rotateDeg: 2,
              glowPulse: 0,
              mask: 'none',
              border: 0,
              borderColor: '#fff'
            }
          })
        ]
      })
    ).toBe(true)
    expect(
      hasDynamicFx({
        ...base,
        overlayLayers: [mk({ entry: { type: 'fade', durationSec: 1.2, delaySec: 0 } })]
      })
    ).toBe(true)
    expect(
      hasDynamicFx({
        ...base,
        overlayLayers: [
          mk({
            fx: {
              breathe: 0,
              breathePeriod: 4,
              rotateDeg: 0,
              glowPulse: 0,
              mask: 'circle',
              border: 0.004,
              borderColor: '#fff'
            }
          })
        ]
      })
    ).toBe(false)
  })

  it('defaultLayerOrder / hasCustomLayerOrder：默认序 false；任一换位/增删 true；overlay 数组序跟随', () => {
    const base = structuredClone(DEFAULT_LAYOUT)
    expect(defaultLayerOrder([])).toEqual([
      'background',
      'main',
      'songTitle',
      'artist',
      'visualizer'
    ])
    expect(hasCustomLayerOrder(base)).toBe(false)
    // overlay 默认序（随 overlayLayers 数组序）
    const withOv = structuredClone(base)
    withOv.overlayLayers = [
      {
        id: 'a',
        rect: { x: 0, y: 0, w: 0.1, h: 0.1 },
        opacity: 1,
        fx: {
          breathe: 0,
          breathePeriod: 4,
          rotateDeg: 0,
          glowPulse: 0,
          mask: 'none',
          border: 0,
          borderColor: '#fff'
        },
        entry: { type: 'none', durationSec: 1.2, delaySec: 0 },
        fillMode: 'contain'
      } as OverlayLayerConfig,
      {
        id: 'b',
        rect: { x: 0, y: 0, w: 0.1, h: 0.1 },
        opacity: 1,
        fx: {
          breathe: 0,
          breathePeriod: 4,
          rotateDeg: 0,
          glowPulse: 0,
          mask: 'none',
          border: 0,
          borderColor: '#fff'
        },
        entry: { type: 'none', durationSec: 1.2, delaySec: 0 },
        fillMode: 'contain'
      } as OverlayLayerConfig
    ]
    expect(defaultLayerOrder(['overlay:a', 'overlay:b'])).toEqual([
      'background',
      'main',
      'overlay:a',
      'overlay:b',
      'songTitle',
      'artist',
      'visualizer'
    ])
    // 未定制 layers → false（即使有 overlay 也未定制 z）
    expect(hasCustomLayerOrder(withOv)).toBe(false)
    // 定制：可视化提前到主图上方 → true
    const custom = structuredClone(withOv)
    custom.layers = [
      { id: 'background', hidden: false, locked: false },
      { id: 'visualizer', hidden: false, locked: false },
      { id: 'main', hidden: false, locked: false }
    ]
    expect(hasCustomLayerOrder(custom)).toBe(true)
    // 缺项 → true
    const short = structuredClone(withOv)
    short.layers = [
      { id: 'background', hidden: false, locked: false },
      { id: 'main', hidden: false, locked: false }
    ]
    expect(hasCustomLayerOrder(short)).toBe(true)
  })

  it('normToPixel / pixelToNorm 往返一致', () => {
    const rect = { x: 0.25, y: 0.3, w: 0.4, h: 0.2 }
    const canvas = { width: LOGICAL_WIDTH, height: LOGICAL_HEIGHT }
    const round = pixelToNorm(normToPixel(rect, canvas), canvas)
    expect(round.x).toBeCloseTo(rect.x, 9)
    expect(round.y).toBeCloseTo(rect.y, 9)
    expect(round.w).toBeCloseTo(rect.w, 9)
    expect(round.h).toBeCloseTo(rect.h, 9)
  })

  it('clampNormRect 把越界矩形拉回画布内', () => {
    const out = clampNormRect({ x: -0.5, y: 2, w: 0.4, h: 0.3 })
    expect(out.x).toBe(0)
    expect(out.y).toBeCloseTo(0.7, 9)
    const tooBig = clampNormRect({ x: 0, y: 0, w: 5, h: 3 })
    expect(tooBig.w).toBe(1)
    expect(tooBig.h).toBe(1)
  })

  it('sanitizeNormRect 容忍非法输入', () => {
    const s = sanitizeNormRect({ x: NaN, y: Infinity, w: -1, h: 0 })
    expect(s.x).toBe(0)
    expect(s.y).toBe(0)
    expect(s.w).toBeGreaterThan(0)
    expect(s.h).toBeGreaterThan(0)
  })
})

describe('migrateCanvasFx（1.2.0 特效列表化迁移）', () => {
  it('旧档 5 数字字段 → 固定 id effects（值保留，0 亦保留）', () => {
    const out = migrateCanvasFx({
      vignette: 0.5,
      grain: 0,
      scanline: 0.2,
      beatFlash: 1,
      lightLeak: 0.3
    })
    expect(out.effects.vignette).toEqual({ type: 'vignette', strength: 0.5 })
    expect(out.effects.grain).toEqual({ type: 'grain', strength: 0 })
    expect(out.effects.scanline.strength).toBe(0.2)
    expect(out.effects.beatFlash.strength).toBe(1)
    expect(out.effects.grayscale).toBeUndefined()
  })

  it('新档 effects 对象 → 逐条归一化（未知 type 丢弃；强度 clamp）', () => {
    const out = migrateCanvasFx({
      effects: {
        a: { type: 'grayscale', strength: 2.5 },
        b: { type: 'beatScreenFlash', strength: -1 },
        c: { type: 'vignette', strength: 0.4 },
        bogus: { type: 'bogus', strength: 0.9 }
      }
    })
    expect(Object.keys(out.effects)).toEqual(['a', 'b', 'c'])
    expect(out.effects.a).toEqual({ type: 'grayscale', strength: 1 })
    expect(out.effects.b).toEqual({ type: 'beatScreenFlash', strength: 0 })
  })

  it('空/损坏 → 默认 5 项 0；幂等', () => {
    expect(migrateCanvasFx(null)).toEqual(defaultCanvasFxConfig())
    expect(migrateCanvasFx(123)).toEqual(defaultCanvasFxConfig())
    const once = migrateCanvasFx({ effects: { a: { type: 'grayscale', strength: 0.5 } } })
    expect(migrateCanvasFx(once)).toEqual(once)
  })

  it('hasDynamicFx：任一特效强度>0 → 动态路径', () => {
    const on = {
      ...DEFAULT_LAYOUT,
      canvasFx: { effects: { g: { type: 'grayscale', strength: 0.1 } } }
    }
    expect(hasDynamicFx(on)).toBe(true)
  })

  it('hasDynamicFx：踩点脉冲>0 → 动态路径（节拍弹跳需逐帧渲染，预览/导出同源）', () => {
    expect(
      hasDynamicFx({
        ...structuredClone(DEFAULT_LAYOUT),
        beat: { ...DEFAULT_LAYOUT.beat, pulse: 1 }
      })
    ).toBe(true)
  })
})
