import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { sceneOf } from '@shared/layout'
import { getByPath, setByPath } from '@shared/timeline'
import type { ProjectController } from './useProject'
import type { PlaybackApi } from './useAudioPlayback'
import { useEditableLayout } from './useEditableLayout'
import type { SelectableId } from '../components/SceneLayers'

export interface EditorSelection {
  edit: ReturnType<typeof useEditableLayout>
  editKfSeg: ProjectController['layout']['timeline']['segments'][number] | null
  panelView: ProjectController['view']
  kfAuto: boolean
  setKfAuto: (on: boolean) => void
  kfSelT: number | null
  setKfSelT: (time: number | null) => void
  selectedId: SelectableId
  setSelectedId: (id: SelectableId) => void
  selectedTextId: string | null
  setSelectedTextId: (id: string | null) => void
  pendingTab: { tab: 'assets' | 'text'; nonce: number } | null
  selectWithTextSync: (id: SelectableId) => void
  seekWithClear: (time: number) => void
  kfSeek: (time: number, segId: string | null) => void
  addOverlay: () => string
  addText: () => string
  removeLayer: (id: string) => void
}

export function useEditorSelection(project: ProjectController, pb: PlaybackApi): EditorSelection {
  /** 编辑对象条：段落/全局 + 选中关键帧显式标注（PR 式联动） */
  const [kfSelT, setKfSelT] = useState<number | null>(null)
  /** 编辑上下文（1.0.0 T4）：null=全局基线；选中片段 = 段视图（所有面板写入自动路由） */
  const edit = useEditableLayout(project, kfSelT)

  /** 面板修改自动创建关键帧（默认关=PR 严格语义：先手动打第一帧；localStorage 持久化） */
  const [kfAuto, setKfAutoState] = useState<boolean>(() => {
    try {
      return localStorage.getItem('niko.kfAuto') === '1'
    } catch {
      return false
    }
  })
  const setKfAuto = (on: boolean): void => {
    setKfAutoState(on)
    try {
      localStorage.setItem('niko.kfAuto', on ? '1' : '0')
    } catch {
      /* 忽略 */
    }
  }
  /** 当前编辑片段（关键帧编辑器用；不存在则 null） */
  const editKfSeg =
    (project.layout.timeline?.segments ?? []).find((s) => s.id === edit.segId) ?? null
  /**
   * 面板显示视图：选中关键帧时，该帧轨道值覆盖视图（即时显示帧值——修"拖值闪现"）；
   * 纯展示（写入仍走 commit：无帧属性写基准/有帧写帧）。
   */
  const panelView = useMemo(() => {
    if (kfSelT == null) return edit.view
    const tracks = editKfSeg
      ? (editKfSeg.keyframes ?? [])
      : (project.layout.timeline?.keyframes ?? [])
    const out = structuredClone(sceneOf(edit.view))
    const rel = editKfSeg ? kfSelT - editKfSeg.startSec : kfSelT
    for (const tr of tracks) {
      const f = tr.frames.find((fr) => Math.abs(fr.t - rel) < 0.01)
      if (f && getByPath(out, tr.path) !== undefined)
        setByPath(out as unknown as Record<string, unknown>, tr.path, f.value)
    }
    return { ...out, timeline: edit.view.timeline }
  }, [kfSelT, edit.view, editKfSeg, project.layout.timeline])
  const [selectedId, setSelectedId] = useState<SelectableId>(null)
  /** 1.1.1 自定义文本框：面板选中编辑的 id（点画布 text: 同步） */
  const [selectedTextId, setSelectedTextId] = useState<string | null>(null)
  /** 1.1.1 面板 tab 外部切换请求（图层页新增后自动跳转） */
  const [pendingTab, setPendingTab] = useState<{ tab: 'assets' | 'text'; nonce: number } | null>(
    null
  )
  const pendingTabNonce = useRef(1)
  // 画布选择 → 面板选中同步（text:<id>）：包一层 setter（选择时同步，避免 effect 级联重渲）
  const selectWithTextSync = useCallback((id: SelectableId) => {
    setSelectedId(id)
    if (id != null && id.startsWith('text:')) {
      setSelectedTextId(id.slice('text:'.length))
    }
  }, [])
  /** 普通定位（播放条/时间轴空白拖动）＝取消关键帧选择；点关键帧走 onKfSeek 分离 */
  const seekWithClear = (t: number): void => {
    pb.seek(t)
    setKfSelT(null)
  }
  /** 点时间轴关键帧/槽：跳播 + 选中该帧（段内=同时选段；全局=切全局上下文） */
  const kfSeek = (tAbs: number, segId: string | null): void => {
    pb.seek(tAbs)
    project.setEditSegment(segId)
    setKfSelT(tAbs)
  }
  /** PR 式：面板改可关键帧属性 → 自动写播放头处关键帧（播放头 + 自动开关同步给 commit） */
  useEffect(() => {
    project.setKfCurT(pb.currentTime)
    project.setKfAuto(kfAuto)
  }, [pb.currentTime, kfAuto, project])
  const addOverlay = (): string => {
    const id = project.addOverlayLayer()
    // 新增后自动切到素材页 + 选中新层（OverlayPanel 内继续选图/调属性）
    setPendingTab({ tab: 'assets', nonce: pendingTabNonce.current++ })
    setSelectedId(('overlay:' + id) as SelectableId)
    setSelectedTextId(null)
    return id
  }
  const addText = (): string => {
    const id = project.addTextLayer()
    setPendingTab({ tab: 'text', nonce: pendingTabNonce.current++ })
    setSelectedId(('text:' + id) as SelectableId)
    setSelectedTextId(id)
    return id
  }
  const removeLayer = (id: string): void => {
    if (id.startsWith('overlay:')) {
      project.removeOverlayLayer(id.slice(9))
      if (selectedId === id) setSelectedId(null)
    } else if (id.startsWith('text:')) {
      const tid = id.slice(5)
      project.removeTextLayer(tid)
      if (selectedTextId === tid) setSelectedTextId(null)
      if (selectedId === id) setSelectedId(null)
    }
  }
  return {
    edit,
    editKfSeg,
    panelView,
    kfAuto,
    setKfAuto,
    kfSelT,
    setKfSelT,
    selectedId,
    setSelectedId,
    selectedTextId,
    setSelectedTextId,
    pendingTab,
    selectWithTextSync,
    seekWithClear,
    kfSeek,
    addOverlay,
    addText,
    removeLayer
  }
}
