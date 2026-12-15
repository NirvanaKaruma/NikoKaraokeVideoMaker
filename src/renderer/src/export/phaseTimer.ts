export interface PhaseStat {
  p50: number
  p95: number
  avg: number
}

/** 只按报告显示的 0.1 ms 分桶，避免长视频保存、复制和排序每一帧的耗时。 */
export class PhaseTimer {
  private readonly bins = new Map<number, number>()
  private total = 0
  private count = 0

  record(ms: number): void {
    const bin = Math.round(ms * 10)
    this.bins.set(bin, (this.bins.get(bin) ?? 0) + 1)
    this.total += ms
    this.count++
  }

  get average(): number {
    return this.count ? this.total / this.count : 0
  }

  stats(): PhaseStat {
    const entries = [...this.bins].sort(([a], [b]) => a - b)
    const percentile = (p: number): number => {
      let index = Math.floor(p * this.count)
      for (const [value, freq] of entries) {
        if (index < freq) return value / 10
        index -= freq
      }
      return 0
    }
    return { p50: percentile(0.5), p95: percentile(0.95), avg: Math.round(this.average * 10) / 10 }
  }
}
