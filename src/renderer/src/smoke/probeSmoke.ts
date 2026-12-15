import { openDiskStream } from '../export/streamMuxer'
import type { VisualCheckItem } from './helpers'

export function installProbeSmoke(): () => void {
  window.__runSmokeProbe = async () => {
    const checks: VisualCheckItem[] = []
    const add = (label: string, pass: boolean, detail: string): void => {
      checks.push({ label, pass, detail })
    }
    const heapNow = (): number => {
      const m = (performance as unknown as { memory?: { usedJSHeapSize?: number } }).memory
      return m?.usedJSHeapSize ?? 0
    }
    for (const bsMiB of [2, 4, 8]) {
      const bs = bsMiB * 1024 * 1024
      const cap = bs * 2
      const { jobId } = await window.api.muxer.start('probe-' + bsMiB + 'm')
      const sink = openDiskStream(jobId)
      const samples: Uint8Array[] = []
      const n = Math.ceil((24 * 1024 * 1024) / bs)
      for (let i = 0; i < n; i++) samples.push(new Uint8Array(bs))
      const heap0 = heapNow()
      let maxPending = 0
      let heapMax = heap0
      const timer = setInterval(() => {
        maxPending = Math.max(maxPending, sink.pendingBytes())
        heapMax = Math.max(heapMax, heapNow())
      }, 40)
      const t0 = Date.now()
      // 与 encodeVideo 同构：throttle(2×块) → write（在途 1 块；慢盘 ACK 延迟 → 队列应被 cap 拦截）
      for (let i = 0; i < n; i++) {
        await sink.throttle(cap)
        await sink.write(samples[i], i * bs)
      }
      clearInterval(timer)
      const secs = ((Date.now() - t0) / 1000).toFixed(1)
      const peakPend = maxPending / 1048576
      const heapDelta = Math.round((heapMax - heap0) / 1048576)
      add(
        '慢盘·块 ' + bsMiB + 'MB',
        peakPend <= cap / 1048576 + bsMiB + 1,
        '队列峰值 ' +
          peakPend.toFixed(1) +
          'MB（期望 ≤ ' +
          (cap / 1048576 + bsMiB) +
          'MB） | 堆增量 ' +
          heapDelta +
          'MB | 用时 ' +
          secs +
          's'
      )
      await sink.cancel()
    }
    return { ok: checks.every((c) => c.pass), checks }
  }
  return () => {
    delete window.__runSmokeProbe
  }
}
