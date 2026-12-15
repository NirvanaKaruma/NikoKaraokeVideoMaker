import { describe, expect, it } from 'vitest'
import { buildAudioFilter, mergeProgressPercent } from './ffmpeg'

describe('buildAudioFilter（0.7.0 音频工程）', () => {
  it('全 0 → 空串（与 0.6.5 输出一致，不追加 -af）', () => {
    expect(buildAudioFilter(0, 0, 0, 222)).toBe('')
  })

  it('前导按音频总时长有限补齐', () => {
    expect(buildAudioFilter(2000, 0, 0, 222)).toBe('adelay=2000:all=1,apad=whole_dur=224.000')
  })

  it('淡入/淡出（歌曲本体上，延迟前）：afade in st=0，out st=dur-fadeOut', () => {
    expect(buildAudioFilter(0, 0.5, 0, 222)).toBe('afade=t=in:st=0:d=0.500')
    expect(buildAudioFilter(0, 0, 0.8, 222)).toBe('afade=t=out:st=221.200:d=0.800')
  })

  it('组合顺序：淡入淡出 → adelay → apad', () => {
    const f = buildAudioFilter(1500, 0.3, 0.6, 100)
    expect(f).toBe(
      'afade=t=in:st=0:d=0.300,afade=t=out:st=99.400:d=0.600,adelay=1500:all=1,apad=whole_dur=101.500'
    )
  })

  it('保留非整帧时长，前导的长度不参与歌曲本身的淡出计算', () => {
    expect(buildAudioFilter(317, 0, 0.4, 2.453)).toBe(
      'afade=t=out:st=2.053:d=0.400,adelay=317:all=1,apad=whole_dur=2.770'
    )
  })

  it('淡出起点钳制 ≥0（超短音频 + 长淡出）', () => {
    const f = buildAudioFilter(0, 0, 3, 2)
    expect(f).toBe('afade=t=out:st=0.000:d=3.000')
  })
})

describe('混流进度', () => {
  it('微秒换算毫秒，含前导，处理中段不会直接显示完成', () => {
    expect(mergeProgressPercent('out_time_ms=1000000', 4000)).toBe(25)
    expect(mergeProgressPercent('out_time_ms=3000000', 4000, 2000)).toBe(50)
    expect(mergeProgressPercent('out_time_ms=5000000', 4000)).toBe(100)
    expect(mergeProgressPercent('out_time_ms=-1000', 4000)).toBe(0)
  })
  it('忽略缺失时长、无效时间和重复的 out_time_us 行', () => {
    expect(mergeProgressPercent('out_time_ms=N/A', 5000)).toBeNull()
    expect(mergeProgressPercent('out_time_us=2000000', 5000)).toBeNull()
    expect(mergeProgressPercent('out_time_ms=4000', 0)).toBeNull()
  })
})
