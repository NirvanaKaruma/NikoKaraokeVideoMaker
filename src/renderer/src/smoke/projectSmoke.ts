import type { SmokeContext } from './useSmoke'
import { sleep, makeSyntheticCoverFile, makeTwoToneWavFile, type VisualCheckItem } from './helpers'

export function installProjectSmoke({ projectRef, pbRef }: SmokeContext): () => void {
  const project = projectRef.current
  window.__runProjectSmoke = async () => {
    const checks: VisualCheckItem[] = []
    const add = (label: string, pass: boolean, detail: string): void => {
      checks.push({ label, pass, detail })
    }
    const cover = await makeSyntheticCoverFile()
    if (cover) project.setCoverFile(cover)
    const wav = makeTwoToneWavFile(3, 44100)
    project.setAudioFile(wav)
    const t0 = Date.now()
    while (pbRef.current.status !== 'ready' && Date.now() - t0 < 15000) {
      await sleep(150)
    }
    if (pbRef.current.status !== 'ready') {
      return {
        ok: false,
        checks: [{ label: '音频就绪', pass: false, detail: pbRef.current.status }]
      }
    }
    add('音频就绪', true, '时长 ' + pbRef.current.duration.toFixed(2) + 's')
    project.updateText('songTitle', { text: '项目测试曲' })
    project.updateVisualizer({ barCount: 140 })
    project.updateBackground({ blur: 40 })
    // 独立背景图（用户反馈：背景可额外上传图，默认用封面）
    const bgF = await makeSyntheticCoverFile()
    if (bgF) project.setBgFile(bgF)
    // 附加层（0.8.0）：两层——Logo（左上+呼吸+淡入）与 Watermark（右下+透明）
    const ov1Id = project.addOverlayLayer()
    const ov1f = await makeSyntheticCoverFile()
    if (ov1f) project.setOverlayFile(ov1Id, ov1f)
    project.updateOverlayLayer(ov1Id, {
      opacity: 0.8,
      rect: { x: 0.02, y: 0.02, w: 0.2, h: 0.15 },
      fx: {
        breathe: 0.2,
        breathePeriod: 4,
        rotateDeg: 0,
        glowPulse: 0,
        mask: 'none',
        border: 0,
        borderColor: '#ffffff'
      },
      entry: { type: 'fade', durationSec: 1.2, delaySec: 0 }
    })
    const ov2Id = project.addOverlayLayer()
    const ov2f = await makeSyntheticCoverFile()
    if (ov2f) project.setOverlayFile(ov2Id, ov2f)
    project.updateOverlayLayer(ov2Id, {
      opacity: 0.5,
      rect: { x: 0.78, y: 0.83, w: 0.2, h: 0.15 }
    })
    await sleep(400)
    // 自定义字体（0.8.0）：从系统字体读取字节 → 注册；项目文件只存路径引用（不内嵌）
    const fontPath = 'C:\\Windows\\Fonts\\arial.ttf'
    const fres = await window.api.project.readFile(fontPath)
    if (fres.ok && fres.buffer) {
      const f = new File([fres.buffer], 'arial.ttf', { type: 'font/ttf' })
      project.setFontFile(f)
      await sleep(300)
    }
    // 0.9.0 图层：锁定主图 + 隐藏可视化 + 可视化上移（自定义 z 序物化）——随项目保存
    project.updateLayerState('main', { locked: true })
    project.updateLayerState('visualizer', { hidden: true })
    project.moveLayerState('visualizer', -1)
    // 1.0.0 全字段覆盖：时间轴（段+段过渡+关键帧+空帧槽+全局关键帧）+ 特效（beat/canvasFx/audio/editor）
    const seg1 = project.addSegment(0, 1.5)
    const seg2 = project.addSegment(1.5, 3)
    project.updateSegmentLayout(seg1, {
      mainImage: {
        ...project.layout.mainImage,
        rect: { ...project.layout.mainImage.rect, x: 0.3 }
      }
    })
    project.updateSegmentTracks(seg2, [
      {
        path: 'mainImage.rect.x',
        frames: [
          { t: 0, value: 0.2, easing: 'linear' },
          { t: 1.5, value: 0.6, easing: 'linear' }
        ]
      }
    ])
    project.updateSegmentTransition(seg1, 'out', { durationSec: 0.8, easing: 'easeOutCubic' })
    project.updateSegmentTransition(seg2, 'in', { durationSec: 0.5, easing: 'linear' })
    project.addEmptyFrame(seg2, 2.2)
    project.addEmptyFrame(null, 2.6)
    project.updateDocKeyframes([
      {
        path: 'texts.songTitle.style.fontSize',
        frames: [
          { t: 0, value: 0.08, easing: 'linear' },
          { t: 2.8, value: 0.13, easing: 'easeOutCubic' }
        ]
      }
    ])
    project.updateBeatFx({
      pulse: 0.3,
      burst: 0.2,
      particlePreset: 'star',
      particleDensity: 0.15
    })
    project.updateVisualizer({ bpm: 120 })
    project.updateCanvasFx({
      effects: {
        vignette: { type: 'vignette', strength: 0.25 },
        grain: { type: 'grain', strength: 0.1 },
        scanline: { type: 'scanline', strength: 0.05 },
        beatFlash: { type: 'beatFlash', strength: 0.2 },
        lightLeak: { type: 'lightLeak', strength: 0.15 }
      }
    })
    project.updateIntroOutro({ introFade: 0.8, outroFade: 0.8 })
    project.updateAudioEngine({ leadMs: 120, fadeInSec: 0.5, fadeOutSec: 0.6 })
    project.updateEditor({ snapEnabled: false })
    // 1.1.1 自定义文本框：新增 → 等提交 → 改内容/样式 → 验证进布局（往返对比自动覆盖 extraTexts）
    const txtId = project.addTextLayer()
    {
      const t0 = Date.now()
      while (Date.now() - t0 < 3000 && !projectRef.current.layout.texts.extraTexts?.[txtId]) {
        await sleep(100)
      }
    }
    project.updateTextLayer(txtId, {
      text: '往返文本',
      rect: { x: 0.5, y: 0.5, w: 0.4, h: 0.08 }
    })
    project.updateTextLayer(txtId, {
      style: {
        ...projectRef.current.layout.texts.extraTexts[txtId].style,
        fontSize: 0.08
      }
    })
    const extraCount = Object.keys(projectRef.current.layout.texts.extraTexts ?? {}).length
    add('文本框新增', extraCount === 1, 'extraTexts=' + extraCount)
    await sleep(250)
    const layoutJsonBefore = JSON.stringify(projectRef.current.layout)
    // 先走真实保存路径（更新已保存快照，同步 dirty 状态）
    await project.saveProject()
    // 再用带音频磁盘路径的版本覆盖磁盘文件（smoke 音频是内存生成，需落盘路径）
    const pf = await project.buildProjectFile()
    const audioPath = await window.api.exportApi.saveAudio(
      await wav.arrayBuffer(),
      'smoke-audio.wav'
    )
    pf.audio = { name: 'smoke-audio.wav', path: audioPath }
    // 字体同样需落盘路径（smoke 从系统字体字节构造 File，无磁盘路径 → 手动写临时文件）
    if (fres.ok && fres.buffer) {
      const fontDiskPath = await window.api.exportApi.saveAudio(fres.buffer, 'smoke-font.ttf')
      pf.font = { name: 'arial.ttf', path: fontDiskPath }
    }
    const saveRes = await window.api.project.save(JSON.stringify(pf, null, 2), 'smoke-project')
    add('保存项目', saveRes.ok, saveRes.ok ? '已写入 ' + saveRes.path : '保存失败')
    add('保存后未脏', !projectRef.current.dirty, 'dirty=' + projectRef.current.dirty)
    project.updateText('songTitle', { text: '已修改' })
    project.updateVisualizer({ barCount: 100 })
    project.updateBackground({ blur: 0 })
    project.clearBgImage()
    // 撤销/重做（用户反馈：画布操作可 Ctrl+Z；篡改区共 4 个历史条目（文本/柱数/模糊/背景图来源））
    await sleep(200)
    project.undo()
    await sleep(120)
    project.undo()
    await sleep(120)
    project.undo()
    await sleep(120)
    project.undo()
    await sleep(200)
    // 轮询等待 React 提交（读取 projectRef.current.layout 与提交之间曾因 GC 竞态读到半程状态）
    let ul = projectRef.current.layout
    const undoWait = Date.now()
    while (
      Date.now() - undoWait < 3000 &&
      !(ul.texts.songTitle.text === '项目测试曲' && ul.visualizer.barCount === 140) &&
      projectRef.current.canUndo
    ) {
      await sleep(120)
      ul = projectRef.current.layout
    }
    add(
      '撤销',
      ul.texts.songTitle.text === '项目测试曲' &&
        ul.visualizer.barCount === 140 &&
        ul.background.blur === 40,
      'undo×4 后: 歌名=' +
        ul.texts.songTitle.text +
        ' 柱数=' +
        ul.visualizer.barCount +
        ' 模糊=' +
        ul.background.blur +
        ' 可撤销=' +
        projectRef.current.canUndo +
        ' 附加层=' +
        ul.overlayLayers.length
    )
    project.redo()
    await sleep(120)
    project.redo()
    await sleep(120)
    project.redo()
    await sleep(120)
    project.redo()
    await sleep(200)
    let rl = projectRef.current.layout
    const redoWait = Date.now()
    while (
      Date.now() - redoWait < 3000 &&
      !(rl.texts.songTitle.text === '已修改' && rl.visualizer.barCount === 100)
    ) {
      await sleep(120)
      rl = projectRef.current.layout
    }
    add(
      '重做',
      rl.texts.songTitle.text === '已修改' &&
        rl.visualizer.barCount === 100 &&
        rl.background.blur === 0,
      'redo×4 后: 歌名=' +
        rl.texts.songTitle.text +
        ' 柱数=' +
        rl.visualizer.barCount +
        ' 模糊=' +
        rl.background.blur
    )
    await sleep(300)
    await project.loadProject()
    const waitStart = Date.now()
    while (Date.now() - waitStart < 8000) {
      const l = projectRef.current.layout
      if (l.texts.songTitle.text === '项目测试曲' && l.visualizer.barCount === 140) break
      await sleep(150)
    }
    const l = projectRef.current.layout
    const restored =
      l.texts.songTitle.text === '项目测试曲' &&
      l.visualizer.barCount === 140 &&
      l.background.blur === 40
    add(
      '布局恢复',
      restored,
      '歌名=' +
        l.texts.songTitle.text +
        ' 柱数=' +
        l.visualizer.barCount +
        ' 模糊=' +
        l.background.blur
    )
    // 1.0.0 全字段往返：保存前的布局 JSON 与加载后完全一致（时间轴/一键修改/特效全字段）
    const layoutJsonAfter = JSON.stringify(projectRef.current.layout)
    add(
      '全字段往返对比',
      layoutJsonBefore === layoutJsonAfter,
      '深比较 ' + (layoutJsonBefore === layoutJsonAfter ? '一致' : '不一致')
    )
    // 独立背景图恢复
    const bgWait = Date.now()
    while (!projectRef.current.assets.bgElement && Date.now() - bgWait < 5000) {
      await sleep(150)
    }
    const ba = projectRef.current.assets
    add(
      '背景图恢复',
      ba.bgUrl != null &&
        ba.bgElement != null &&
        projectRef.current.layout.background.imageSource === 'custom',
      'bgUrl=' +
        (ba.bgUrl != null) +
        ' bgElement=' +
        (ba.bgElement != null) +
        ' source=' +
        projectRef.current.layout.background.imageSource
    )
    // 封面走 dataURL → Image 异步解码，等待就绪
    const coverWait = Date.now()
    while (!projectRef.current.assets.coverElement && Date.now() - coverWait < 5000) {
      await sleep(150)
    }
    const a = projectRef.current.assets
    add('封面恢复', a.coverElement != null, a.coverElement ? '封面已恢复' : '封面缺失')
    const audioWait = Date.now()
    while (pbRef.current.status !== 'ready' && Date.now() - audioWait < 15000) {
      await sleep(150)
    }
    add(
      '音频恢复',
      pbRef.current.status === 'ready' && Math.abs(pbRef.current.duration - 3) < 0.5,
      'status=' + pbRef.current.status + ' 时长=' + pbRef.current.duration.toFixed(2) + 's'
    )
    // 附加层恢复（0.8.0）：层配置 + 内嵌图像都在项目文件里（smoke 保存前添加了两层）
    const ovWait = Date.now()
    while (
      (Object.keys(projectRef.current.assets.overlayImages ?? {}).length < 2 ||
        !Object.values(projectRef.current.assets.overlayImages ?? {}).every((v) => v.element)) &&
      Date.now() - ovWait < 6000
    ) {
      await sleep(150)
    }
    const ovAssets = projectRef.current.assets.overlayImages ?? {}
    const ovCount = Object.keys(ovAssets).length
    const ovLayerCount = projectRef.current.layout.overlayLayers.length
    add(
      '附加层恢复',
      ovLayerCount === 2 &&
        ovCount === 2 &&
        projectRef.current.layout.overlayLayers.every((o) => ovAssets[o.id]?.element != null),
      '层数=' +
        ovLayerCount +
        ' 图像=' +
        ovCount +
        ' 全部解码=' +
        Object.values(ovAssets).every((v) => v.element != null)
    )
    // 0.9.0 图层状态恢复（锁定/隐藏/自定义顺序）
    {
      const rl = projectRef.current.layout.layers
      const mainSt = rl?.find((l) => l.id === 'main')
      const vizSt = rl?.find((l) => l.id === 'visualizer')
      const vizIdx = rl?.findIndex((l) => l.id === 'visualizer') ?? -1
      const artistIdx = rl?.findIndex((l) => l.id === 'artist') ?? -1
      const layerOk =
        rl != null &&
        mainSt?.locked === true &&
        vizSt?.hidden === true &&
        vizIdx >= 0 &&
        artistIdx >= 0 &&
        vizIdx < artistIdx
      add(
        '图层状态恢复',
        layerOk,
        'layers=' +
          (rl?.length ?? 0) +
          ' main.locked=' +
          (mainSt?.locked ?? false) +
          ' viz.hidden=' +
          (vizSt?.hidden ?? false) +
          ' viz@' +
          vizIdx
      )
    }
    // 自定义字体恢复（0.8.0）：路径引用 → 重建 File（FontFace 由 useCustomFont 注册）
    if (fres.ok && fres.buffer) {
      const fontWait = Date.now()
      while (projectRef.current.assets.fontFile == null && Date.now() - fontWait < 5000) {
        await sleep(150)
      }
      add(
        '字体恢复',
        projectRef.current.assets.fontFile?.name === 'arial.ttf',
        'font=' + (projectRef.current.assets.fontFile?.name ?? 'null')
      )
    } else {
      add('字体恢复', true, '跳过（未读取到系统字体样本 arial.ttf）')
    }
    // 二次保存必须使用加载后的素材来源，防止只是复用了旧的 File 或缓存图像。
    const clean = !projectRef.current.dirty
    project.updateTextGlobal('artist', { text: '二次保存' })
    const saved = await project.saveProjectSilent()
    const reopened = await window.api.project.load()
    const again = reopened.json ? (JSON.parse(reopened.json) as typeof pf) : null
    const preserved = (['cover', 'backgroundImage', 'overlays', 'audio', 'font'] as const).every(
      (key) => JSON.stringify(again?.[key]) === JSON.stringify(pf[key])
    )
    add(
      '再次保存保留素材和外部路径',
      clean && saved && preserved && again?.layout.texts.artist.text === '二次保存',
      `初始无修改=${clean}，保存成功=${saved}，素材一致=${preserved}`
    )
    // 新建项目：应回到默认布局并清空素材
    project.resetProject()
    // 竞态防护：轮询等待 reset 的异步提交完成（曾偶发读到旧状态）
    const resetWait = Date.now()
    let nl = projectRef.current.layout
    let na = projectRef.current.assets
    while (
      (nl.texts.songTitle.text !== '歌曲名' || na.audioFile != null) &&
      Date.now() - resetWait < 3000
    ) {
      await sleep(120)
      nl = projectRef.current.layout
      na = projectRef.current.assets
    }
    add(
      '新建重置',
      nl.texts.songTitle.text === '歌曲名' &&
        na.coverUrl == null &&
        na.audioFile == null &&
        na.bgUrl == null &&
        (nl.overlayLayers ?? []).length === 0 &&
        Object.keys(na.overlayImages ?? {}).length === 0,
      '歌名=' +
        nl.texts.songTitle.text +
        ' 封面=' +
        (na.coverUrl != null) +
        ' 音频=' +
        (na.audioFile?.name ?? 'null') +
        ' 附加层=' +
        (nl.overlayLayers ?? []).length
    )
    add('新建后未脏', !projectRef.current.dirty, 'dirty=' + projectRef.current.dirty)
    // 关闭守卫关键路径：保存后脏标记必须是 false（曾因 hasBg 字段漂移恒为 true）
    return { ok: checks.every((c) => c.pass), checks }
  }
  return () => {
    delete window.__runProjectSmoke
  }
}
