import { builtinTheme, captureTheme } from '@shared/themes'
import { act, createElement, useEffect } from 'react'
import { KonvaRenderer } from 'react-konva'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hasTimeline, resolveLayoutAt, type PropertyTrack } from '@shared/timeline'
import { resolvedSnapshotKey } from '@shared/tlDiff'
import type { ProjectFile } from '@shared/project'
import { useProject } from './useProject'

// 使用编辑器已有的 React 宿主挂载真实 hook。仅替换 IPC 和图片解码，工程写入内存。
let project: ReturnType<typeof useProject>
let root: ReturnType<typeof KonvaRenderer.createContainer>
let disk: ProjectFile
const saveTo = vi.fn(async (json: string, path: string) => {
  disk = JSON.parse(json)
  return { ok: true, path }
})
const save = vi.fn(async (json: string) => {
  disk = JSON.parse(json)
  return { ok: true, path: 'A.niko' }
})
const load = vi.fn(async () => ({ ok: true, json: JSON.stringify(disk), path: 'A.niko' }))
const readFile = vi.fn(async () => ({ ok: true, buffer: new ArrayBuffer(4) }))
const paths = new WeakMap<File, string>()
function Host(): null {
  const current = useProject()
  useEffect(() => {
    project = current
  }, [current])
  return null
}
function track(path: string): PropertyTrack {
  return {
    path,
    frames: [
      { t: 0, value: 0.1, easing: 'linear' },
      { t: 1, value: 0.9, easing: 'linear' }
    ]
  }
}
function image(data = 'a'): File {
  return new File([data], 'image.png', { type: 'image/png' })
}
beforeEach(async () => {
  vi.clearAllMocks()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('window', {
    api: {
      getFilePath: (file: File) => paths.get(file) ?? '',
      project: { save, saveTo, load, readFile }
    }
  })
  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = 1
      naturalHeight = 1
      onload?: () => void
      set src(_url: string) {
        this.onload?.()
      }
    }
  )
  const fail = (e: Error): never => {
    throw e
  }
  root = KonvaRenderer.createContainer({}, 1, null, false, null, '', fail, fail, fail, () => {})
  await act(() => {
    KonvaRenderer.updateContainer(createElement(Host), root, null)
  })
})
afterEach(async () => {
  await act(() => {
    KonvaRenderer.updateContainer(null, root, null)
  })
  vi.unstubAllGlobals()
})

