import { describe, it, expect } from 'vitest'
import { THEME_IDS, builtinTheme } from '@shared/themes'
import { balancedBreak } from './fitText'
import { visibleBands } from './themeSpectrum'

describe('主题视觉验收', () => {
  it('长标题在英文词边界换行，原文可无损还原', () => {
    const source =
      '遠い空の向こうへ、僕らが見た光と未来の記憶。The Last Chapter of an Endless Story – 2026 Remaster'
    const wrapped = balancedBreak(source, (s) => Array.from(s).length)
    expect(wrapped).toContain('\n')
    expect(wrapped).not.toMatch(/[a-z]\n[a-z]/i)
    expect(wrapped.replace('\n', '')).toBe(source)
  })
  it('落在标点前或单一字素簇中间时选择相邻的合法分隔点', () => {
    expect(balancedBreak('遠い空、光', (s) => s.length)).not.toContain('\n、')
    expect(balancedBreak('👩‍🎤', (s) => s.length)).toBe('👩‍🎤')
    expect(balancedBreak('e\u0301e\u0301', (s) => s.length)).toBe('e\u0301\ne\u0301')
  })
  it.each([40, 60, 120])('压缩到 %i 个显示列不丢任何音频频带的孤立峰值', (n) => {
    for (let i = 0; i < 120; i++) {
      const v = Array<number>(120).fill(0)
      v[i] = 0.82
      const bands = visibleBands(v, n)
      expect(bands.length).toBe(n)
      expect(bands.filter((b) => b > 0)).toEqual([0.82])
    }
  })
  it('空谱与奇数频带在分组边界稳定', () => {
    expect(visibleBands([], 4)).toEqual([0, 0, 0, 0])
    expect(visibleBands([0.1, 0.2, 0.4, 0.3, 0.9], 2)).toEqual([0.2, 0.9])
    expect(visibleBands([0.7], 2)).toEqual([0.7, 0.7])
  })
  it.each(THEME_IDS)('%s 新套用主题完整显示横图和竖图', (id) => {
    expect(builtinTheme(id).mainImage.fillMode).toBe('contain')
  })
})
