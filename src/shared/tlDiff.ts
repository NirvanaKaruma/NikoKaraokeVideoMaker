import { sceneOf, type ProjectLayout } from './layout'

/** 比较实际显示的完整场景，包含动态路径、图层显隐和片段级属性。
 * 时间轴只取边界，不序列化其余片段的场景和轨道。 */
export function resolvedSnapshotKey(layout: ProjectLayout): string {
  const boundaries = layout.timeline?.segments.map((s) => [s.id, s.startSec, s.endSec])
  return JSON.stringify([sceneOf(layout), boundaries])
}
