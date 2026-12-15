import { useEffect, type RefObject } from 'react'
import type { AppPrefs } from '@shared/appSettings'
import type { ProjectController } from './useProject'
import type { ExporterState } from './useExporter'

export function useAutoSave(
  prefsReady: boolean,
  autoSave: AppPrefs['autoSave'],
  projectRef: RefObject<Pick<ProjectController, 'saveProjectSilent'>>,
  exporterStateRef: RefObject<Pick<ExporterState, 'phase'>>
): void {
  // 自动保存（1.0.0 设置重构）：周期性静默保存（dirty 才写；无路径 = 尚未手动保存过 → 跳过，
  // 用户首次手动保存后自然生效）；导出进行中不打扰
  useEffect(() => {
    if (!prefsReady || !autoSave.enabled) return
    const ms = Math.max(1, autoSave.intervalMin) * 60 * 1000
    const timer = setInterval(() => {
      if (
        exporterStateRef.current.phase === 'encoding' ||
        exporterStateRef.current.phase === 'merging'
      )
        return
      void projectRef.current.saveProjectSilent()
    }, ms)
    return () => clearInterval(timer)
  }, [prefsReady, autoSave.enabled, autoSave.intervalMin, projectRef, exporterStateRef])
}
/** 窗口关闭时，只有写盘成功且没有后续编辑才允许退出。 */
export function useCloseGuard(
  projectRef: RefObject<Pick<ProjectController, 'dirty' | 'saveProject'>>,
  exporter: RefObject<Pick<ExporterState, 'phase'>>
): void {
  useEffect(() => {
    window.__isDirty = () => projectRef.current.dirty
    window.__saveAndClose = async () => {
      const ok = await projectRef.current.saveProject()
      return ok && !projectRef.current.dirty
    }
    const exporting = (): boolean =>
      ['preparing', 'encoding', 'merging'].includes(exporter.current.phase)
    window.__canUpdate = () => !exporting() && !projectRef.current.dirty
    window.__prepareUpdate = async () => {
      if (exporting()) return false
      if (!projectRef.current.dirty) return true
      return (await window.__saveAndClose?.()) === true
    }
    return () => {
      delete window.__prepareUpdate
      delete window.__canUpdate
      delete window.__isDirty
      delete window.__saveAndClose
    }
  }, [projectRef, exporter])
}
