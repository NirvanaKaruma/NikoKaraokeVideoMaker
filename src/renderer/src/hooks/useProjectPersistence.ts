import { useCallback, useRef, useState, useMemo } from 'react'
import { DEFAULT_LAYOUT, type ProjectLayout } from '@shared/layout'
import type { ProjectFile } from '@shared/project'
import { t } from '@shared/i18n'
import {
  EMPTY_ASSETS,
  readSource,
  releaseAssets,
  restoreLayout,
  sameSnapshot,
  serializeProject,
  snapshotOf,
  type ProjectAssets
} from './projectAssets'
import type { ProjectController, LayoutActions } from './projectTypes'
import type { AssetStore } from './useProjectAssets'

export function useProjectPersistence(
  layout: ProjectLayout,
  { layoutRef, applyLayout }: LayoutActions,
  {
    assets,
    assetsRef,
    setAssets,
    setFileError,
    loadCoverUrl,
    loadBgUrl,
    loadOverlayUrl
  }: AssetStore,
  resetEditing: () => void
): Pick<
  ProjectController,
  | 'notice'
  | 'dirty'
  | 'saveProject'
  | 'saveProjectSilent'
  | 'loadProject'
  | 'resetProject'
  | 'buildProjectFile'
  | 'applyProjectFile'
  | 'clearNotice'
