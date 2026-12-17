/** 编码器按毫秒接收音频时长。各处共用舍入顺序，避免半帧附近差一帧。 */
export function outputFrameCount(durationSec: number, leadSec: number, fps: number): number {
  return Math.max(
    1,
    Math.round((Math.round(durationSec * 1000) / 1000 + Math.max(0, leadSec)) * fps)
  )
}

export function lastFrameTime(durationSec: number, leadSec: number, fps: number): number {
  return (outputFrameCount(durationSec, leadSec, fps) - 1) / fps
}

/** 播放头可以停在时间轴终点，但画面需停在最后一帧，不能落在片段的右开边界外。 */
export function previewFrameTime(
  time: number,
  durationSec: number,
  leadSec: number,
  fps: number
): number {
  if (!(durationSec > 0) || !(fps > 0)) return 0
  return Math.max(0, Math.min(time, lastFrameTime(durationSec, leadSec, fps)))
}
