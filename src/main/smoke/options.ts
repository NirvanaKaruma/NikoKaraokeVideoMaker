/** 环境变量 smoke 通道：portable 启动器不转发 argv，env 会被继承（NIKO_SMOKE=detect|bench|project|visual|export:720p@8|download:default） */
const smokeEnv = process.env['NIKO_SMOKE'] ?? ''
/** smoke 报告输出目录（portable 启动器会把 cwd 改到临时解压目录，退出即删，故必须可指定） */
export const smokeDir = process.env['NIKO_SMOKE_DIR'] ?? process.cwd()

export const isSmokeTest = process.argv.includes('--smoke-test') || smokeEnv === 'test'
/** smoke-visual 模式：加载渲染页后截图舞台，写入 smoke-stage.png 并退出（M2 无头目视自测） */
export const isSmokeVisual = process.argv.includes('--smoke-visual') || smokeEnv === 'visual'
/** smoke-export 模式：无头端到端导出（--smoke-export=720p,1080p@35 / NIKO_SMOKE=export:720p,1080p@35） */
const exportArgFromEnv = smokeEnv.startsWith('export:')
  ? '--smoke-export=' + smokeEnv.slice(7)
  : undefined
const smokeExportArg = process.argv.find((a) => a.startsWith('--smoke-export=')) ?? exportArgFromEnv
export const isSmokeExport = smokeExportArg !== undefined

/** smoke-bench：GPU 加速基准（硬件 vs 软件 30 帧实测）落盘 */
export const isSmokeBench = process.argv.includes('--smoke-bench') || smokeEnv === 'bench'
/** smoke-project：项目保存/加载自测 */
export const isSmokeProject = process.argv.includes('--smoke-project') || smokeEnv === 'project'
/** smoke-time（1.0.0 T10a）：时间轴预览端到端——关键帧/片段切换像素断言 + 引擎插值断言 */
export const isSmokeTime = process.argv.includes('--smoke-time') || smokeEnv === 'time'
/** smoke-probe（1.0.0 T10b）：慢盘背压探针（NIKO_SMOKE_PROBE_RATE=字节/秒 限速）——窗口×队列×内存 */
export const isSmokeProbe = process.argv.includes('--smoke-probe') || smokeEnv === 'probe'
/** smoke-detect：只做三源检测并落盘（来源矩阵测试用，配合 PATH 操控） */
export const isSmokeDetect = process.argv.includes('--smoke-detect') || smokeEnv === 'detect'
/** smoke-download：走一遍托管安装（--smoke-download=default 或完整 URL / file:// 本地镜像） */
const downloadArgFromEnv = smokeEnv.startsWith('download:')
  ? '--smoke-download=' + smokeEnv.slice(9)
  : undefined
export const smokeDownloadArg =
  process.argv.find((a) => a.startsWith('--smoke-download=')) ?? downloadArgFromEnv
export const isSmokeMode =
  isSmokeTest ||
  isSmokeVisual ||
  isSmokeExport ||
  isSmokeBench ||
  isSmokeProject ||
  isSmokeTime ||
  isSmokeProbe ||
  isSmokeDetect ||
  smokeDownloadArg !== undefined

export function parseSmokeExport(arg = smokeExportArg): {
  resolutions: string[]
  durationSec: number
} {
  const body = (arg ?? '').split('=')[1] ?? ''
  const [resPart, durPart] = body.split('@')
  return {
    resolutions: resPart ? resPart.split(',').filter(Boolean) : ['720p'],
    durationSec: durPart ? Number(durPart) : 35
  }
}

export function rendererQuery(): Record<string, string> | undefined {
  if (isSmokeVisual || isSmokeBench) return { smokeVisual: '1' }
  if (isSmokeExport) {
    // P1a 基线：fx 变体分辨率/差分模式经 query 透传（NIKO_SMOKE_FX_RES / NIKO_SMOKE_FX_MODE）
    const fxRes = process.env['NIKO_SMOKE_FX_RES']
    const fxMode = process.env['NIKO_SMOKE_FX_MODE']
    const q: Record<string, string> = { smokeExport: '1' }
    if (fxRes) q['smokeFxRes'] = fxRes
    if (fxMode) q['smokeFxMode'] = fxMode
    return q
  }
  if (isSmokeProject) return { smokeProject: '1' }
  if (isSmokeTime) return { smokeTime: '1' }
  if (isSmokeProbe) return { smokeProbe: '1' }
  return undefined
}
