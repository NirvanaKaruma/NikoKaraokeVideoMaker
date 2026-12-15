import { afterEach, expect, it, vi } from 'vitest'
import {
  automaticMode,
  benchmarkEncoder,
  createEncoderQueue,
  getModeOrder,
  pickEncoderConfig,
  setEncodeModePref,
  subscribeEncodeMode
} from './encoder'

afterEach(() => vi.unstubAllGlobals())

it('测速只选当前模式支持的配置，不借用另一种编码器的 profile', async () => {
  const support = vi.fn(async (c: VideoEncoderConfig) => ({
    supported: c.hardwareAcceleration === 'prefer-hardware' || c.codec === 'avc1.4d0028'
  }))
  vi.stubGlobal('VideoEncoder', { isConfigSupported: support })
  const picked = await pickEncoderConfig(1920, 1080, 30, 10000000, ['prefer-software'])
  expect(picked?.choice).toEqual({ mode: 'prefer-software', codec: 'avc1.4d0028' })
  expect(support.mock.calls.every(([c]) => c.hardwareAcceleration === 'prefer-software')).toBe(true)
})

it('测速阈值和单模式可用时的回退保持一致', () => {
  expect(automaticMode(7, 10)).toBe('hw')
  expect(automaticMode(7.1, 10)).toBe('sw')
  expect(automaticMode(null, 2)).toBe('sw')
  expect(automaticMode(2, null)).toBe('hw')
  expect(automaticMode(null, null)).toBeNull()
})

it('两种模式都不可用时不覆盖上次结论或手动偏好', async () => {
  const setItem = vi.fn()
  vi.stubGlobal('localStorage', { getItem: () => null, setItem })
  vi.stubGlobal('VideoEncoder', {
    isConfigSupported: vi.fn().mockRejectedValue(new Error('unavailable'))
  })
  const result = await benchmarkEncoder(1920, 1080)
  expect(result.hardwareMsPerFrame).toBeNull()
  expect(result.softwareMsPerFrame).toBeNull()
  expect(setItem).not.toHaveBeenCalled()
})
it('手动优先，切回自动使用测速结论，已卸载的窗口不再收到通知', () => {
  const prefs = new Map([['niko.encode.autoChoice', 'sw']])
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => prefs.get(k),
    setItem: (k: string, v: string) => prefs.set(k, v)
  })
  const listen = vi.fn()
  const unsubscribe = subscribeEncodeMode(listen)
  setEncodeModePref('hw')
  expect(getModeOrder()[0]).toBe('prefer-hardware')
  unsubscribe()
  setEncodeModePref('auto')
  expect(getModeOrder()[0]).toBe('prefer-software')
  expect(listen).toHaveBeenCalledOnce()
})
it('排队等待时取消或编码器报错都能退出，即使不再有 dequeue 事件', async () => {
  let fail: VideoEncoderInit['error'] | undefined
  vi.stubGlobal(
    'VideoEncoder',
    class extends EventTarget {
      encodeQueueSize = 3
      constructor(options: VideoEncoderInit) {
        super()
        fail = options.error
      }
    }
  )
  const queue = createEncoderQueue(() => undefined)
  const abort = new AbortController()
  const waiting = queue.wait(abort.signal)
  abort.abort()
  await expect(waiting).rejects.toThrow()
  const retry = queue.wait()
  fail?.(new DOMException('lost'))
  await expect(retry).rejects.toThrow('lost')
})
