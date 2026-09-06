/**
 * 音乐起点检测（1.2.0 疑难 1 自动方案）——纯函数：已有解码 mono PCM 即可算出"前奏空白秒数"。
 * 语义：滑动窗口 RMS，找出首个连续 N 个窗口超过阈值的中点；全静音返回 0。
 * 阈值自适应：峰值 RMS 的 2%（防音量差异）+ 绝对下限 0.001（防噪声谱全静音误检）。
 */

/** 检测音乐实际起点（秒）：mono 峰值 RMS 的 pct 比例 + 绝对下限；窗口 windowSec；连续 needWin 个窗口超阈值 */
export function detectMusicStartSec(
  mono: Float32Array,
  sampleRate: number,
  windowSec = 0.02,
  needWin = 3,
  minRms = 0.001
): number {
  if (!mono || mono.length === 0 || !(sampleRate > 0)) return 0
  const win = Math.max(1, Math.round(windowSec * sampleRate))
  const need = Math.max(1, needWin)
  // 逐窗口 RMS
  const rms: number[] = []
  for (let off = 0; off + win <= mono.length; off += win) {
    let sum = 0
    for (let i = off; i < off + win; i++) {
      const v = mono[i]
      sum += v * v
    }
    rms.push(Math.sqrt(sum / win))
  }
  if (rms.length === 0) return 0
  const peak = Math.max(...rms)
  if (peak <= 0) return 0
  const th = Math.max(peak * 0.02, minRms)
  // 首个连续 need 窗口 ≥ 阈值 → 取其中间窗口起点
  let run = 0
  for (let i = 0; i < rms.length; i++) {
    if (rms[i] >= th) {
      run++
      if (run >= need) {
        const mid = i - need + 1
        return Math.min(mono.length / sampleRate, (mid + need / 2) * windowSec)
      }
    } else {
      run = 0
    }
  }
  return 0
}
