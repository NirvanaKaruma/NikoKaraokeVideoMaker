import { useCallback } from 'react'
import { type ProjectLayout, sceneOf } from '@shared/layout'
import {
  bindOverlayTracks,
  clampSegmentBoundsToNeighbors,
  clampSegmentsToDuration,
  splitTimelineAt,
  type CutTransitionSpec,
  type PropertyTrack
} from '@shared/timeline'
import type { ProjectController, LayoutActions } from './projectTypes'

export function useProjectTimeline({
  layoutRef,
  applyLayout,
  pushHistory
}: LayoutActions): Pick<
  ProjectController,
  | 'getSegmentLayoutView'
  | 'updateSegmentLayout'
  | 'addSegment'
  | 'removeSegment'
  | 'splitSegment'
  | 'updateSegmentBounds'
  | 'updateSegmentTransition'
  | 'updateSegmentTracks'
  | 'updateDocKeyframes'
  | 'addEmptyFrame'
  | 'updateFrameSlots'
  | 'clampTimelineToDuration'
  | 'applySegmentToAll'
> {
  // ── 1.0.0 时间轴：继承式全局基线（写时复制——改某段即物化）──

  /** 段视图：该段布局（null=继承）或全局基线（面板读取用） */
  const getSegmentLayoutView = useCallback(
    (segId: string): ProjectLayout => {
      const seg = (layoutRef.current.timeline?.segments ?? []).find((s) => s.id === segId)
      return seg?.layout
        ? { ...seg.layout, timeline: layoutRef.current.timeline }
        : layoutRef.current
    },
    [layoutRef]
  )

  /** 段更新：写时复制——改为段视图 + patch，然后物化存回 seg.layout（其余段不受影响） */
  const updateSegmentLayout = useCallback(
    (segId: string, patch: Partial<ProjectLayout>) => {
      pushHistory()
      const cur = layoutRef.current
      const segments = (cur.timeline?.segments ?? []).map((s) =>
        s.id === segId ? { ...s, layout: sceneOf({ ...(s.layout ?? cur), ...patch }) } : s
      )
      applyLayout({ ...cur, timeline: { ...cur.timeline, segments } })
    },
    [layoutRef, applyLayout, pushHistory]
  )

  const addSegment = useCallback(
    (startSec: number, endSec: number): string => {
      pushHistory()
      const cur = layoutRef.current
      const id = crypto.randomUUID()
      const segments = [
        ...(cur.timeline?.segments ?? []),
        { id, startSec, endSec, layout: null, keyframes: [] as PropertyTrack[] }
      ].sort((a, b) => a.startSec - b.startSec)
      applyLayout({ ...cur, timeline: { ...cur.timeline, segments } })
      return id
    },
    [layoutRef, applyLayout, pushHistory]
  )

  const removeSegment = useCallback(
    (segId: string) => {
      pushHistory()
      const cur = layoutRef.current
      applyLayout({
        ...cur,
        timeline: {
          ...cur.timeline,
          segments: (cur.timeline?.segments ?? []).filter((s) => s.id !== segId)
        }
      })
    },
    [layoutRef, applyLayout, pushHistory]
  )

  /**
   * 分割：atSec（绝对）把所在段切成两段（布局继承/克隆；关键帧按相对时间拆轨平移）。
   * 1.0.0 UX 修复：**无任何片段时** = 整首是全局基线——此时分割 = 把整首切成两段
   * （[0,at) / [at,dur)，均 layout:null 继承全局，视觉不变但可分别编辑（主歌/副歌场景）。
   */
  const splitSegment = useCallback(
    (atSec: number, durationSec?: number) => {
      const cur = layoutRef.current
      // 纯函数（含无片段=整首切两段；连续多次分割无重叠——单测覆盖）
      const res = splitTimelineAt({ segments: cur.timeline?.segments ?? [] }, atSec, durationSec)
      if (!res.changed) return
      const segments = res.segments
      pushHistory()
      applyLayout({
        ...cur,
        timeline: { ...(cur.timeline ?? { segments: [] }), segments }
      })
    },
    [layoutRef, applyLayout, pushHistory]
  )

  /** 边界调整（move/resize）：钳制到相邻段（用户反馈"段间重叠"——不再允许侵入；保留 0.05s 最小缝） */
  const updateSegmentBounds = useCallback(
    (segId: string, startSec: number, endSec: number) => {
      pushHistory()
      const cur = layoutRef.current
      const curSegs = cur.timeline?.segments ?? []
      const [a, b] = clampSegmentBoundsToNeighbors(curSegs, segId, startSec, endSec)
      const segments = curSegs
        .map((s) => (s.id === segId ? { ...s, startSec: a, endSec: b } : s))
        .sort((x, y) => x.startSec - y.startSec)
      applyLayout({ ...cur, timeline: { ...cur.timeline, segments } })
    },
    [layoutRef, applyLayout, pushHistory]
  )

  /** 段属性过渡（v4，过渡属于段落本身——改长度/增删相邻段都不失效）：
   * boundary='in' 段首淡入（全局→段）| 'out' 段尾淡出（段→全局）；patch = 时长/曲线；
   * 时长 0–3s，<0.05 视为未配置 → 删除（快路径/序列化干净）；easing 默认 linear */
  const updateSegmentTransition = useCallback(
    (segId: string, boundary: 'in' | 'out', patch: Partial<CutTransitionSpec>) => {
      pushHistory()
      const cur = layoutRef.current
      const segments = (cur.timeline?.segments ?? []).map((s) => {
        if (s.id !== segId) return s
        const prev = boundary === 'in' ? s.transitionIn : s.transitionOut
        const spec: CutTransitionSpec = {
          durationSec: Number.isFinite(patch.durationSec)
            ? Math.min(3, Math.max(0, patch.durationSec as number))
            : (prev?.durationSec ?? 0),
          easing: patch.easing ?? prev?.easing ?? 'linear'
        }
        if (spec.durationSec >= 0.05) {
          return boundary === 'in' ? { ...s, transitionIn: spec } : { ...s, transitionOut: spec }
        }
        return boundary === 'in'
          ? { ...s, transitionIn: undefined }
          : { ...s, transitionOut: undefined }
      })
      applyLayout({ ...cur, timeline: { ...(cur.timeline ?? { segments: [] }), segments } })
    },
    [layoutRef, applyLayout, pushHistory]
  )

  /** 音频长度变化边界修正（T9）：超界片段删除、endSec 钳制；无改动不入历史 */
  const clampTimelineToDuration = useCallback(
    (durationSec: number) => {
      const cur = layoutRef.current
      const r = clampSegmentsToDuration({ segments: cur.timeline?.segments ?? [] }, durationSec)
      if (!r.changed) return
      pushHistory()
      applyLayout({ ...cur, timeline: { ...cur.timeline, segments: r.segments } })
    },
    [layoutRef, applyLayout, pushHistory]
  )

  /** 全局基线关键帧整体替换（1.1.0 用户 #3：不分割时间轴也能打帧；t 为绝对秒） */
  const updateDocKeyframes = useCallback(
    (tracks: PropertyTrack[]) => {
      pushHistory()
      const cur = layoutRef.current
      applyLayout({
        ...cur,
        timeline: { ...cur.timeline, keyframes: bindOverlayTracks(tracks, cur) }
      })
    },
    [layoutRef, applyLayout, pushHistory]
  )

  /** 裸创建关键帧（空帧槽：无属性、可点开后逐属性添加；segId=null → 全局基线） */
  const addEmptyFrame = useCallback(
    (segId: string | null, atSec: number) => {
      pushHistory()
      const cur = layoutRef.current
      if (segId) {
        const segments = (cur.timeline?.segments ?? []).map((s) =>
          s.id === segId
            ? {
                ...s,
                frameSlots: [...(s.frameSlots ?? []), atSec - s.startSec].sort((a, b) => a - b)
              }
            : s
        )
        applyLayout({ ...cur, timeline: { ...(cur.timeline ?? { segments: [] }), segments } })
      } else {
        const doc = cur.timeline ?? { segments: [] }
        applyLayout({
          ...cur,
          timeline: { ...doc, frameSlots: [...(doc.frameSlots ?? []), atSec].sort((a, b) => a - b) }
        })
      }
    },
    [layoutRef, applyLayout, pushHistory]
  )

  /** 空帧槽整体替换（segId=null → 全局；段内 t 相对段起点） */
  const updateFrameSlots = useCallback(
    (segId: string | null, slots: number[]) => {
      pushHistory()
      const cur = layoutRef.current
      if (segId) {
        const segments = (cur.timeline?.segments ?? []).map((s) =>
          s.id === segId ? { ...s, frameSlots: slots } : s
        )
        applyLayout({ ...cur, timeline: { ...(cur.timeline ?? { segments: [] }), segments } })
      } else {
        const doc = cur.timeline ?? { segments: [] }
        applyLayout({ ...cur, timeline: { ...doc, frameSlots: slots } })
      }
    },
    [layoutRef, applyLayout, pushHistory]
  )

  /** 段关键帧整体替换（1.0.0 T5：关键帧编辑器提交；t 相对片段起点） */
  const updateSegmentTracks = useCallback(
    (segId: string, tracks: PropertyTrack[]) => {
      pushHistory()
      const cur = layoutRef.current
      const segments = (cur.timeline?.segments ?? []).map((s) =>
        s.id === segId ? { ...s, keyframes: bindOverlayTracks(tracks, s.layout ?? cur) } : s
      )
      applyLayout({ ...cur, timeline: { ...cur.timeline, segments } })
    },
    [layoutRef, applyLayout, pushHistory]
  )

  /** 将该段布局（视图）复制给全部其他段（批量覆盖；关键帧不动） */
  const applySegmentToAll = useCallback(
    (segId: string) => {
      pushHistory()
      const cur = layoutRef.current
      const src = (cur.timeline?.segments ?? []).find((s) => s.id === segId)
      if (!src) return
      const snapshot = sceneOf(src.layout ?? cur)
      applyLayout({
        ...cur,
        timeline: {
          ...cur.timeline,
          segments: (cur.timeline?.segments ?? []).map((s) =>
            s.id === segId ? s : { ...s, layout: structuredClone(snapshot) }
          )
        }
      })
    },
    [layoutRef, applyLayout, pushHistory]
  )

  return {
    getSegmentLayoutView,
    updateSegmentLayout,
    addSegment,
    removeSegment,
    splitSegment,
    updateSegmentBounds,
    updateSegmentTransition,
    updateSegmentTracks,
    updateDocKeyframes,
    addEmptyFrame,
    updateFrameSlots,
    clampTimelineToDuration,
    applySegmentToAll
  }
}
