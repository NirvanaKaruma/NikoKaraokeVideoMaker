import { useEffect, type RefObject } from 'react'
import type { ProjectController } from './useProject'
import type { useAppPrefs } from './useAppPrefs'
import type { PlaybackApi } from './useAudioPlayback'

export function useEditorShortcuts(
  matchAction: ReturnType<typeof useAppPrefs>['matchAction'],
  projectRef: RefObject<Pick<ProjectController, 'undo' | 'redo' | 'saveProject'>>,
  pbRef: RefObject<Pick<PlaybackApi, 'play' | 'pause' | 'seek' | 'isPlaying'>>,
  setExportOpen: (open: boolean) => void
): void {
  // 全局快捷键（1.0.0 设置重构：绑定在 AppPrefs.shortcuts，设置页可改绑；
  // 输入框内保留原生行为；设置弹窗打开时仅录键会话接管
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null
      const typing =
        !!target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      if (typing) return
      const k = {
        key: e.key,
        code: e.code,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        shiftKey: e.shiftKey,
        altKey: e.altKey
      }
      if (matchAction(k, 'togglePlay')) {
        e.preventDefault()
        const p = pbRef.current
        if (p.isPlaying) p.pause()
        else p.play()
      } else if (matchAction(k, 'stopPlay')) {
        e.preventDefault()
        pbRef.current.pause()
        pbRef.current.seek(0)
      } else if (matchAction(k, 'undo')) {
        e.preventDefault()
        projectRef.current.undo()
      } else if (matchAction(k, 'redo')) {
        e.preventDefault()
        projectRef.current.redo()
      } else if (matchAction(k, 'saveProject')) {
        e.preventDefault()
        void projectRef.current.saveProject()
      } else if (matchAction(k, 'exportVideo')) {
        e.preventDefault()
        setExportOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [projectRef, pbRef, matchAction, setExportOpen])
}