describe('工程读写和历史', () => {
  it('最多保留100次撤销，分支编辑清空重做，重置清空历史', async () => {
    await act(() => {
      for (let i = 1; i <= 103; i++) project.updateTextGlobal('artist', { text: String(i) })
      for (let i = 0; i < 101; i++) project.undo()
    })
    expect(project.layout.texts.artist.text).toBe('3')
    expect(project.canUndo).toBe(false)
    expect(project.canRedo).toBe(true)
    await act(() => project.updateTextGlobal('artist', { text: 'B' }))
    expect(project.canRedo).toBe(false)
    await act(() => project.resetProject())
    expect(project.canUndo || project.canRedo || project.dirty).toBe(false)
  })

  it('新工程不会接收旧的加载结果，旧回调也能读写当前工程', async () => {
    const initial = project
    const file = await project.buildProjectFile()
    file.layout.texts.artist.text = '过去'
    await act(async () => {
      const pending = initial.applyProjectFile(file)
      project.resetProject()
      project.updateTextGlobal('artist', { text: '现在' })
      await pending
    })
    expect(project.layout.texts.artist.text).toBe('现在')
    await act(async () => {
      await initial.saveProject()
    })
    expect(disk.layout.texts.artist.text).toBe('现在')
    expect(project.dirty).toBe(false)
  })
  it('打开再保存仍保留原始内嵌图片及磁盘引用，解码完成不算修改', async () => {
    const audio = new File(['sample'], 'track.wav')
    const font = new File(['font'], 'font.ttf')
    paths.set(audio, 'D:/track.wav')
    paths.set(font, 'D:/font.ttf')
    await act(() => {
      project.setCoverFile(image('cover'))
      project.setBgFile(image('bg'))
      project.setOverlayFile(project.addOverlayLayer(), image('logo'))
      project.setAudioFile(audio)
      project.setFontFile(font)
    })
    await act(async () => {
      await project.saveProject()
    })
    const first = disk
    expect(first.cover?.dataUrl).toContain('base64')
    expect(first.overlays).toHaveLength(1)
    await act(() => project.resetProject())
    await act(() => project.loadProject())
    expect(project.dirty).toBe(false)
    expect(project.assets.coverElement).toBeTruthy()
    expect(project.assets.audioFile).toBeTruthy()
    await act(async () => {
      await project.saveProject()
    })
    expect(save).toHaveBeenCalledTimes(2)
    expect({ ...disk, savedAt: first.savedAt }).toEqual(first)
  })
  it('替换同名图片也标记修改，保存期间的后续修改不被清除', async () => {
    await act(() => project.setCoverFile(image()))
    await act(async () => {
      await project.saveProject()
    })
    await act(() => project.setCoverFile(image('b')))
    expect(project.dirty).toBe(true)
    save.mockImplementationOnce(async (json) => {
      disk = JSON.parse(json)
      project.updateTextGlobal('artist', { text: 'later' })
      return { ok: true, path: 'A.niko' }
    })
    await act(async () => {
      await project.saveProject()
    })
    expect(project.dirty).toBe(true)
    expect(disk.layout.texts.artist.text).not.toBe('later')
  })
  it('新建后自动保存绝不沿用上一个工程的文件名', async () => {
    await act(async () => {
      await project.saveProject()
    })
    await act(() => project.resetProject())
    await act(() => project.updateTextGlobal('songTitle', { text: 'B' }))
    await act(async () => {
      await project.saveProjectSilent()
    })
    expect(saveTo).not.toHaveBeenCalled()
    expect(project.dirty).toBe(true)
  })
  it('同一轮编辑后立即自动保存也能写入最新修改', async () => {
    await act(async () => {
      await project.saveProject()
      project.updateTextGlobal('artist', { text: '新内容' })
      expect(await project.saveProjectSilent()).toBe(true)
    })
    expect(saveTo).toHaveBeenCalledTimes(1)
    expect(disk.layout.texts.artist.text).toBe('新内容')
    expect(project.dirty).toBe(false)
  })
  it('保存回调晚于新建时不能恢复旧路径或清除新工程的修改', async () => {
    save.mockImplementationOnce(async () => {
      project.resetProject()
      project.updateTextGlobal('artist', { text: '新工程' })
      return { ok: true, path: 'old.niko' }
    })
    await act(async () => {
      expect(await project.saveProject()).toBe(false)
      expect(await project.saveProjectSilent()).toBe(false)
    })
    expect(saveTo).not.toHaveBeenCalled()
    expect(project.dirty).toBe(true)
  })
  it('外部音频和字体暂时缺失时，重存后仍可按原路径重试', async () => {
    const file = await project.buildProjectFile()
    file.audio = { name: 'a.wav', path: 'D:/a.wav' }
    file.font = { name: 'a.ttf', path: 'D:/a.ttf' }
    const missing = { ok: false, buffer: new ArrayBuffer(0) }
    readFile.mockResolvedValueOnce(missing).mockResolvedValueOnce(missing)
    await act(async () => {
      expect(await project.applyProjectFile(file)).toHaveLength(2)
      await project.saveProject()
    })
    expect(project.assets.audioFile).toBeNull()
    expect(project.assets.fontFile).toBeNull()
    expect(disk.audio).toEqual(file.audio)
    expect(disk.font).toEqual(file.font)
    await act(() => project.loadProject())
    expect(project.assets.audioFile?.name).toBe('a.wav')
    expect(project.assets.fontFile?.name).toBe('a.ttf')
  })
  it('清空自定义背景后撤销恢复素材与保存状态，重做再次清空', async () => {
    await act(async () => {
      project.setBgFile(image('bg'))
      await project.saveProject()
    })
    await act(() => project.clearBgImage())
    expect(project.dirty).toBe(true)
    expect((await project.buildProjectFile()).backgroundImage).toBeNull()
    await act(() => project.undo())
    expect(project.dirty).toBe(false)
    expect((await project.buildProjectFile()).backgroundImage).toEqual(disk.backgroundImage)
    await act(() => project.redo())
    expect(project.assets.bgElement).toBeNull()
    expect(project.dirty).toBe(true)
  })
  it('打开失败不改变自动保存的目标', async () => {
    await act(async () => {
      await project.saveProject()
    })
    load.mockResolvedValueOnce({ ok: true, path: 'invalid.niko', json: '{}' })
    await act(() => project.loadProject())
    await act(() => project.updateBackground({ blur: 12 }))
    await act(async () => {
      await project.saveProjectSilent()
    })
    expect(saveTo).toHaveBeenCalledWith(expect.any(String), 'A.niko')
  })
  it('附加层删除、撤销与重做同步恢复图像', async () => {
    let id = ''
    await act(() => {
      id = project.addOverlayLayer()
      project.setOverlayFile(id, image())
    })
    const before = await project.buildProjectFile()
    await act(() => project.removeOverlayLayer(id))
    await act(() => project.undo())
    expect(project.assets.overlayImages[id]?.element).toBeTruthy()
    expect((await project.buildProjectFile()).overlays).toEqual(before.overlays)
    await act(() => project.redo())
    expect(project.assets.overlayImages[id]).toBeUndefined()
  })
})

