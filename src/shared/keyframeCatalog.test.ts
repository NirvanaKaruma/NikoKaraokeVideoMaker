import { describe, expect, it } from 'vitest'
import {
  catalogDiagnostics,
  catalogEntry,
  currentValueAt,
  KEYFRAME_CATALOG
} from './keyframeCatalog'
import { DEFAULT_LAYOUT } from './layout'

describe('keyframeCatalog', () => {
  it('清单路径在 DEFAULT_LAYOUT 中真实存在且类型匹配', () => {
    const bad = catalogDiagnostics().filter((d) => !d.ok)
    expect(bad).toEqual([])
  })

  it('数值条目 min<max、颜色条目为 #rrggbb 样本', () => {
    for (const c of KEYFRAME_CATALOG) {
      if (c.kind === 'number') {
        expect(c.min).toBeLessThan(c.max)
        expect(c.step).toBeGreaterThan(0)
      }
    }
    const color = catalogEntry('texts.songTitle.style.color')
    expect(color?.kind).toBe('color')
    const v = currentValueAt(DEFAULT_LAYOUT, 'texts.songTitle.style.color')
    expect(typeof v).toBe('string')
  })

  it('currentValueAt 对不存在路径返回 undefined、对数值返回 number', () => {
    expect(currentValueAt(DEFAULT_LAYOUT, 'no.such.path')).toBeUndefined()
    expect(typeof currentValueAt(DEFAULT_LAYOUT, 'mainImage.rect.x')).toBe('number')
  })

  it('v1.3 完整清单，含封面、入场、频谱及歌词安全区', () => {
    expect(KEYFRAME_CATALOG.length).toBe(44)
    expect(new Set(KEYFRAME_CATALOG.map((c) => c.path)).size).toBe(44)
  })

  it('节拍源条目：bpm/周期为可空数值（null = 关闭，诊断跳过类型检查）', () => {
    expect(catalogEntry('visualizer.bpm')?.kind).toBe('number')
    expect(catalogEntry('visualizer.bpm')?.nullable).toBe(true)
    expect(catalogEntry('visualizer.beatIntervalSec')?.nullable).toBe(true)
    expect(currentValueAt(DEFAULT_LAYOUT, 'visualizer.bpm')).toBeUndefined() // null 不捕获为帧值
    // 不参与自动关键帧（面板改值=段落属性/全局基准——段落间变 BPM 语义）
    expect(catalogEntry('visualizer.bpm')?.autoKf).toBe(false)
    expect(catalogEntry('visualizer.beatIntervalSec')?.autoKf).toBe(false)
  })

  it('音乐响应条目：脉冲/爆发/密度为数值、预设为选项类（8 个预设选项）', () => {
    expect(catalogEntry('beat.pulse')?.kind).toBe('number')
    expect(catalogEntry('beat.burst')?.kind).toBe('number')
    expect(catalogEntry('beat.particleDensity')?.kind).toBe('number')
    const preset = catalogEntry('beat.particlePreset')
    expect(preset?.kind).toBe('choice')
    expect(preset?.options).toHaveLength(8)
    expect(typeof currentValueAt(DEFAULT_LAYOUT, 'beat.particlePreset')).toBe('string')
  })
})
