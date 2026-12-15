import { app, BrowserWindow } from 'electron'
import { writeFile } from 'fs/promises'
import { join } from 'path'
import { detectFfmpegStatus, installManagedFfmpeg, detectManagedFfmpeg } from '../ffmpeg'
import {
  smokeDir,
  smokeDownloadArg,
  isSmokeVisual,
  isSmokeBench,
  isSmokeExport,
  isSmokeTime,
  isSmokeProject,
  isSmokeTest,
  isSmokeProbe,
  isSmokeDetect
} from './options'
import { runSmokeExport } from './exportSmoke'

async function runSmokeVisual(win: BrowserWindow): Promise<void> {
  try {
    // 真实音频导入探针（NIKO_AUDIO_PROBE=音频路径）：注入路径 → smoke 经 IPC 读字节并计时
    const probePath = process.env['NIKO_AUDIO_PROBE']
    if (probePath) {
      try {
        await win.webContents.executeJavaScript(
          'window.__NIKO_PROBE_AUDIO_PATH = ' + JSON.stringify(probePath) + '; true'
        )
        console.log('[smoke-visual] 音频探针已注入:', probePath)
      } catch (err) {
        console.error('[smoke-visual] 音频探针读取失败:', err)
      }
    }
    const dataUrl: unknown = await win.webContents.executeJavaScript('window.__captureStage()')
    if (typeof dataUrl === 'string' && dataUrl.startsWith('data:image/png;base64,')) {
      await writeFile(
        join(smokeDir, 'smoke-stage.png'),
        Buffer.from(dataUrl.split(',')[1], 'base64')
      )
      console.log('[smoke-visual] 舞台截图已保存 smoke-stage.png')
    } else {
      console.error('[smoke-visual] 未获取到截图数据')
      app.exit(1)
      return
    }
    const report: unknown = await win.webContents.executeJavaScript('window.__runVisualChecks()')
    const staticOk = (report as { ok?: boolean })?.ok === true
    console.log('[smoke-visual] 像素校验:', staticOk ? '全部通过' : '存在失败项')

    // M3：音频链路校验（WAV File → 解码 → FFT → 频谱渲染动态变化）
    const audioReport: unknown = await win.webContents.executeJavaScript('window.__runAudioSmoke()')
    const audioOk = (audioReport as { ok?: boolean })?.ok === true
    console.log('[smoke-visual] 音频频谱校验:', audioOk ? '全部通过' : '存在失败项')

    const assetDebug: unknown = await win.webContents
      .executeJavaScript('window.__getAssetDebug()')
      .catch(() => null)
    await writeFile(
      join(smokeDir, 'smoke-visual-report.json'),
      JSON.stringify(
        { static: report, audio: audioReport, assets: assetDebug, ok: staticOk && audioOk },
        null,
        2
      ),
      'utf-8'
    )
    app.exit(staticOk && audioOk ? 0 : 1)
  } catch (error) {
    console.error('[smoke-visual] 截图失败:', error)
    app.exit(1)
  }
}

/** T10a：时间轴预览端到端（关键帧/片段切换像素断言 + 引擎插值断言）——预览即解析即渲染链路 */
async function runSmokeTime(win: BrowserWindow): Promise<void> {
  try {
    const report: unknown = await win.webContents.executeJavaScript('window.__runTimeSmoke()')
    await writeFile(
      join(smokeDir, 'smoke-time-report.json'),
      JSON.stringify(report, null, 2),
      'utf-8'
    )
    const ok = (report as { ok?: boolean })?.ok === true
    console.log('[smoke-time]', ok ? '全部通过' : '存在失败项')
    console.log(JSON.stringify(report, null, 2))
    app.exit(ok ? 0 : 1)
  } catch (error) {
    console.error('[smoke-time] 失败:', error)
    app.exit(1)
  }
}

/** T10b 慢盘背压探针：renderer 走真实 muxer 链（NIKO_SMOKE_PROBE_RATE 限速 ACK）→ 队列/内存峰值落盘 */
async function runSmokeProbe(win: BrowserWindow): Promise<void> {
  try {
    const report: unknown = await win.webContents.executeJavaScript('window.__runSmokeProbe()')
    await writeFile(
      join(smokeDir, 'smoke-probe-report.json'),
      JSON.stringify(report, null, 2),
      'utf-8'
    )
    const ok = (report as { ok?: boolean })?.ok === true
    console.log('[smoke-probe]', ok ? '全部通过' : '存在失败项')
    console.log(JSON.stringify(report, null, 2))
    app.exit(ok ? 0 : 1)
  } catch (error) {
    console.error('[smoke-probe] 失败:', error)
    app.exit(1)
  }
}

