import { expect, it } from 'vitest'
import { sameEncodingProgress, IDLE_EXPORT } from './useExporter'

it('只有显示内容完全相同的中间进度才合并', () => {
  const a = {
    ...IDLE_EXPORT,
    phase: 'encoding' as const,
    encoded: 100,
    total: 1000,
    eta: '10s',
    message: '正在编码'
  }
  const b = { ...a, encoded: 101 }
  expect(sameEncodingProgress(a, b)).toBe(true)
  for (const changed of [
    { encoded: 0 },
    { encoded: 105 },
    { total: 2000 },
    { message: '新提示' },
    { eta: '9s' },
    { phase: 'cancelled' as const }
  ]) {
    expect(sameEncodingProgress(a, { ...b, ...changed })).toBe(false)
  }
  expect(sameEncodingProgress({ ...a, encoded: 999 }, { ...a, encoded: 1000 })).toBe(false)
})
