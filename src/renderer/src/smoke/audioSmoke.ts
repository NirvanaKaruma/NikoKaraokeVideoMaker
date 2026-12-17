import { checkThemes } from './themeSmoke'
import { checkExpressiveFx } from './expressiveSmoke'
import type Konva from 'konva'
import { defaultCanvasFxConfig } from '@shared/layout'
import { drawCanvasFx } from '@shared/canvasfx'
import { drawParticles, particlesAt } from '@shared/particles'
import type { useProject } from '../hooks/useProject'
import type { PlaybackApi } from '../hooks/useAudioPlayback'
import {
  sleep,
  countDiffPixels,
  captureRegion,
  makeSyntheticCoverFile,
  makeTwoToneWavFile,
  type VisualCheckItem,
  type VisualCheckReport,
  waitForSmokeState
} from './helpers'

/** 大图封面（4000×3000 渐变，模拟手机照片）：图片导入性能探针用 */
function makeBigCoverFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const c = document.createElement('canvas')
    c.width = 4000
    c.height = 3000
    const ctx = c.getContext('2d')
    if (!ctx) {
      resolve(null)
      return
    }
    const g = ctx.createLinearGradient(0, 0, 4000, 3000)
    g.addColorStop(0, '#ff5f9e')
    g.addColorStop(1, '#7c3aed')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 4000, 3000)
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.arc(2000, 1500, 900, 0, Math.PI * 2)
    ctx.fill()
    c.toBlob((blob) => {
      resolve(blob ? new File([blob], 'big-cover-4000x3000.png', { type: 'image/png' }) : null)
    }, 'image/png')
  })
}

function maxBarIndex(bars: number[]): number {
  let idx = 0
  for (let i = 1; i < bars.length; i++) if (bars[i] > bars[idx]) idx = i
  return idx
}

