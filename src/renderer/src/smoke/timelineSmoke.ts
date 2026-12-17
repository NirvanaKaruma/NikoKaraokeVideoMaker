import { builtinTheme } from '@shared/themes'
import { resolveLayoutAt } from '@shared/timeline'
import type { SmokeContext } from './useSmoke'
import {
  sleep,
  waitForSmokeState,
  countDiffPixels,
  captureRegion,
  makeSyntheticCoverFile,
  makeTwoToneWavFile,
  type VisualCheckItem
} from './helpers'

export function installTimelineSmoke({ projectRef, stageRef, pbRef }: SmokeContext): () => void {
  window.__runTimeSmoke = async () => {
    const checks: VisualCheckItem[] = []
    const add = (label: string, ok: boolean, detail: string): void => {
      checks.push({ label, pass: ok, detail })
    }
    const pj = projectRef.current
    const st = stageRef.current
    // 0) 复位工程（烟雾持久化残留：重复段落/历史 bpm 会污染 segmentAt 断言）
    await pj.resetProject()
    await sleep(150)
    // 0.1) 音频就绪（8s 双音 WAV；预览 seek 需要时长）
    pj.setAudioFile(makeTwoToneWavFile(8, 8000))
    const t0 = Date.now()
    while (pbRef.current.status !== 'ready' && Date.now() - t0 < 30000) {
      await sleep(150)
    }
    add('音频就绪', pbRef.current.status === 'ready', 'status=' + pbRef.current.status)
    if (pbRef.current.status !== 'ready') return { ok: false, checks }
    // 0.5) 合成封面（主图需要图像元素才渲染 Image 节点——像素断言的前提）
    const cover = await makeSyntheticCoverFile()
    if (cover) pj.setCoverFile(cover)
    const tc = Date.now()
    while (projectRef.current.assets.coverElement == null && Date.now() - tc < 8000) {
      await sleep(120)
    }
    add(
      '封面就绪',
      projectRef.current.assets.coverElement != null,
      'coverElement=' + (projectRef.current.assets.coverElement != null)
    )
    // 1) 时间轴：seg1(0-4) 主图 x=0.70；seg2(4-8) 关键帧 x 0.06→0.5（linear）
    const s1 = pj.addSegment(0, 4)
    const s2 = pj.addSegment(4, 8)
    const mi = pj.layout.mainImage
    pj.updateSegmentLayout(s1, {
      mainImage: { ...mi, rect: { ...mi.rect, x: 0.7 } }
    })
    pj.updateSegmentTracks(s2, [
      {
        path: 'mainImage.rect.x',
        frames: [
          { t: 0, value: 0.06, easing: 'linear' },
          { t: 4, value: 0.5, easing: 'linear' }
        ]
      }
    ])
    await sleep(250)
    // 2) 引擎断言（纯函数：插值/段覆盖/缝隙=全局基线）
    // ⚠ pj 是启动时的旧 project 实例（layout 闭包为旧值）；读 fresh：projectRef.current
    const lay = projectRef.current.layout
    const x6 = resolveLayoutAt(lay, 6).mainImage.rect.x
    add(
      '引擎·关键帧插值',
      Math.abs(x6 - 0.28) < 0.02,
      't=6 x=' + x6.toFixed(4) + '（线性中值≈0.28）'
    )
    const x2 = resolveLayoutAt(lay, 2).mainImage.rect.x
    add('引擎·段布局覆盖', Math.abs(x2 - 0.7) < 0.001, 'seg1 x=' + x2.toFixed(4))
    const x9 = resolveLayoutAt(lay, 9).mainImage.rect.x
    add(
      '引擎·缝隙=全局基线',
      x9 === lay.mainImage.rect.x,
      't=9 x=' + x9.toFixed(4) + '（全局 ' + lay.mainImage.rect.x.toFixed(4) + '）'
    )
    // 3) 预览像素断言：captureRegion 为 1920×1080 逻辑坐标
    const region: [number, number, number, number] = [30, 10, 1160, 1040]
    if (!st) {
      add('预览·阶段就绪', false, 'stage 为空')
      return { ok: checks.every((c) => c.pass), checks }
    }
    // settle-seek：重试直到 currentTime 命中目标（机器级停顿下偶发 seek 未落地——烟测不追竞态，
    // 只对「预览像素随解析动」负责）
    const seekAndSettle = async (t: number): Promise<number> => {
      for (let i = 0; i < 4; i++) {
        pbRef.current.seek(t - 0.001)
        await sleep(300)
        if (Math.abs(pbRef.current.currentTime - t) < 0.05) break
      }
      return pbRef.current.currentTime
    }
    const curA = await seekAndSettle(4.05)
    const resolvedA = resolveLayoutAt(projectRef.current.layout, curA).mainImage.rect.x
    const capA = captureRegion(st, ...region)
    const curB = await seekAndSettle(7.75)
    const resolvedB = resolveLayoutAt(projectRef.current.layout, curB).mainImage.rect.x
    const capB = captureRegion(st, ...region)
    const dKF = countDiffPixels(capA, capB)
    add(
      '预览·关键帧像素动画',
      dKF > 5000,
      't=' +
        curA.toFixed(2) +
        '(x=' +
        resolvedA.toFixed(3) +
        ') vs t=' +
        curB.toFixed(2) +
        '(x=' +
        resolvedB.toFixed(3) +
        ') 差异像素 ' +
        dKF
    )
    const curC = await seekAndSettle(2)
    const resolvedC = resolveLayoutAt(projectRef.current.layout, curC).mainImage.rect.x
    const capC = captureRegion(st, ...region)
    const curD = await seekAndSettle(6)
    const resolvedD = resolveLayoutAt(projectRef.current.layout, curD).mainImage.rect.x
    const capD = captureRegion(st, ...region)
    const dSeg = countDiffPixels(capC, capD)
    add(
      '预览·片段切换',
      dSeg > 5000,
      't=' +
        curC.toFixed(2) +
        '(x=' +
        resolvedC.toFixed(3) +
        ') vs t=' +
        curD.toFixed(2) +
        '(x=' +
        resolvedD.toFixed(3) +
        ') 差异像素 ' +
        dSeg
    )
    // 4) 段属性过渡（v5）：s2 段首过渡 = 与相接前段 s1 直接过渡，窗口 [4, 4+2) = [4,6)
    pj.updateSegmentTransition(s2, 'in', { durationSec: 2, easing: 'linear' })
    // 状态往返等待（React 提交完成后 projectRef 刷新）
    const tTr0 = Date.now()
    while (
      !(projectRef.current.layout.timeline?.segments ?? []).some((s) => s.transitionIn) &&
      Date.now() - tTr0 < 2000
    ) {
      await sleep(100)
    }
    // t=5：p=0.5；from=s1 结尾值 0.7，to=s2 插值 0.06+0.44*(1/4)=0.17 → (0.7+0.17)/2=0.435
    const xt = resolveLayoutAt(projectRef.current.layout, 5).mainImage.rect.x
    add(
      '引擎·段落到段落过渡',
      Math.abs(xt - (0.7 + (0.17 - 0.7) * 0.5)) < 0.02,
      't=5 x=' + xt.toFixed(4) + '（期望≈0.435）'
    )
    // 捕获顺序：E（窗口内 t=4.2，p=0.1）→ F（t=5.8，p=0.9）——同一过渡窗口内两时刻差异
    const curE = await seekAndSettle(4.2)
    const resolvedE = resolveLayoutAt(projectRef.current.layout, curE).mainImage.rect.x
    const capE = captureRegion(st, ...region)
    const curF = await seekAndSettle(5.8)
    const resolvedF = resolveLayoutAt(projectRef.current.layout, curF).mainImage.rect.x
    const capF = captureRegion(st, ...region)
    const dTrans = countDiffPixels(capE, capF)
    add(
      '预览·边界过渡像素',
      dTrans > 5000,
      't=' +
        curE.toFixed(2) +
        '(x=' +
        resolvedE.toFixed(3) +
        ') vs t=' +
        curF.toFixed(2) +
        '(x=' +
        resolvedF.toFixed(3) +
        ') 差异像素 ' +
        dTrans
    )
    // 5) 段落属性变 BPM（真实 commit 路径）：选中段落 → 音乐响应面板改值 → 段快照自带 bpm
    pj.setEditSegment(s1)
    pj.updateVisualizer({ bpm: 120 })
    await sleep(200)
    pj.setEditSegment(s2)
    pj.updateVisualizer({ bpm: 60 })
    await sleep(200)
    pj.setEditSegment(null)
    // 注意：t=5 处于 s2 段首过渡窗口 [4,6)——过渡会把 bpm 一起互溶（120→60 中点 90 = 边界平滑）
    const bpmS1 = resolveLayoutAt(projectRef.current.layout, 3).visualizer.bpm
    const bpmMid = resolveLayoutAt(projectRef.current.layout, 5).visualizer.bpm
    const bpmS2 = resolveLayoutAt(projectRef.current.layout, 6.01).visualizer.bpm
    const bpmOut = resolveLayoutAt(projectRef.current.layout, 9).visualizer.bpm
    add(
      '引擎·段落属性变BPM',
      bpmS1 === 120 && bpmMid === 90 && bpmS2 === 60 && bpmOut == null,
      '段1=' +
        String(bpmS1) +
        ' 过渡中点=' +
        String(bpmMid) +
        ' 段2=' +
        String(bpmS2) +
        ' 段外=' +
        String(bpmOut)
    )
    pj.updateAudioEngine({ leadMs: 500 })
    const tail = pj.addSegment(8, 8.5)
    pj.setEditSegment(tail)
    pj.applyTheme(builtinTheme('snow'))
    pj.setEditSegment(null)
    pj.updateExport({ fps: 60 })
    await waitForSmokeState(
      () => pbRef.current.timelineDuration === 8.5 && projectRef.current.layout.export.fps === 60
    )
    pbRef.current.seek(8.5)
    await waitForSmokeState(
      () =>
        pbRef.current.currentTime === 8.5 &&
        !!st.findOne('.theme-progress') &&
        pbRef.current.bars.length === 120
    )
    const end = pbRef.current
    add(
      '末帧保留前导延长区内的独立主题',
      end.currentTime === 8.5 &&
        Math.abs(end.frameTime - (8.5 - 1 / 60)) < 1e-6 &&
        !!st.findOne('.theme-progress') &&
        end.bars.length === 120,
      '播放头 ' + end.currentTime + '，画面 ' + end.frameTime + '，柱数 ' + end.bars.length
    )
    pj.updateAudioEngine({ leadMs: 0 })
    await waitForSmokeState(() => pbRef.current.currentTime === 8 && !st.findOne('.theme-progress'))
    add(
      '缩短前导同步收回越界播放头',
      pbRef.current.currentTime === 8 && !st.findOne('.theme-progress'),
      '当前时间 ' +
        pbRef.current.currentTime +
        '，时长 ' +
        pbRef.current.timelineDuration +
        '，画面 ' +
        pbRef.current.frameTime
    )
    pj.undo()
    await waitForSmokeState(() => pbRef.current.timelineDuration === 8.5)
    add(
      '撤销前导修改不丢失尾段',
      pbRef.current.timelineDuration === 8.5 &&
        projectRef.current.layout.timeline.segments.some((s) => s.id === tail),
      '时长 ' + pbRef.current.timelineDuration
    )
    return { ok: checks.every((c) => c.pass), checks }
  }
  return () => {
    delete window.__runTimeSmoke
  }
}
