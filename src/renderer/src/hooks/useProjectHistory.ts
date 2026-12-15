import type { AssetStore } from './useProjectAssets'
import { useCallback, useRef, useState, type RefObject } from 'react'
import type { ProjectLayout } from '@shared/layout'
import { historyEntry } from './projectAssets'
import type { ProjectController, LayoutActions } from './projectTypes'

export function useProjectHistory(
  { layoutRef, applyLayout }: Pick<LayoutActions, 'layoutRef' | 'applyLayout'>,
  { assetsRef, loadOverlayUrl, loadBgUrl }: AssetStore,
  editSegIdRef: RefObject<string | null>,
  setEditSegment: ProjectController['setEditSegment']
): Pick<ProjectController, 'undo' | 'redo' | 'canUndo' | 'canRedo'> & {
  pushHistory: () => void
  clearHistory: () => void
} {
  /** 撤销/重做历史（布局快照 JSON 栈；用 ref + 版本号驱动按钮状态） */
  const pastRef = useRef<ReturnType<typeof historyEntry>[]>([])
  const futureRef = useRef<ReturnType<typeof historyEntry>[]>([])
  const [histLen, setHistLen] = useState({ past: 0, future: 0 })
  const bumpHistory = useCallback(() => {
    setHistLen({ past: pastRef.current.length, future: futureRef.current.length })
  }, [])

  /** 提交前把当前布局压入撤销栈 */
  const pushHistory = useCallback(() => {
    pastRef.current.push(historyEntry(layoutRef.current, assetsRef.current))
    if (pastRef.current.length > 100) pastRef.current.shift()
    futureRef.current = []
    bumpHistory()
  }, [layoutRef, assetsRef, bumpHistory])

  const clearHistory = useCallback(() => {
    pastRef.current = []
    futureRef.current = []
    bumpHistory()
  }, [bumpHistory])
  const stepHistory = useCallback(
    (back: boolean) => {
      const from = back ? pastRef.current : futureRef.current
      const to = back ? futureRef.current : pastRef.current
      const target = from.pop()
      if (!target) return
      const a = assetsRef.current
      to.push(historyEntry(layoutRef.current, a))
      const next = JSON.parse(target.json) as ProjectLayout
      applyLayout(next)
      if (
        editSegIdRef.current &&
        !next.timeline.segments.some((s) => s.id === editSegIdRef.current)
      )
        setEditSegment(null)
      const bg = target.bg
      if ((bg?.file ?? bg?.url ?? null) !== (a.bgFile ?? a.bgUrl)) {
        loadBgUrl(
          bg?.file ? URL.createObjectURL(bg.file) : (bg?.url ?? null),
          bg?.file ?? null,
          bg?.name
        )
      }
      for (const id of new Set([
        ...Object.keys(a.overlayImages),
        ...Object.keys(target.overlays)
      ])) {
        const old = a.overlayImages[id]
        const source = target.overlays[id]
        if ((old?.file ?? old?.url) === (source?.file ?? source?.url)) continue
        loadOverlayUrl(
          id,
          source?.file ? URL.createObjectURL(source.file) : (source?.url ?? null),
          source?.file ?? null,
          source?.name
        )
      }
      bumpHistory()
    },
    [
      layoutRef,
      assetsRef,
      editSegIdRef,
      applyLayout,
      bumpHistory,
      setEditSegment,
      loadOverlayUrl,
      loadBgUrl
    ]
  )
  const undo = useCallback(() => stepHistory(true), [stepHistory])
  const redo = useCallback(() => stepHistory(false), [stepHistory])
  const canUndo = histLen.past > 0
  const canRedo = histLen.future > 0

  return { pushHistory, clearHistory, undo, redo, canUndo, canRedo }
}