> {
  const [notice, setNotice] = useState<string | null>(null)
  const sessionRef = useRef(0)
  const openRequestRef = useRef(0)
  const savingRef = useRef<Promise<boolean> | null>(null)
  /** 最近一次保存/打开的路径（1.0.0 自动保存：saveProjectSilent 静默写、无对话框） */
  const lastSavePathRef = useRef('')
  /** 最近一次保存/加载/新建时的快照（判断未保存修改） */
  const [savedSnapshot, setSavedState] = useState(() => snapshotOf(layout, EMPTY_ASSETS))
  const savedRef = useRef(savedSnapshot)
  const setSavedSnapshot = useCallback((snapshot: ReturnType<typeof snapshotOf>) => {
    savedRef.current = snapshot
    setSavedState(snapshot)
  }, [])
  const currentSnapshot = useMemo(() => snapshotOf(layout, assets), [layout, assets])
  const dirty = !sameSnapshot(currentSnapshot, savedSnapshot)
  const buildProjectFile = useCallback(
    () => serializeProject(layoutRef.current, assetsRef.current),
    [layoutRef, assetsRef]
  )

  const replaceProject = useCallback(
    (next: ProjectLayout, initial: ProjectAssets, path: string) => {
      sessionRef.current++
      lastSavePathRef.current = path
      resetEditing()
      releaseAssets(assetsRef.current)
      setAssets(() => initial)
      applyLayout(next)
      setFileError(null)
      setNotice(null)
    },
    [applyLayout, resetEditing, assetsRef, setAssets, setFileError]
  )

  // 等待外部素材读完再整体切换。取消、损坏的文件和过期请求不能改变当前工程及写入路径。
  const restoreProject = useCallback(
    async (pf: ProjectFile, path: string, request: number) => {
      const next = restoreLayout(pf.layout)
      const warnings: string[] = []
      const audioFile = await readSource(pf.audio, 'audio', warnings)
      const fontFile = await readSource(pf.font, 'font', warnings)
      if (request !== openRequestRef.current) return warnings
      replaceProject(
        next,
        {
          ...EMPTY_ASSETS,
          audioFile,
          fontFile,
          audioUrl: audioFile ? URL.createObjectURL(audioFile) : null,
          audioSource: pf.audio ?? null,
          fontSource: pf.font ?? null
        },
        path
      )
      if (pf.cover?.dataUrl) loadCoverUrl(pf.cover.dataUrl, null, pf.cover.name)
      if (pf.backgroundImage?.dataUrl)
        loadBgUrl(pf.backgroundImage.dataUrl, null, pf.backgroundImage.name)
      for (const ov of pf.overlays ?? []) {
        if (ov?.dataUrl && next.overlayLayers.some((o) => o.id === ov.layerId))
          loadOverlayUrl(ov.layerId, ov.dataUrl, null, ov.name)
      }
      setSavedSnapshot(snapshotOf(next, assetsRef.current))
      return warnings
    },
    [assetsRef, loadBgUrl, loadCoverUrl, loadOverlayUrl, replaceProject, setSavedSnapshot]
  )

  const applyProjectFile = useCallback(
    (pf: ProjectFile) => restoreProject(pf, '', ++openRequestRef.current),
    [restoreProject]
  )

  // 自动保存和手动保存共用一个写入队列；保存点必须对应真正写入的快照。
  const save = useCallback(
    async (silent: boolean): Promise<boolean> => {
      const session = sessionRef.current
      while (savingRef.current) {
        if (silent) return false
        await savingRef.current
        if (session !== sessionRef.current) return false
      }
      const path = lastSavePathRef.current
      if (silent && !path) return false
      const write = async (): Promise<boolean> => {
        try {
          const doc = layoutRef.current
          const sources = assetsRef.current
          const snapshot = snapshotOf(doc, sources)
          if (silent && sameSnapshot(snapshot, savedRef.current)) return true
          const json = JSON.stringify(await serializeProject(doc, sources), null, 2)
          if (session !== sessionRef.current) return false
          const res = silent
            ? await window.api.project.saveTo(json, path)
            : await window.api.project.save(
                json,
                doc.texts.songTitle.text || t('project.defaultName')
              )
          if (session !== sessionRef.current || res.canceled) return false
          if (!res.ok) {
            if (!silent) setNotice(t('project.saveFailed'))
            return false
          }
          lastSavePathRef.current = res.path ?? path
          setSavedSnapshot(snapshot)
          if (!silent) setNotice(t('project.saved', { path: res.path ?? '' }))
          return true
        } catch (e) {
          if (!silent && session === sessionRef.current)
            setFileError(t('project.saveError', { err: String(e) }))
          return false
        }
      }
      savingRef.current = write()
      try {
        return await savingRef.current
      } finally {
        savingRef.current = null
      }
    },
    [layoutRef, assetsRef, setSavedSnapshot, setFileError]
  )
  const saveProject = useCallback(() => save(false), [save])
  const saveProjectSilent = useCallback(() => save(true), [save])

  const loadProject = useCallback(async () => {
    const request = ++openRequestRef.current
    try {
      const res = await window.api.project.load()
      if (request !== openRequestRef.current || res.canceled) return
      if (!res.ok || !res.json) {
        setFileError(t('project.openFailed', { err: res.error ?? '未知错误' }))
        return
      }
      const pf = JSON.parse(res.json) as ProjectFile
      if (!pf || pf.version !== 1 || !pf.layout) {
        setFileError(t('project.badFormat'))
        return
      }
      const warnings = await restoreProject(pf, res.path ?? '', request)
      if (request === openRequestRef.current)
        setNotice(warnings.length ? warnings.join('；') : t('project.opened'))
    } catch (e) {
      if (request === openRequestRef.current)
        setFileError(t('project.openFailed', { err: String(e) }))
    }
  }, [restoreProject, setFileError])

  const resetProject = useCallback(() => {
    openRequestRef.current++
    const next = structuredClone(DEFAULT_LAYOUT)
    replaceProject(next, EMPTY_ASSETS, '')
    setSavedSnapshot(snapshotOf(next, EMPTY_ASSETS))
  }, [replaceProject, setSavedSnapshot])

  return {
    notice,
    dirty,
    saveProject,
    saveProjectSilent,
    loadProject,
    resetProject,
    buildProjectFile,
    applyProjectFile,
    clearNotice: () => setNotice(null)
  }
}
