import { act, createElement } from 'react'
import { KonvaRenderer } from 'react-konva'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DEFAULT_SHORTCUTS, matchesShortcut } from '@shared/appSettings'
import { useAutoSave, useCloseGuard } from './useAutoSave'
import { useEditorShortcuts } from './useEditorShortcuts'
import type { ExporterState } from './useExporter'

const saveProjectSilent = vi.fn(async () => true)
const saveProject = vi.fn(async () => true)
const projectRef = {
  current: { dirty: false, undo: vi.fn(), redo: vi.fn(), saveProjectSilent, saveProject }
}
const pbRef = { current: { isPlaying: false, pause: vi.fn(), play: vi.fn(), seek: vi.fn() } }
const exporter = { current: { phase: 'idle' as ExporterState['phase'] } }
const onExport = vi.fn()
let root: ReturnType<typeof KonvaRenderer.createContainer>
function Host({ ready, enabled }: { ready: boolean; enabled: boolean }): null {
  useAutoSave(ready, { enabled, intervalMin: 1 }, projectRef, exporter)
  useCloseGuard(projectRef, exporter)
  useEditorShortcuts(
    (key, action) => matchesShortcut(key, DEFAULT_SHORTCUTS[action]),
    projectRef,
    pbRef,
    onExport
  )
  return null
}
async function render(ready = true, enabled = true): Promise<void> {
  await act(() => {
    KonvaRenderer.updateContainer(createElement(Host, { ready, enabled }), root, null)
  })
}
async function unmount(): Promise<void> {
  await act(() => {
    KonvaRenderer.updateContainer(null, root, null)
  })
}
beforeEach(async () => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('window', new EventTarget())
  const fail = (err: Error): never => {
    throw err
  }
  root = KonvaRenderer.createContainer({}, 1, null, false, null, '', fail, fail, fail, () => {})
  await render()
})
afterEach(async () => {
  await unmount()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
function press(key: string, ctrlKey = true, shiftKey = false): boolean {
  const event = Object.assign(new Event('keydown', { cancelable: true }), {
    key,
    code: key === ' ' ? 'Space' : '',
    ctrlKey,
    shiftKey
  })
  window.dispatchEvent(event)
  return event.defaultPrevented
}
it('自动保存只在偏好就绪、开关启用且未编码或合并时触发，重渲染不重启计时', async () => {
  await render(false)
  vi.advanceTimersByTime(60000)
  await render(true, false)
  vi.advanceTimersByTime(60000)
  await render()
  exporter.current.phase = 'encoding'
  vi.advanceTimersByTime(60000)
  exporter.current.phase = 'merging'
  vi.advanceTimersByTime(60000)
  exporter.current.phase = 'idle'
  vi.advanceTimersByTime(30000)
  await render()
  expect(saveProjectSilent).not.toHaveBeenCalled()
  vi.advanceTimersByTime(30000)
  expect(saveProjectSilent).toHaveBeenCalledTimes(1)
  await unmount()
  expect(vi.getTimerCount()).toBe(0)
})
it('快捷键播放、停止、撤销、重做、保存、导出均命中一次，卸载后失效', async () => {
  await render()
  press(' ', false)
  pbRef.current.isPlaying = true
  press(' ', false)
  pbRef.current.isPlaying = false
  press('.')
  press('z')
  press('z', true, true)
  press('s')
  press('e')
  expect(pbRef.current.play).toHaveBeenCalledTimes(1)
  expect(pbRef.current.pause).toHaveBeenCalledTimes(2)
  expect(pbRef.current.seek).toHaveBeenCalledWith(0)
  expect(projectRef.current.undo).toHaveBeenCalledTimes(1)
  expect(projectRef.current.redo).toHaveBeenCalledTimes(1)
  expect(saveProject).toHaveBeenCalledTimes(1)
  expect(onExport).toHaveBeenCalledWith(true)
  await unmount()
  expect(press('s')).toBe(false)
  expect(saveProject).toHaveBeenCalledTimes(1)
})
it('输入框及可编辑元素保留原生撤销', () => {
  for (const target of [
    { tagName: 'INPUT' },
    { tagName: 'TEXTAREA' },
    { isContentEditable: true }
  ]) {
    Object.assign(window, target)
    expect(press('z')).toBe(false)
  }
  expect(projectRef.current.undo).not.toHaveBeenCalled()
})
it('关闭时保存失败或仍有新修改均拦截，卸载移除关闭守卫', async () => {
  saveProject.mockResolvedValueOnce(false)
  expect(await window.__saveAndClose?.()).toBe(false)
  projectRef.current.dirty = true
  expect(window.__isDirty?.()).toBe(true)
  expect(await window.__saveAndClose?.()).toBe(false)
  projectRef.current.dirty = false
  expect(await window.__saveAndClose?.()).toBe(true)
  await unmount()
  expect(window.__isDirty).toBeUndefined()
  expect(window.__saveAndClose).toBeUndefined()
})

it('应用更新要先保存成功，导出期间或保存取消时留在编辑器', async () => {
  projectRef.current.dirty = true
  for (const phase of ['preparing', 'encoding', 'merging'] as const) {
    exporter.current.phase = phase
    expect(await window.__prepareUpdate?.()).toBe(false)
    expect(window.__canUpdate?.()).toBe(false)
  }
  expect(saveProject).not.toHaveBeenCalled()
  exporter.current.phase = 'idle'
  saveProject.mockResolvedValueOnce(false)
  expect(await window.__prepareUpdate?.()).toBe(false)
  saveProject.mockImplementationOnce(async () => {
    projectRef.current.dirty = false
    return true
  })
  expect(await window.__prepareUpdate?.()).toBe(true)
  expect(window.__canUpdate?.()).toBe(true)
  projectRef.current.dirty = true
  expect(window.__canUpdate?.()).toBe(false)
  projectRef.current.dirty = false
  await unmount()
  expect(window.__prepareUpdate).toBeUndefined()
  expect(window.__canUpdate).toBeUndefined()
})