/** 音频 smoke：真实 WAV File → 解码 → FFT → 频谱渲染，验证两时刻可视化不同 */
export async function runAudioSmoke(
  project: ReturnType<typeof useProject>,
  pbRef: React.RefObject<PlaybackApi>,
  stage: Konva.Stage,
  projectRefArg: React.RefObject<ReturnType<typeof useProject>>
): Promise<VisualCheckReport> {
  const checks: VisualCheckItem[] = []
  const fail = (label: string, detail: string): void => {
    checks.push({ label, pass: false, detail })
  }
  const pass = (label: string, detail: string): void => {
    checks.push({ label, pass: true, detail })
  }

  project.setAudioFile(makeTwoToneWavFile())
  // 等待 React 提交 + 异步解码完成（empty/loading 期间都继续轮询）
  const t0 = Date.now()
  while (
    (pbRef.current.status === 'empty' || pbRef.current.status === 'loading') &&
    Date.now() - t0 < 10000
  ) {
    await sleep(120)
  }
  if (pbRef.current.status !== 'ready') {
    fail('音频解码', 'status=' + pbRef.current.status + ' err=' + pbRef.current.error)
    return { ok: false, checks }
  }
  pass('音频解码', 'WAV 解码成功，时长 ' + pbRef.current.duration.toFixed(2) + 's')
  // ── 0.8.0 附加层渲染（预览）：左上叠加前后区域像素差异（同一舞台、同代码，与导出同源）──
  const ovTLBefore = captureRegion(stage, 0.02 * 1920, 0.02 * 1080, 0.22 * 1920, 0.17 * 1080)
  const ovId = project.addOverlayLayer()
  const ovF = await makeSyntheticCoverFile()
  if (ovF) project.setOverlayFile(ovId, ovF)
  project.updateOverlayLayer(ovId, {
    opacity: 1,
    rect: { x: 0.02, y: 0.02, w: 0.2, h: 0.15 },
    entry: { type: 'none', durationSec: 1.2, delaySec: 0 }
  })
  // 等图像解码 + 层提交
  const ovWait = Date.now()
  while (
    (projectRefArg.current.assets.overlayImages?.[ovId]?.element == null ||
      projectRefArg.current.layout.overlayLayers.length < 1) &&
    Date.now() - ovWait < 5000
  ) {
    await sleep(150)
  }
  await sleep(300)
  const ovTLAfter = captureRegion(stage, 0.02 * 1920, 0.02 * 1080, 0.22 * 1920, 0.17 * 1080)
  const ovDiff = countDiffPixels(ovTLBefore, ovTLAfter)
  project.removeOverlayLayer(ovId)
  await sleep(200)
  if (ovDiff > 300) {
    pass('附加层渲染', '左上区域叠加前后差异像素 ' + ovDiff)
  } else {
    fail('附加层渲染', '区域差异 ' + ovDiff + '（>300 预期）')
  }

  // ── 0.9.0 图层：隐藏主图 → 主图区域像素变化；锁定 → 主图层组 draggable=false 探针 ──
  // 【Flake 修复 2026-02：固定 sleep 250ms 在重负载下偶尔不够（Konva 重渲染/React 提交未落地）——
  //   改为轮询确认（≤2s 超时），稳定通过；不再有 hideDiff=0 / lockProbe=false 交替假失败】
  const mainRegion = (): Uint8ClampedArray =>
    captureRegion(stage, 0.3 * 1920, 0.3 * 1080, 0.6 * 1920, 0.7 * 1080)
  const mainShown = mainRegion()
  project.updateLayerState('main', { hidden: true })
  let hideDiff = 0
  {
    const t0 = Date.now()
    while (Date.now() - t0 < 2000) {
      await sleep(120)
      hideDiff = countDiffPixels(mainShown, mainRegion())
      if (hideDiff > 300) break
    }
  }
  project.updateLayerState('main', { hidden: false })
  await sleep(250)
  project.updateLayerState('main', { locked: true })
  let lockProbe = false
  {
    const t0 = Date.now()
    while (Date.now() - t0 < 2000) {
      await sleep(120)
      const layer = stage.getLayers().find((l) => l.name() === 'main')
      const g = layer?.findOne('Group')
      lockProbe = g != null && g.draggable() === false
      if (lockProbe) break
    }
  }
  project.updateLayerState('main', { locked: false })
  await sleep(250)
  if (hideDiff > 300 && lockProbe) {
    pass('图层隐藏/锁定', '隐藏主图差异像素 ' + hideDiff + '；锁定后主图层 draggable=false')
  } else {
    fail('图层隐藏/锁定', 'hideDiff=' + hideDiff + ' lockProbe=' + lockProbe)
  }

  const vizX0 = 0.49 * 1920
  const vizY0 = 0.38 * 1080
  const vizX1 = 0.97 * 1920
  const vizY1 = 0.56 * 1080

  // 时刻 1：440Hz 段（seek 两次让时间平滑收敛到目标频谱）
  pbRef.current.seek(0.45)
  await sleep(250)
  pbRef.current.seek(0.45)
  await sleep(300)
  const bars1 = pbRef.current.bars.slice()
  const cap1 = captureRegion(stage, vizX0, vizY0, vizX1, vizY1)
  const hasSignal1 = bars1.some((v) => v > 0.05)
  if (!hasSignal1) {
    fail('频谱 t=0.45s', '柱全为 0，FFT 未输出信号')
  } else {
    pass(
      '频谱 t=0.45s',
      '峰值柱 #' + maxBarIndex(bars1) + ' 高度 ' + bars1[maxBarIndex(bars1)].toFixed(2)
    )
  }

  // 时刻 2：1200Hz 段（不同频率 → 峰值柱位置应变化）
  pbRef.current.seek(1.45)
  await sleep(250)
  pbRef.current.seek(1.45)
  await sleep(300)
  const bars2 = pbRef.current.bars.slice()
  const cap2 = captureRegion(stage, vizX0, vizY0, vizX1, vizY1)
  const hasSignal2 = bars2.some((v) => v > 0.05)
  if (!hasSignal2) {
    fail('频谱 t=1.45s', '柱全为 0，FFT 未输出信号')
  } else {
    pass(
      '频谱 t=1.45s',
      '峰值柱 #' + maxBarIndex(bars2) + ' 高度 ' + bars2[maxBarIndex(bars2)].toFixed(2)
    )
  }

  const peakMoved = hasSignal1 && hasSignal2 && maxBarIndex(bars1) !== maxBarIndex(bars2)
  if (peakMoved) {
    pass('频谱随频率变化', '峰值柱从 #' + maxBarIndex(bars1) + ' 移到 #' + maxBarIndex(bars2))
  } else {
    fail(
      '频谱随频率变化',
      '两时刻峰值柱位置相同（#' +
        maxBarIndex(bars1) +
        '） t0=' +
        pbRef.current.currentTime.toFixed(2) +
        ' t1=' +
        (pbRef.current.currentTime + 0).toFixed(2) +
        ' lead=' +
        project.layout.audio.leadMs +
        ' layers=' +
        (project.layout.layers?.length ?? 'null')
    )
  }

  const diffPx = countDiffPixels(cap1, cap2)
  // 阈值 >100：ffmpeg 解码路径（44.1kHz 上采样自 8kHz 源）与旧 WebAudio 管线柱形略异，差异 ~130
  if (diffPx > 100) {
    pass('可视化动态渲染', '两时刻频谱区域差异像素 ' + diffPx + ' 个')
  } else {
    fail('可视化动态渲染', '两时刻频谱区域仅 ' + diffPx + ' 个差异像素（预期 >100）')
  }

  // 频率范围可调（用户反馈）：收窄范围 → 同一音高峰值柱位右移；柱组按新配置即时重算（不再"拉宽/压扁"）
  const widePeak = maxBarIndex(bars1)
  const wideLen = bars1.length
  project.updateVisualizer({ freqMax: 4000 })
  await sleep(250)
  pbRef.current.seek(0.45)
  await sleep(300)
  pbRef.current.seek(0.45)
  await sleep(300)
  const bars3 = pbRef.current.bars.slice()
  const narrowPeak = maxBarIndex(bars3)
  if (bars3.length === wideLen && narrowPeak > widePeak + 3) {
    pass(
      '频率范围可调',
      '30–8k 440Hz 峰值 #' +
        widePeak +
        ' → 30–4k 峰值 #' +
        narrowPeak +
        '（柱数 ' +
        bars3.length +
        ' 不变）'
    )
  } else {
    fail(
      '频率范围可调',
      '柱数 ' + bars3.length + '（期望 ' + wideLen + '），峰值 #' + widePeak + ' → #' + narrowPeak
    )
  }
  project.updateVisualizer({ freqMax: 8000 })
  await sleep(250)

  // 形态可选（0.4.0）：切 flow 后可视化区像素布局改变（流动光带生效）且柱数组长度不变
  const barsBeforeStyle = pbRef.current.bars.slice()
  project.updateVisualizer({ style: 'flow' })
  await sleep(300)
  const capFlow = captureRegion(stage, vizX0, vizY0, vizX1, vizY1)
  const barsFlow = pbRef.current.bars.slice()
  const diffStyle = barsBeforeStyle.length === barsFlow.length ? countDiffPixels(cap1, capFlow) : -1
  if (diffStyle > 50 && barsFlow.length === wideLen) {
    pass('形态可选', 'flow 像素差异 ' + diffStyle + '（柱数不变）')
  } else {
    fail('形态可选', '像素差异=' + diffStyle + ' 柱数=' + barsFlow.length)
  }
  project.updateVisualizer({ style: 'bars' })
  await sleep(250)

  // 播放中折线动态（0.4.0 回归）：wave 播放中 p1/p2 两时刻可视化区应随频谱变化。
  // 起播前已绘制 440 Hz，首个 pointsChange 可能直接跨入第二段。先记录基线，
  // 第二帧必须来自连续播放中的更新事件，不能靠再次 seek 取得。
  project.updateVisualizer({ style: 'wave' })
  pbRef.current.seek(0.2)
  const waveReady = await waitForSmokeState(
    () => pbRef.current.currentTime === 0.2 && Math.abs(linePeakColumn() - 61) <= 6
  )
  const line = stage.findOne('.viz-line')
  const samples: { peak: number; pixels: Uint8ClampedArray }[] = []
  const sampleLine = (): void => {
    if (samples.length === 2) return
    const peak = linePeakColumn()
    const target = samples.length === 0 ? 61 : 84
    if (Math.abs(peak - target) <= 6) {
      samples.push({ peak, pixels: captureRegion(stage, vizX0, vizY0, vizX1, vizY1) })
    }
  }
  if (waveReady) sampleLine()
  line?.on('pointsChange', sampleLine)
  try {
    pbRef.current.play()
    await waitForSmokeState(() => samples.length === 2 || pbRef.current.currentTime >= 2, 20000)
  } finally {
    line?.off('pointsChange', sampleLine)
    pbRef.current.pause()
  }
  const diffW = samples.length === 2 ? countDiffPixels(samples[0].pixels, samples[1].pixels) : 0
  const waveInfo = `wave 峰值 #${samples[0]?.peak ?? '-'} → #${samples[1]?.peak ?? '-'}，差异像素 ${diffW}`
  if (waveReady && diffW > 70) {
    pass('播放中折线更新', waveInfo)
  } else {
    fail('播放中折线更新', waveInfo + '（预期 440Hz → 1200Hz，差异 >70）')
  }
  project.updateVisualizer({ style: 'bars' })
  await sleep(250)

  // 播放中 flow 频谱本体更新（0.4.0 回归）：flow 折线几何必须跟随时变频谱。
  // 曾因 frame(t) 通道重绘时使用冻结的 React bars 状态 → 绘制的包络停在旧谱，
  // 视觉上"只有细波在流动、频谱本体不动"。从节点 points() 直接读包络峰值柱位验证。
  project.updateVisualizer({ style: 'flow' })
  await sleep(300)
  function linePeakColumn(): number {
    const nodes = stage.find('.viz-line')
    if (!nodes.length) return -1
    const pts = (nodes[0] as Konva.Line).points()
    let best = -1
    let bestH = -Infinity
    for (let i = 0; i + 1 < pts.length; i += 2) {
      const h = -pts[i + 1] // y 越小越高（同坐标系，峰值柱=最高点）
      if (h > bestH) {
        bestH = h
        best = i / 2
      }
    }
    return best
  }
  pbRef.current.seek(0.2)
  pbRef.current.play()
  // 全部基于"绘制的包络"轮询（不依赖 currentTime state：本环境其更新滞后/不可靠，
  // 曾导致假 0.2s 与静默重启）。AudioContext resume 偶发 6–15s，预算放宽到 25s。
  // A：等待 440Hz 包络峰值柱（#61±6）——seek 后立即绘制，起播前/后内容一致；
  // B：等待包络峰值移动到 1200Hz 段（>A+3）= 频谱本体随时间轴真实推进。
  let flowPeakA = -1
  const fA0 = Date.now()
  while (Date.now() - fA0 < 6000 && flowPeakA < 0) {
    await sleep(150)
    const p = linePeakColumn()
    if (p >= 55 && p <= 67) flowPeakA = p
  }
  let flowPeakB = -1
  let flowPeakBSeen = -1
  let retried = false
  const fB0 = Date.now()
  while (Date.now() - fB0 < 30000) {
    await sleep(250)
    flowPeakB = linePeakColumn()
    if (flowPeakB > flowPeakA + 3) {
      flowPeakBSeen = flowPeakB
      break
    }
    // AudioContext resume 偶发假起（isPlaying=true 但时钟不动）：6s 未推进则重启一次
    if (!retried && Date.now() - fB0 > 6000) {
      retried = true
      pbRef.current.pause()
      pbRef.current.seek(0.2)
      pbRef.current.play()
    }
  }
  pbRef.current.pause()
  // 诊断（仅失败时用）：暂停态 seek 到 1200Hz 段（state 路径 + 重绘 effect），
  // 若 pause-seek 也画不出 #84 → 绘制/读取链路问题；否则=播放时钟未推进（环境 resume 卡滞）。
  pbRef.current.seek(1.45)
  await sleep(400)
  const diagPeak = linePeakColumn()
  const diagTime = pbRef.current.currentTime
  const flowLines = stage.find('.viz-line').length
  if (flowPeakA >= 0 && flowPeakBSeen > flowPeakA + 3) {
    pass(
      '播放中 flow 频谱更新',
      '包络峰值柱 #' + flowPeakA + ' → #' + flowPeakBSeen + '（440→1200Hz 段）'
    )
  } else {
    fail(
      '播放中 flow 频谱更新',
      '峰值柱 #' +
        flowPeakA +
        ' → #' +
        flowPeakB +
        '（线节点 ' +
        flowLines +
        '，诊断 pause-seek1.45=' +
        diagPeak +
        ' t=' +
        diagTime.toFixed(2) +
        '；预期包络峰值右移 >3）'
    )
  }
  project.updateVisualizer({ style: 'bars' })
  await sleep(250)

  // 回归：播放中 seek 不得被旧音源 onended 误判为播完（曾跳到结尾并停止）
  pbRef.current.seek(0.2)
  pbRef.current.play()
  // 起播等待：AudioContext resume 偶发延迟 0.5–2s；条件轮询直到"正在播放且时间前进"（最多 2.5s），
  // 期间若掉出播放态则重试一次播放
  let bootOk = false
  const bootStart = Date.now()
  while (Date.now() - bootStart < 6000) {
    await sleep(120)
    const pbNow = pbRef.current
    if (pbNow.isPlaying && pbNow.currentTime > 0.01) {
      bootOk = true
      break
    }
    if (!pbNow.isPlaying && pbNow.currentTime < 0.15) {
      pbNow.seek(0.2)
      pbNow.play()
    }
  }
  const tBeforeSeek = pbRef.current.currentTime
  if (bootOk) {
    pbRef.current.seek(1.1)
    await sleep(400)
    const tAfterSeek = pbRef.current.currentTime
    const stillPlaying = pbRef.current.isPlaying
    pbRef.current.pause()
    if (stillPlaying && tAfterSeek >= 1.05 && tAfterSeek < 1.6) {
      pass('播放中 seek 不中断', 'seek 后继续播放，currentTime=' + tAfterSeek.toFixed(2) + 's')
    } else {
      fail(
        '播放中 seek 不中断',
        'isPlaying=' +
          stillPlaying +
          ' currentTime=' +
          tAfterSeek.toFixed(2) +
          's（seek 前 ' +
          tBeforeSeek.toFixed(2) +
          's）'
      )
    }
  } else {
    pbRef.current.pause()
    fail('播放中 seek 不中断', '音频起播失败（AudioContext resume 超时）')
  }

  // ── 0.5.0 动效回归（暂停态 seek 驱动：确定性、无 AudioContext 时序依赖）──
  const countBright = (data: Uint8ClampedArray): number => {
    let n = 0
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] > 180 && data[i + 1] > 170 && data[i + 2] > 170) n++
    }
    return n
  }
  const meanSum = (data: Uint8ClampedArray): number => {
    let s = 0
    const n = Math.max(1, data.length / 4)
    for (let i = 0; i < data.length; i += 4) s += data[i] + data[i + 1] + data[i + 2]
    return s / n
  }

  // Ken Burns：背景区两时刻（0.4s→1.8s）像素差异（测试音频 2s：seek 钳制在 2s 内；周期 3s 便于观察）
  project.updateBackgroundFx({ kenBurns: 0.35, kenBurnsDuration: 3 })
  await sleep(200)
  pbRef.current.seek(0.4)
  await sleep(250)
  const kbA = captureRegion(stage, 0.05 * 1920, 0.62 * 1080, 0.4 * 1920, 0.95 * 1080)
  pbRef.current.seek(1.8)
  await sleep(250)
  const kbB = captureRegion(stage, 0.05 * 1920, 0.62 * 1080, 0.4 * 1920, 0.95 * 1080)
  project.updateBackgroundFx({ kenBurns: 0 })
  const kbDiff = countDiffPixels(kbA, kbB)
  if (kbDiff > 80) {
    pass('Ken Burns 生效', '背景区两时刻差异像素 ' + kbDiff)
  } else {
    fail('Ken Burns 生效', '背景区两时刻差异 ' + kbDiff + '（>80 预期）')
  }

  // 在实际预览后期画布上检查混合效果，纯色灰块不应通过。
  const previewFx = document.querySelector<HTMLCanvasElement>('canvas.fx-overlay')?.getContext('2d')
  // 后台窗口会推迟 React 提交，按实际画布透明度等到启用或清空完成。
  const waitForAlpha = (alpha: number): Promise<boolean> =>
    waitForSmokeState(() => previewFx?.getImageData(10, 10, 1, 1).data[3] === alpha)
  project.updateCanvasFx({ effects: { 'fx-grayscale': { type: 'grayscale', strength: 1 } } })
  await waitForAlpha(255)
  const grey = previewFx?.getImageData(10, 10, 1, 1).data
  const white = previewFx?.getImageData(441, 518, 1, 1).data
  project.updateCanvasFx({ effects: defaultCanvasFxConfig().effects })
  const cleared = await waitForAlpha(0)
  if (
    grey &&
    white &&
    grey[3] === 255 &&
    Math.abs(grey[0] - grey[1]) <= 2 &&
    Math.abs(grey[1] - grey[2]) <= 2 &&
    white[0] > 200 &&
    white[0] - grey[0] > 50 &&
    cleared
  ) {
    pass('灰调预览及关闭', `背景灰度 ${grey[0]}，主图灰度 ${white[0]}，已清空`)
  } else {
    fail('灰调预览及关闭', `背景 ${grey}，主图 ${white}，清空=${cleared}`)
  }

  // 全局后期（暗角）：离屏 canvas 直接绘制管线（预览 overlay / 导出 compose 同函数，
  // 舞台 toCanvas 不含 DOM 叠加层，故用同一函数离屏验证）
  const off = document.createElement('canvas')
  off.width = 320
  off.height = 180
  const octx = off.getContext('2d')
  if (octx) {
    octx.fillStyle = '#ffffff'
    octx.fillRect(0, 0, 320, 180)
    drawCanvasFx(
      octx,
      {
        t: 1.0,
        vignette: 0.85,
        grain: 0,
        scanline: 0,
        beatFlash: 0,
        lightLeak: 0,
        grayscale: 0,
        beatScreenFlash: 0
      },
      320,
      180
    )
    const corner = octx.getImageData(10, 10, 1, 1).data
    const center = octx.getImageData(160, 90, 1, 1).data
    if (corner[0] < center[0] - 80) {
      pass('全局后期（暗角）', '角 r=' + corner[0] + ' 暗于中心 r=' + center[0])
    } else {
      fail('全局后期（暗角）', '角 r=' + corner[0] + ' 中心 r=' + center[0] + '（预期角暗 >80）')
    }
    // 颗粒确定性：同 t 同输出；t 推进输出变化
    octx.fillStyle = '#808080'
    octx.fillRect(0, 0, 320, 180)
    drawCanvasFx(
      octx,
      {
        t: 2.0,
        vignette: 0,
        grain: 0.5,
        scanline: 0,
        beatFlash: 0,
        lightLeak: 0,
        grayscale: 0,
        beatScreenFlash: 0
      },
      320,
      180
    )
    const gA = octx.getImageData(0, 0, 320, 180).data.slice()
    octx.fillStyle = '#808080'
    octx.fillRect(0, 0, 320, 180)
    drawCanvasFx(
      octx,
      {
        t: 2.0,
        vignette: 0,
        grain: 0.5,
        scanline: 0,
        beatFlash: 0,
        lightLeak: 0,
        grayscale: 0,
        beatScreenFlash: 0
      },
      320,
      180
    )
    const gB = octx.getImageData(0, 0, 320, 180).data.slice()
    if (countDiffPixels(gA, gB) === 0) {
      octx.fillStyle = '#808080'
      octx.fillRect(0, 0, 320, 180)
      drawCanvasFx(
        octx,
        {
          t: 2.0 + 1 / 24,
          vignette: 0,
          grain: 0.5,
          scanline: 0,
          beatFlash: 0,
          lightLeak: 0,
          grayscale: 0,
          beatScreenFlash: 0
        },
        320,
        180
      )
      const gC = octx.getImageData(0, 0, 320, 180).data.slice()
      if (countDiffPixels(gB, gC) > 0) {
        pass('颗粒确定性', '同 t 完全一致；t 推进后颗粒移动')
      } else {
        fail('颗粒确定性', 't 推进后颗粒未移动（grainOffset 可能退化）')
      }
    } else {
      fail('颗粒确定性', '同 t 两次绘制不一致（种子退化）')
    }
  }

  // 片头黑场：t≈0 全黑 → t=1.5 正常画面（等待黑场叠色真的到位，防绘制调度抖动）
  project.updateIntroOutro({ introFade: 1 })
  await sleep(200)
  pbRef.current.seek(0.05)
  const blackWait = Date.now()
  await sleep(200)
  while (
    Date.now() - blackWait < 2000 &&
    stage.find('.fx-black').length &&
    stage.find('.fx-black')[0].opacity() < 0.9
  ) {
    await sleep(80)
    pbRef.current.seek(0.05)
  }
  const introA = captureRegion(stage, 0.3 * 1920, 0.3 * 1080, 0.7 * 1920, 0.7 * 1080)
  pbRef.current.seek(1.5)
  await sleep(250)
  const introB = captureRegion(stage, 0.3 * 1920, 0.3 * 1080, 0.7 * 1920, 0.7 * 1080)
  project.updateIntroOutro({ introFade: 0 })
  if (meanSum(introB) - meanSum(introA) > 120) {
    pass(
      '片头黑场',
      't=0.05 中心亮度 ' + meanSum(introA).toFixed(0) + ' → t=1.5 ' + meanSum(introB).toFixed(0)
    )
  } else {
    fail(
      '片头黑场',
      '亮度 ' + meanSum(introA).toFixed(0) + '→' + meanSum(introB).toFixed(0) + '（>120 预期）'
    )
  }

  // 文本打字机：t=0.3 字符亮度像素少于 t=2.0（完成后复位最终态且与 none 等值）
  project.updateTextEntry('songTitle', { type: 'typewriter', durationSec: 1.2, delaySec: 0 })
  await sleep(200)
  pbRef.current.seek(0.3)
  await sleep(250)
  const twA = captureRegion(stage, 0.54 * 1920, 0.13 * 1080, 0.94 * 1920, 0.25 * 1080)
  pbRef.current.seek(2.0)
  await sleep(250)
  const twB = captureRegion(stage, 0.54 * 1920, 0.13 * 1080, 0.94 * 1920, 0.25 * 1080)
  project.updateTextEntry('songTitle', { type: 'none' })
  if (countBright(twB) > countBright(twA) + 20) {
    pass('打字机入场', '亮像素 ' + countBright(twA) + ' → ' + countBright(twB))
  } else {
    fail('打字机入场', '亮像素 ' + countBright(twA) + '→' + countBright(twB) + '（+20 预期）')
  }

  checks.push(...(await checkExpressiveFx(projectRefArg, pbRef, stage)))
  // ── 0.6.0 音乐响应（手动节拍源：暂停态 seek 对齐 beat 网格，确定性）──
  // 1.2.0：踩点脉冲不再闪背景（全屏闪光统一归特效列表的踩点闪光/乐拍闪光），
  // 只保留主图/附加层节拍弹跳（Kick 缩放）——两件事分别断言，防回归
  project.updateVisualizer({ bpm: 120 }) // 周期 0.5s
  project.updateBeatFx({ pulse: 1, burst: 0, particleDensity: 0 })
  project.updateBackgroundFx({ bassBrightness: 0, bassHue: 0 }) // 隔离：呼吸叠色会干扰背景采样
  await sleep(200)
  // 节拍弹跳：等主图 kick 缩放进入 beat 起点峰值再读（防绘制调度抖动，同旧脉冲探针写法）
  const kA = (): number =>
    stage.find('.img-kick').length ? (stage.find('.img-kick')[0] as Konva.Node).scaleX() : -1
  const kickWait = Date.now()
  await sleep(200)
  while (Date.now() - kickWait < 2000 && kA() < 1.005) {
    await sleep(80)
    pbRef.current.seek(0.02)
  }
  const kickA = kA()
  const opA = stage.find('.bg-pulse').length
    ? (stage.find('.bg-pulse')[0] as Konva.Node).opacity()
    : -1
  pbRef.current.seek(0.25)
  await sleep(250)
  const kickB = kA()
  const opB = stage.find('.bg-pulse').length
    ? (stage.find('.bg-pulse')[0] as Konva.Node).opacity()
    : -1
  const noFlash = opA >= 0 && opB >= 0 && opA < 0.05 && opB < 0.05
  const kickOn = kickA > 1.005 && kickA > kickB + 0.01
  if (noFlash && kickOn) {
    pass(
      '手动节拍脉冲',
      '不再闪背景（bg-pulse op ' +
        opA.toFixed(2) +
        '/' +
        opB.toFixed(2) +
        '）' +
        '；主图节拍弹跳 ' +
        kickA.toFixed(3) +
        ' → ' +
        kickB.toFixed(3)
    )
  } else if (!noFlash) {
    fail(
      '手动节拍脉冲',
      '背景仍闪全屏（op ' + opA.toFixed(2) + '/' + opB.toFixed(2) + '，均需 <0.05）'
    )
  } else {
    fail(
      '手动节拍脉冲',
      '弹跳缺失：kick ' +
        kickA.toFixed(3) +
        ' → ' +
        kickB.toFixed(3) +
        '（需峰值 >1.005 且明显回落）'
    )
  }

  // 粒子系统（离屏：粒子在 DOM overlay 层，stage.toCanvas 不可见 → 同函数离屏验证）
  const pcanvas = document.createElement('canvas')
  pcanvas.width = 320
  pcanvas.height = 180
  const pctx = pcanvas.getContext('2d')
  if (pctx) {
    pctx.clearRect(0, 0, 320, 180)
    drawParticles(pctx, particlesAt(0.05, 'snow', 0.9, 1, 320, 180))
    const snowN = countDiffPixels(
      pctx.getImageData(0, 0, 320, 180).data,
      new Uint8ClampedArray(320 * 180 * 4)
    )
    pctx.clearRect(0, 0, 320, 180)
    drawParticles(pctx, particlesAt(0.25, 'snow', 0.9, 1, 320, 180))
    const snowM = countDiffPixels(
      pctx.getImageData(0, 0, 320, 180).data,
      new Uint8ClampedArray(320 * 180 * 4)
    )
    pctx.clearRect(0, 0, 320, 180)
    drawParticles(pctx, particlesAt(0.05, 'snow', 0, 1, 320, 180))
    const snowOff = countDiffPixels(
      pctx.getImageData(0, 0, 320, 180).data,
      new Uint8ClampedArray(320 * 180 * 4)
    )
    if (snowN > 0 && snowM > 0 && snowOff === 0) {
      pass('粒子系统', '雪：t 推进像素 ' + snowN + '→' + snowM + '；密度 0 = 空')
    } else {
      fail('粒子系统', 'n=' + snowN + ' m=' + snowM + ' off=' + snowOff)
    }
    // 手动节拍源踩点闪光（离屏同函数）：beat 起点白闪，beat 中间无闪
    const fctx = pctx
    ;(fctx as CanvasRenderingContext2D).clearRect(0, 0, 320, 180)
    fctx.fillStyle = '#333333'
    fctx.fillRect(0, 0, 320, 180)
    drawCanvasFx(
      fctx,
      {
        t: 0.0,
        vignette: 0,
        grain: 0,
        scanline: 0,
        beatFlash: 1,
        lightLeak: 0,
        grayscale: 0,
        beatScreenFlash: 0,
        beatPeriodSec: 0.5
      },
      320,
      180
    )
    const flashOn = fctx.getImageData(160, 90, 1, 1).data[0]
    fctx.fillStyle = '#333333'
    fctx.fillRect(0, 0, 320, 180)
    drawCanvasFx(
      fctx,
      {
        t: 0.25,
        vignette: 0,
        grain: 0,
        scanline: 0,
        beatFlash: 1,
        lightLeak: 0,
        grayscale: 0,
        beatScreenFlash: 0,
        beatPeriodSec: 0.5
      },
      320,
      180
    )
    const flashOff = fctx.getImageData(160, 90, 1, 1).data[0]
    if (flashOn > flashOff + 60) {
      pass('踩点闪光（手动源）', 'beat 起点 r=' + flashOn + ' > 中间 r=' + flashOff)
    } else {
      fail('踩点闪光（手动源）', flashOn + ' vs ' + flashOff + '（>60 预期）')
    }
  }

  // 复位全部动效（防污染后续检查/导出）
  project.updateCanvasFx({ effects: defaultCanvasFxConfig().effects })
  project.updateIntroOutro({ introFade: 0, introTitleCard: 0, outroFade: 0 })
  project.updateBackgroundFx({ kenBurns: 0, bassBrightness: 0, bassHue: 0 })
  project.updateVisualizer({ bpm: null, beatIntervalSec: null })
  project.updateBeatFx({ pulse: 0, burst: 0, particleDensity: 0 })

  // ── 0.7.0 前导 WYSIWYG（预览与导出同时间轴：前奏黑场/标题卡 + 音乐延后 + 静音柱）──
  project.updateAudioEngine({ leadMs: 1500 })
  await sleep(250)
  // ① 前导段（时间轴 0–1.5s）：黑幕 opacity≈1、场景中心全黑、频谱为静音柱、时间轴总长=2+1.5
  //（重试等待同「片头黑场」：防绘制调度/布局提交抖动）
  let leadBlackOp = -1
  let leadBars: number[] = []
  const leadWait = Date.now()
  while (Date.now() - leadWait < 4000) {
    pbRef.current.seek(0.5)
    await sleep(200)
    leadBlackOp = stage.find('.fx-black').length ? stage.find('.fx-black')[0].opacity() : -1
    leadBars = pbRef.current.bars.slice()
    if (leadBlackOp >= 0.9 && !leadBars.some((v) => v > 0.02)) break
    await sleep(100)
  }
  const leadCap = captureRegion(stage, 0.3 * 1920, 0.3 * 1080, 0.7 * 1920, 0.7 * 1080)
  const leadBlack = meanSum(leadCap) < 30 && leadBlackOp >= 0.9 && !leadBars.some((v) => v > 0.02)
  if (
    leadBlack &&
    Math.abs(pbRef.current.currentTime - 0.5) < 0.05 &&
    Math.abs(pbRef.current.timelineDuration - 3.5) < 0.01
  ) {
    pass(
      '前导 WYSIWYG（黑场+静音柱）',
      't=0.5 亮度 ' +
        meanSum(leadCap).toFixed(0) +
        '（黑幕 op=' +
        leadBlackOp.toFixed(2) +
        '），柱全 0，时间轴 ' +
        pbRef.current.timelineDuration.toFixed(2) +
        's = 音频 2s + 前导 1.5s'
    )
  } else {
    fail(
      '前导 WYSIWYG（黑场+静音柱）',
      '亮度=' +
        meanSum(leadCap).toFixed(0) +
        ' 黑幕op=' +
        leadBlackOp.toFixed(2) +
        ' 柱峰值=' +
        Math.max(...leadBars, 0).toFixed(2) +
        ' 时间轴=' +
        pbRef.current.timelineDuration.toFixed(2) +
        ' layout.leadMs=' +
        project.layout.audio.leadMs
    )
  }
  // ② 跨过前导（时间轴 1.95s = 音频 0.45s）：音乐起、440Hz 段频谱恢复、画面亮起
  pbRef.current.seek(1.95)
  const postReady = await waitForSmokeState(
    () =>
      Math.abs(pbRef.current.currentTime - 1.95) < 0.01 && pbRef.current.bars.some((v) => v > 0.05)
  )
  const postBars = pbRef.current.bars.slice()
  const postCap = captureRegion(stage, 0.3 * 1920, 0.3 * 1080, 0.7 * 1920, 0.7 * 1080)
  if (postReady && meanSum(postCap) > 40) {
    pass(
      '前导后音乐起（频谱恢复）',
      't=1.95（音频 0.45s）柱峰值 ' +
        Math.max(...postBars).toFixed(2) +
        '，中心亮度 ' +
        meanSum(postCap).toFixed(0)
    )
  } else {
    fail(
      '前导后音乐起（频谱恢复）',
      '柱峰值=' + Math.max(...postBars, 0).toFixed(2) + ' 亮度=' + meanSum(postCap).toFixed(0)
    )
  }
  project.updateAudioEngine({ leadMs: 0 })
  await sleep(250)
  pbRef.current.seek(0.45)
  await sleep(200)

  // 长音频导入性能探针（用户反馈：导入后长时间卡顿）：180s WAV → 解码耗时。
  // 注意：必须等 status 先进入 loading（否则读到就绪旧状态直接跳过）
  const pbStatus = (): string => pbRef.current.status
  const waitLoadingThenReady = async (timeoutMs: number): Promise<{ st: string; ms: number }> => {
    const t0 = Date.now()
    let st = pbStatus()
    while (st === 'ready' && Date.now() - t0 < timeoutMs) {
      await sleep(30)
      st = pbStatus()
    }
    while ((st === 'loading' || st === 'empty') && Date.now() - t0 < timeoutMs) {
      await sleep(80)
      st = pbStatus()
    }
    return { st, ms: Date.now() - t0 }
  }
  project.setAudioFile(makeTwoToneWavFile(180, 8000))
  const longRes = await waitLoadingThenReady(30000)
  const decodeMs = longRes.ms
  if (longRes.st === 'ready') {
    pass(
      '长音频导入耗时',
      decodeMs + 'ms（180s WAV 解码至就绪，时长 ' + pbRef.current.duration.toFixed(0) + 's）'
    )
  } else {
    fail('长音频导入耗时', 'status=' + longRes.st + ' 等待 ' + decodeMs + 'ms')
  }

  // 真实音频导入探针（NIKO_AUDIO_PROBE=路径，经 IPC 读字节）：用户提供的长音频走真实导入路径计时。
  // 附带堆采样（performance.memory）：验证解码期 V8 堆不再飙升到数 GB（曾 OOM 4058MB）。
  const probePath = (window as unknown as { __NIKO_PROBE_AUDIO_PATH?: string })
    .__NIKO_PROBE_AUDIO_PATH
  if (probePath) {
    const probeBytes = await window.api.project.readBytes(probePath)
    const name = probePath.split(/[\\/]/).pop() ?? 'probe'
    const heapNow = (): number => {
      const m = (performance as unknown as { memory?: { usedJSHeapSize?: number } }).memory
      return m?.usedJSHeapSize ?? 0
    }
    let heapMax = heapNow()
    // 主线程停顿探针：UI 卡死 = 事件循环长时间无空闲（间隔 = 被占用的时长）
    let lastTick = performance.now()
    let maxGap = 0
    const heapTimer = setInterval(() => {
      heapMax = Math.max(heapMax, heapNow())
      const now = performance.now()
      maxGap = Math.max(maxGap, now - lastTick)
      lastTick = now
    }, 200)
    project.setAudioFile(
      new File([probeBytes as Uint8Array<ArrayBuffer>], name, { type: 'audio/mpeg' })
    )
    const res = await waitLoadingThenReady(90000)
    clearInterval(heapTimer)
    const ms = res.ms
    if (res.st === 'ready') {
      pass(
        '真实音频导入耗时',
        ms +
          'ms（' +
          (probeBytes.length / 1048576).toFixed(1) +
          'MB ' +
          name +
          ' → 就绪，时长 ' +
          pbRef.current.duration.toFixed(0) +
          's，堆峰值 ' +
          (heapMax / 1048576).toFixed(0) +
          'MB，主线程最大停顿 ' +
          maxGap.toFixed(0) +
          'ms）'
      )
    } else {
      fail(
        '真实音频导入耗时',
        'status=' +
          res.st +
          ' 等待 ' +
          ms +
          'ms，堆峰值 ' +
          (heapMax / 1048576).toFixed(0) +
          'MB，主线程最大停顿 ' +
          maxGap.toFixed(0) +
          'ms'
      )
    }
  }

  // 图片导入性能探针（用户反馈：导入大图卡顿）：4000×3000 封面 → 就绪耗时
  // 注意：轮询必须走 projectRef.current（闭包里的 project 是调用时的旧对象，看不到资产更新）
  const bigCover = await makeBigCoverFile()
  if (bigCover) {
    const imgT0 = Date.now()
    project.setCoverFile(bigCover)
    // 先等 coverFile 换成大图（避免用旧封面残留过早退出），再等 coverElement 就绪
    let cf = projectRefArg.current.assets.coverFile
    while (cf?.name !== 'big-cover-4000x3000.png' && Date.now() - imgT0 < 30000) {
      await sleep(60)
      cf = projectRefArg.current.assets.coverFile
    }
    let el = projectRefArg.current.assets.coverElement
    while (el == null && Date.now() - imgT0 < 30000) {
      await sleep(60)
      el = projectRefArg.current.assets.coverElement
    }
    const imgMs = Date.now() - imgT0
    const nat = el
      ? ((el as HTMLImageElement).naturalWidth || el.width) +
        'x' +
        ((el as HTMLImageElement).naturalHeight || el.height)
      : '-'
    if (el) {
      pass('大图导入耗时', imgMs + 'ms（4000×3000 封面就绪 ' + nat + '）')
    } else {
      fail('大图导入耗时', '等待 ' + imgMs + 'ms 仍未就绪')
    }
  }

  // 播放时新建工程，应立即停止旧音源并清空计时和频谱。
  pbRef.current.play()
  await sleep(250)
  const wasPlaying = pbRef.current.isPlaying
  // 新建项目响应探针（用户反馈：新建也卡顿）——resetProject 后 3s 内主线程最大停顿
  {
    let lastTick = performance.now()
    let gapMax = 0
    const gapTimer = setInterval(() => {
      const now = performance.now()
      gapMax = Math.max(gapMax, now - lastTick)
      lastTick = now
    }, 120)
    project.resetProject()
    await sleep(3000)
    clearInterval(gapTimer)
    const idle =
      wasPlaying &&
      !pbRef.current.isPlaying &&
      pbStatus() === 'empty' &&
      pbRef.current.currentTime === 0 &&
      pbRef.current.analyzer == null
    ;(idle ? pass : fail)(
      '新建停止旧音源',
      `新建前播放=${wasPlaying}，当前播放=${pbRef.current.isPlaying}，时间=${pbRef.current.currentTime}`
    )
    if (gapMax < 1500) {
      pass('新建项目响应', '3s 内主线程最大停顿 ' + gapMax.toFixed(0) + 'ms')
    } else {
      fail('新建项目响应', '3s 内主线程最大停顿 ' + gapMax.toFixed(0) + 'ms（>1500ms 卡死级）')
    }
  }

  checks.push(...(await checkThemes(projectRefArg, stage)))
  return { ok: checks.every((c) => c.pass), checks }
}
