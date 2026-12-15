import { expect, it } from 'vitest'
import { PhaseTimer } from './phaseTimer'

it('空样本和 60 分钟 60 fps 耗时分布与逐帧排序一致', () => {
  const timer = new PhaseTimer()
  expect(timer.stats()).toEqual({ p50: 0, p95: 0, avg: 0 })
  const times = Array.from({ length: 60 * 60 * 60 }, (_, i) =>
    i % 101 === 0 ? 987.65 : (i % 77) / 3
  )
  for (const ms of times) timer.record(ms)
  const avg = times.reduce((sum, n) => sum + n, 0) / times.length
  expect(timer.average).toBe(avg)
  times.sort((a, b) => a - b)
  expect(timer.stats()).toEqual({
    p50: Math.round(times[Math.floor(times.length * 0.5)] * 10) / 10,
    p95: Math.round(times[Math.floor(times.length * 0.95)] * 10) / 10,
    avg: Math.round(avg * 10) / 10
  })
})