async function runSmokeProject(win: BrowserWindow): Promise<void> {
  try {
    const report: unknown = await win.webContents.executeJavaScript('window.__runProjectSmoke()')
    await writeFile(
      join(smokeDir, 'smoke-project-report.json'),
      JSON.stringify(report, null, 2),
      'utf-8'
    )
    const ok = (report as { ok?: boolean })?.ok === true
    console.log('[smoke-project]', ok ? '全部通过' : '存在失败')
    console.log(JSON.stringify(report, null, 2))
    app.exit(ok ? 0 : 1)
  } catch (error) {
    console.error('[smoke-project] 失败:', error)
    app.exit(1)
  }
}

async function runSmokeBench(win: BrowserWindow): Promise<void> {
  try {
    const report: unknown = await win.webContents.executeJavaScript('window.__runEncodeBenchmark()')
    await writeFile(
      join(smokeDir, 'smoke-bench-report.json'),
      JSON.stringify(report, null, 2),
      'utf-8'
    )
    console.log('[smoke-bench]', JSON.stringify(report, null, 2))
    app.exit(0)
  } catch (error) {
    console.error('[smoke-bench] 失败:', error)
    app.exit(1)
  }
}

async function runSmokeTest(win: BrowserWindow): Promise<void> {
  try {
    const result: unknown = await win.webContents.executeJavaScript('window.api.ping()')
    await writeFile(join(smokeDir, 'smoke-result.txt'), 'PING_OK:' + String(result), 'utf-8')
    console.log('[smoke] IPC 往返成功:', result)
    app.exit(0)
  } catch (error) {
    await writeFile(join(smokeDir, 'smoke-result.txt'), 'PING_FAIL:' + String(error), 'utf-8')
    console.error('[smoke] IPC 往返失败:', error)
    app.exit(1)
  }
}

/** 不需要浏览器窗口的自测在初始化应用前完成。 */
export async function runStandaloneSmoke(): Promise<void> {
  // 来源矩阵自测：只做三源检测并落盘
  if (isSmokeDetect) {
    try {
      const status = await detectFfmpegStatus()
      await writeFile(
        join(smokeDir, 'smoke-detect-report.json'),
        JSON.stringify(status, null, 2),
        'utf-8'
      )
      console.log(
        '[smoke-detect] effective:',
        JSON.stringify({
          available: status.effective.available,
          source: status.effective.source,
          path: status.effective.path,
          system: status.system?.version ?? null,
          managed: status.managed?.version ?? null,
          custom: status.custom?.version ?? null
        })
      )
      app.exit(0)
    } catch (error) {
      console.error('[smoke-detect] 失败:', error)
      app.exit(1)
    }
    return
  }

  // 托管安装自测：真实下载（或本地镜像）→ 解压 → 校验
  if (smokeDownloadArg) {
    try {
      const urlPart = smokeDownloadArg.split('=')[1] ?? 'default'
      const url = urlPart === 'default' ? undefined : urlPart
      console.log('[smoke-download] 开始安装，URL:', url ?? '(默认 gyan.dev)')
      const info = await installManagedFfmpeg({
        token: 'smoke-download',
        url,
        onProgress: (p) => {
          console.log(
            '[smoke-download]',
            p.phase,
            p.percent != null ? p.percent + '%' : '',
            p.message
          )
        }
      })
      const managed = await detectManagedFfmpeg()
      const report = { install: info, managed }
      await writeFile(
        join(smokeDir, 'smoke-download-report.json'),
        JSON.stringify(report, null, 2),
        'utf-8'
      )
      console.log('[smoke-download] 安装成功:', info.version, '| aac:', info.hasAac)
      app.exit(0)
    } catch (error) {
      console.error('[smoke-download] 失败:', error)
      app.exit(1)
    }
    return
  }
}

export function scheduleSmoke(mainWindow: BrowserWindow): void {
  const cases: [boolean, (win: BrowserWindow) => Promise<void>][] = [
    [isSmokeTest, runSmokeTest],
    [isSmokeVisual, runSmokeVisual],
    [isSmokeExport, runSmokeExport],
    [isSmokeBench, runSmokeBench],
    [isSmokeProject, runSmokeProject],
    [isSmokeTime, runSmokeTime],
    [isSmokeProbe, runSmokeProbe]
  ]
  for (const [enabled, run] of cases) {
    if (!enabled) continue
    mainWindow.webContents.once('did-finish-load', () => {
      if (run === runSmokeTest) void run(mainWindow)
      else setTimeout(() => void run(mainWindow), 3500)
    })
  }
}