describe('时间轴编辑', () => {
  it('主题整组撤销，片段写时复制，全曲应用保持时间轴、文字、封面与自动关键帧', async () => {
    await act(() => {
      project.setCoverFile(image('cover'))
      project.updateTextGlobal('songTitle', { text: '朝焼け' })
      project.updateAudioEngine({ leadMs: 350 })
      project.splitSegment(2, 5)
      project.setEditSegment(null)
      project.setKfCurT(1.2)
      project.setKfAuto(true)
    })
    const base = project.layout
    const cover = project.assets.coverFile
    await act(() => project.applyTheme(builtinTheme('orbit')))
    expect(project.layout.theme?.id).toBe('orbit')
    expect(project.layout.timeline).toEqual(base.timeline)
    expect(project.assets.coverFile).toBe(cover)
    await act(() => project.undo())
    expect(project.layout).toEqual(base)
    await act(() => project.redo())
    const id = project.layout.timeline.segments[0].id
    await act(() => {
      project.setEditSegment(id)
      project.applyTheme(builtinTheme('clock', 2))
      project.updateTheme({ speed: 1.6, caption: 'ASTRA' })
    })
    expect(project.layout.theme?.id).toBe('orbit')
    expect(project.view.theme?.id).toBe('clock')
    expect(project.layout.timeline.segments[0].keyframes).toEqual([])
    const saved = await project.buildProjectFile()
    await act(async () => {
      await project.applyProjectFile(saved)
    })
    const restored = project.layout
    expect(resolveLayoutAt(restored, 1).theme).toMatchObject({
      id: 'clock',
      variant: 2,
      speed: 1.6,
      caption: 'ASTRA'
    })
    expect(resolveLayoutAt(restored, 3).theme?.id).toBe('orbit')
    await act(() => project.applyThemeToAll(captureTheme(resolveLayoutAt(restored, 1))))
    for (const t of [1, 3]) {
      const scene = resolveLayoutAt(project.layout, t)
      expect(scene.theme?.id).toBe('clock')
      expect(scene.texts.songTitle.text).toBe('朝焼け')
      expect(scene.audio.leadMs).toBe(350)
    }
    await act(() => project.undo())
    expect(project.layout).toEqual(restored)
  })
  it('已单独编辑的片段同步全局图层结构，段内参数独立，撤销和重新载入保持绑定', async () => {
    await act(() => project.splitSegment(1, 3))
    const sid = project.layout.timeline.segments[0].id
    let oid = '',
      tid = ''
    await act(() => {
      project.setEditSegment(sid)
      project.updateBackground({ blur: 19 })
      oid = project.addOverlayLayer()
      project.setOverlayFile(oid, image('watermark'))
      tid = project.addTextLayer()
      project.updateTextLayer(tid, { text: '第一段' })
      project.updateOverlayLayer(oid, { opacity: 0.4 })
      project.updateLayerState('overlay:' + oid, { locked: true })
    })
    const before = await project.buildProjectFile()
    expect(project.layout.overlayLayers[0].opacity).toBe(1)
    expect(project.view.overlayLayers[0].opacity).toBe(0.4)
    expect(project.layout.texts.extraTexts[tid].text).not.toBe('第一段')
    await act(() => {
      project.removeOverlayLayer(oid)
      project.removeTextLayer(tid)
    })
    expect(project.view.overlayLayers).toHaveLength(0)
    expect(project.view.texts.extraTexts[tid]).toBeUndefined()
    await act(() => {
      project.undo()
      project.undo()
    })
    expect(project.layout).toEqual(before.layout)
    await act(async () => {
      await project.applyProjectFile(await project.buildProjectFile())
    })
    expect(project.editSegId).toBeNull()
    expect(project.canUndo).toBe(false)
    expect(project.getSegmentLayoutView(sid).overlayLayers[0]).toMatchObject({
      id: oid,
      opacity: 0.4
    })
    expect(project.assets.overlayImages[oid].element).toBeTruthy()
  })
  it('逐段修改与旧工程导入均移除嵌套时间轴', async () => {
    await act(() => {
      for (let i = 1; i < 10; i++) project.splitSegment(i, 10)
    })
    for (const [i, seg] of project.layout.timeline.segments.entries()) {
      await act(() => {
        project.setEditSegment(seg.id)
        project.updateBackground({ blur: 10 + i })
      })
    }
    expect(JSON.stringify(project.layout).length).toBeLessThan(50000)
    const file = await project.buildProjectFile()
    const first = file.layout.timeline.segments[0]
    Object.assign(first.layout!, { timeline: structuredClone(project.layout.timeline) })
    await act(async () => {
      await project.applyProjectFile(file)
    })
    expect(project.layout.timeline.segments[0].layout).not.toHaveProperty('timeline')
    expect(resolveLayoutAt(project.layout, 9.3).background.blur).toBe(19)
  })
  it('仅含全局关键帧能启用导出逐帧解析，所有片段操作都保留全局轨道和槽', async () => {
    const tracks = [track('mainImage.rect.x')]
    await act(() => {
      project.updateDocKeyframes(tracks)
      project.addEmptyFrame(null, 0.2)
    })
    expect(hasTimeline(project.layout)).toBe(true)
    const check = (): void => {
      expect(project.layout.timeline.keyframes).toEqual(tracks)
      expect(project.layout.timeline.frameSlots).toEqual([0.2])
    }
    await act(() => project.splitSegment(1, 3))
    check()
    const id = project.layout.timeline.segments[0].id
    await act(() => project.updateSegmentBounds(id, 0, 0.9))
    check()
    await act(() => project.updateSegmentLayout(id, {}))
    check()
    await act(() => project.applySegmentToAll(id))
    check()
    await act(() => project.removeSegment(id))
    check()
    await act(() => {
      project.addSegment(0, 0.5)
    })
    check()
    await act(() => project.clampTimelineToDuration(2))
    check()
  })
  it('分割只改变被切开的片段，片尾过渡跟随右段', async () => {
    await act(() => project.splitSegment(2, 4))
    const [a, b] = project.layout.timeline.segments
    const fade = { durationSec: 0.25, easing: 'linear' as const }
    await act(() => {
      project.updateSegmentTransition(a.id, 'out', fade)
      project.updateSegmentTransition(b.id, 'in', fade)
      project.splitSegment(1, 4)
    })
    const [left, right, next] = project.layout.timeline.segments
    expect(left.transitionOut).toBeUndefined()
    expect(right.transitionOut).toEqual(fade)
    expect(next.transitionIn).toEqual(fade)
  })
  it('旧版全局和段内附加层轨道随图层移动、删除、撤销，并触发画布刷新', async () => {
    let id = ''
    await act(() => {
      id = project.addOverlayLayer()
      project.addOverlayLayer()
      project.splitSegment(1, 2)
    })
    const file = await project.buildProjectFile()
    file.layout.timeline.keyframes = [track('overlayLayers.0.opacity')]
    file.layout.timeline.segments[0].keyframes = [track('overlayLayers.0.rect.y')]
    await act(async () => {
      await project.applyProjectFile(file)
    })
    await act(() => project.moveOverlayLayer(id, 1))
    const a = resolveLayoutAt(project.layout, 0)
    const b = resolveLayoutAt(project.layout, 0.5)
    expect(a.overlayLayers[1]).toMatchObject({ id, opacity: 0.1, rect: { y: 0.1 } })
    expect(a.overlayLayers[0].opacity).toBe(1)
    const reordered = await project.buildProjectFile()
    expect(reordered.layout.timeline.keyframes?.[0].path).toBe('overlayLayers.1.opacity')
    expect(reordered.layout.timeline.segments[0].keyframes[0].path).toBe('overlayLayers.1.rect.y')
    await act(async () => {
      await project.applyProjectFile(reordered)
    })
    expect(resolveLayoutAt(project.layout, 0).overlayLayers[1]).toMatchObject({
      id,
      opacity: 0.1,
      rect: { y: 0.1 }
    })
    expect(resolvedSnapshotKey(a)).not.toBe(resolvedSnapshotKey(b))
    await act(() => project.removeOverlayLayer(id))
    expect(project.layout.timeline.keyframes).toHaveLength(0)
    expect(project.layout.timeline.segments[0].keyframes).toHaveLength(0)
    await act(() => project.undo())
    expect(resolveLayoutAt(project.layout, 0).overlayLayers[1].opacity).toBe(0.1)
  })
  it('段内自动打帧只记录本次编辑，并保持动态路径与全局关键帧相互独立', async () => {
    let id = ''
    await act(() => {
      id = project.addOverlayLayer()
      project.splitSegment(1, 3)
    })
    const seg = project.layout.timeline.segments[1]
    await act(() => {
      project.setEditSegment(seg.id)
      project.updateBackground({ blur: 23 })
      project.setKfCurT(1.5)
      project.setKfAuto(true)
      project.updateOverlayLayer(id, { opacity: 0.4 })
      const effects = structuredClone(project.layout.canvasFx.effects)
      effects.vignette.strength = 0.6
      project.updateCanvasFx({ effects })
    })
    const tracks = project.layout.timeline.segments[1].keyframes
    expect(tracks.map((tr) => tr.path)).toEqual([
      'overlayLayers.@' + id + '.opacity',
      'canvasFx.effects.vignette.strength'
    ])
    expect(tracks.map((tr) => tr.frames[0].t)).toEqual([0.5, 0.5])
    expect(resolveLayoutAt(project.layout, 1.5).overlayLayers[0].opacity).toBe(0.4)
    expect(resolveLayoutAt(project.layout, 1.5).canvasFx.effects.vignette.strength).toBe(0.6)
    expect(resolveLayoutAt(project.layout, 0).overlayLayers[0].opacity).toBe(1)
  })
  it('v1.3 动效保存重开后按时间轴解析，默认值也能覆盖已有帧且可撤销', async () => {
    const rgb = { type: 'rgbSplit' as const, strength: 0 }
    await act(() => {
      project.updateCanvasFx({ effects: { rgb } })
      project.updateLyricZone({ enabled: true, lines: 3, height: 0.36, attenuation: 0.8 })
      project.setKfCurT(2)
      project.setKfAuto(true)
      project.updateImageFx({ spin: -4 })
      project.updateImageFx({ chase: 0.6 })
      project.updateVisualizer({ style: 'doubleRing' })
      project.updateBeatFx({ particlePreset: 'spark' })
      project.updateTextEntry('songTitle', { type: 'shine' })
      project.updateCanvasFx({ effects: { rgb: { ...rgb, strength: 0.8 } } }, 'rgb')
      project.updateLyricZone({ dim: 0.75 })
    })
    const file = await project.buildProjectFile()
    await act(async () => {
      await project.applyProjectFile(file)
    })
    const at = (time: number): ReturnType<typeof resolveLayoutAt> =>
      resolveLayoutAt(project.layout, time)
    expect(at(1).mainImage.fx.spin).toBe(-2)
    expect(at(2).visualizer.style).toBe('doubleRing')
    expect(at(2).beat.particlePreset).toBe('spark')
    expect(at(2).texts.songTitle.entry.type).toBe('shine')
    expect(at(2).lyricZone).toMatchObject({ enabled: true, dim: 0.75, attenuation: 0.8, lines: 3 })
    expect(at(1).canvasFx.effects.rgb.strength).toBe(0.4)
    await act(() => {
      project.setKfCurT(2)
      project.setKfAuto(false)
      project.updateImageFx({ spin: 0 })
      project.updateCanvasFx({ effects: { rgb } }, 'rgb')
    })
    expect(at(2).mainImage.fx.spin).toBe(0)
    expect(at(2).canvasFx.effects.rgb.strength).toBe(0)
    expect(at(2).mainImage.fx.chase).toBe(0.6)
    await act(() => project.undo())
    expect(at(2).canvasFx.effects.rgb.strength).toBe(0.8)
    expect(at(2).mainImage.fx.spin).toBe(0)
  })
  it('自定义文本重置单项入场参数不覆盖其他轨道；增删特效不改变已动画的基准', async () => {
    let id = ''
    await act(() => {
      id = project.addTextLayer()
    })
    const entry = project.layout.texts.extraTexts[id].entry
    await act(() => {
      project.setKfCurT(1)
      project.setKfAuto(true)
      project.updateTextLayer(id, { entry: { ...entry, type: 'blurIn' } }, 'type')
      project.updateTextLayer(
        id,
        { entry: { ...entry, type: 'blurIn', durationSec: 3 } },
        'durationSec'
      )
      project.updateCanvasFx(
        {
          effects: {
            ...project.layout.canvasFx.effects,
            vignette: { type: 'vignette', strength: 0.4 }
          }
        },
        'vignette'
      )
    })
    await act(() => {
      project.updateTextLayer(id, { entry }, 'durationSec')
      project.updateCanvasFx(
        {
          effects: {
            ...resolveLayoutAt(project.layout, 1).canvasFx.effects,
            glitch: { type: 'glitch', strength: 0.35 }
          }
        },
        null
      )
    })
    expect(project.layout.canvasFx.effects.vignette.strength).toBe(0)
    expect(project.layout.canvasFx.effects.glitch.strength).toBe(0.35)
    expect(resolveLayoutAt(project.layout, 1).canvasFx.effects.vignette.strength).toBe(0.4)
    expect(resolveLayoutAt(project.layout, 1).texts.extraTexts[id].entry).toMatchObject({
      type: 'blurIn',
      durationSec: 1.2
    })
  })
  it('画布特效强度变化必须使布局缓存失效', async () => {
    await act(() => project.updateDocKeyframes([track('canvasFx.effects.vignette.strength')]))
    expect(resolvedSnapshotKey(resolveLayoutAt(project.layout, 0))).not.toBe(
      resolvedSnapshotKey(resolveLayoutAt(project.layout, 1))
    )
  })
})
