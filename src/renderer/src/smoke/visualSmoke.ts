import type Konva from 'konva'
import { benchmarkEncoder } from '../export/exportVideo'
import type { SmokeContext } from './useSmoke'
import {
  sleep,
  makeSyntheticCoverFile,
  type VisualCheckItem,
  type VisualCheckReport,
  stageGeometry
} from './helpers'

import { runAudioSmoke } from './audioSmoke'
/** 无头像素校验：对舞台 toCanvas 取样，验证四层布局落位 */
function runVisualChecks(stage: Konva.Stage): VisualCheckReport {
  const checks: VisualCheckItem[] = []
  const fail = (label: string, detail: string): void => {
    checks.push({ label, pass: false, detail })
  }
  const pass = (label: string, detail: string): void => {
    checks.push({ label, pass: true, detail })
  }
  const { ctx, scale, offX, offY } = stageGeometry(stage)
  if (!ctx) {
    return { ok: false, checks: [{ label: 'canvas', pass: false, detail: 'getContext 失败' }] }
  }
  const sample = (x: number, y: number): number[] => {
    const d = ctx.getImageData(
      Math.round(x * scale + offX),
      Math.round(y * scale + offY),
      1,
      1
    ).data
    return [d[0], d[1], d[2], d[3]]
  }
  const countIn = (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    pred: (r: number, g: number, b: number) => boolean
  ): number => {
    const img = ctx.getImageData(
      Math.round(x0 * scale + offX),
      Math.round(y0 * scale + offY),
      Math.max(1, Math.round((x1 - x0) * scale)),
      Math.max(1, Math.round((y1 - y0) * scale))
    ).data
    let n = 0
    for (let i = 0; i < img.length; i += 8) {
      if (pred(img[i], img[i + 1], img[i + 2])) n += 1
    }
    return n
  }

  const corner = sample(30, 30)
  if (corner[0] < 25 && corner[1] < 25 && corner[2] < 30) {
    fail('背景铺满', '左上角仍是画布底色 rgb(' + corner.slice(0, 3).join(',') + ')')
  } else {
    pass('背景铺满', '左上角 rgb(' + corner.slice(0, 3).join(',') + ')（封面铺满+模糊生效）')
  }

  const main = sample(441, 518)
  // 诊断：主图区域内占位文案灰蓝色像素（#7a808d 附近）——出现即说明封面未加载、显示的是占位框
  const placeholderN = countIn(
    0.04 * 1920,
    0.03 * 1080,
    0.42 * 1920,
    0.93 * 1080,
    (r, g, b) =>
      r > 100 && r < 160 && g > 105 && g < 165 && b > 115 && b < 175 && Math.abs(r - b) < 30
  )
  if (main[0] > 200 && main[1] > 200 && main[2] > 200) {
    pass('主图落位', '主图中心 rgb(' + main.slice(0, 3).join(',') + ') 为白色圆盘')
  } else {
    fail(
      '主图落位',
      '主图中心 rgb(' +
        main.slice(0, 3).join(',') +
        ') 非预期亮色；占位灰蓝像素 ' +
        placeholderN +
        '（>50 说明封面未加载）'
    )
  }

  // 交互回归：文本区域应可命中（曾有回归：文本框子元素全 listening=false 导致不可选中）
  const hitCheck = (() => {
    try {
      const hp = stage.getIntersection({
        x: Math.round(0.7 * 1920 * scale + offX),
        y: Math.round(0.18 * 1080 * scale + offY)
      })
      // 0.9.0：文本拆为 songTitle/artist 两个图层（z 序自由），命中校验两个名字都接受
      return !!hp && ['songTitle', 'artist'].includes(hp.getLayer()?.name() ?? '')
    } catch {
      return false
    }
  })()
  if (hitCheck) {
    pass('文本可选中', '歌名区域命中检测通过（文字层节点）')
  } else {
    fail('文本可选中', '歌名区域无命中节点（文本框不可选中）')
  }

  const textN = countIn(
    0.54 * 1920,
    0.12 * 1080,
    0.94 * 1920,
    0.36 * 1080,
    (r, g, b) => r > 200 && g > 200 && b > 200
  )
  if (textN > 60) {
    pass('文本层', '标题/作者区域检测到 ' + textN + ' 个亮文字像素')
  } else {
    fail('文本层', '标题/作者区域仅 ' + textN + ' 个亮像素（预期 >60）')
  }

  const vizN = countIn(
    0.49 * 1920,
    0.38 * 1080,
    0.97 * 1920,
    0.56 * 1080,
    (r, g, b) => (r > 180 && g < 170 && b > 110) || (g > 170 && b > 170 && r < 170)
  )
  if (vizN > 80) {
    pass('可视化层', '频谱区域检测到 ' + vizN + ' 个彩色柱像素')
  } else {
    fail('可视化层', '频谱区域仅 ' + vizN + ' 个彩色像素（预期 >80）')
  }

  const bottom = sample(960, 950)
  const bottomSum = bottom[0] + bottom[1] + bottom[2]
  if (bottomSum > 250) {
    pass('下半区留白', '底部中央 rgb(' + bottom.slice(0, 3).join(',') + ') 为背景')
  } else {
    fail('下半区留白', '底部中央 rgb(' + bottom.slice(0, 3).join(',') + ') 过暗')
  }

  return { ok: checks.every((c) => c.pass), checks }
}

export function installVisualSmoke({ projectRef, pbRef, stageRef }: SmokeContext): () => void {
  const project = projectRef.current
  void (async () => {
    const file = await makeSyntheticCoverFile()
    if (file) project.setCoverFile(file)
  })()
  window.__captureStage = () => stageRef.current?.toDataURL({ pixelRatio: 1 }) ?? ''
  window.__runVisualChecks = async () => {
    // 封面解码是异步的：等待就绪（曾多次读到占位框 → 假失败）
    const t0 = Date.now()
    while (projectRef.current.assets.coverElement == null && Date.now() - t0 < 8000) {
      await sleep(150)
    }
    return stageRef.current ? runVisualChecks(stageRef.current) : { ok: false, checks: [] }
  }
  window.__getAssetDebug = () => {
    const ce = projectRef.current.assets.coverElement
    const st = stageRef.current
    const mainLayer = st ? st.getLayers()[1] : null
    return {
      coverFile: projectRef.current.assets.coverFile?.name ?? null,
      coverUrl: projectRef.current.assets.coverUrl,
      coverElement: ce != null,
      naturalSize: ce
        ? ((ce as HTMLImageElement).naturalWidth || ce.width) +
          'x' +
          ((ce as HTMLImageElement).naturalHeight || ce.height)
        : null,
      mainImageNodes: mainLayer ? mainLayer.find('Image').length : -1,
      fillMode: projectRef.current.layout.mainImage.fillMode,
      mainRect: JSON.stringify(projectRef.current.layout.mainImage.rect)
    }
  }
  window.__runAudioSmoke = () =>
    stageRef.current
      ? runAudioSmoke(project, pbRef, stageRef.current, projectRef).catch((e) => ({
          ok: false,
          checks: [{ label: '异常', pass: false, detail: String(e) }]
        }))
      : Promise.resolve({ ok: false, checks: [] })
  window.__runEncodeBenchmark = () => benchmarkEncoder(1920, 1080)
  return () => {
    delete window.__captureStage
    delete window.__runVisualChecks
    delete window.__runAudioSmoke
    delete window.__runEncodeBenchmark
    delete window.__getAssetDebug
  }
}
