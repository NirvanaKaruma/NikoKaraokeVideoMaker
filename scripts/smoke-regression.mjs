import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import electron from 'electron'

// 一次构建、顺序执行。每次使用独立的配置和临时目录，避免旧报告掩盖失败。
const root = fileURLToPath(new URL('../', import.meta.url))
const artifacts = join(root, 'TEST-ARTIFACTS')
mkdirSync(artifacts, { recursive: true })
const run = mkdtempSync(join(artifacts, 'regression-'))
console.log('回归报告目录', run)

const cases = [
  ['test'],
  ['detect'],
  ['project'],
  ['time'],
  ['visual'],
  ['probe'],
  ['bench'],
  ['stability', 'export=stability@3', ['static', 'motion']],
  ['resolution', 'export=720p,1080p,4k@8', ['720p', '1080p', '4k', '1080p+fx', '720p+af']]
]

for (const [mode, arg = mode, expected] of cases) {
  const dir = join(run, mode)
  mkdirSync(dir)
  const log = join(dir, 'electron.log')
  // 测速会把编码器选择写入 localStorage，不能与后续导出共享配置。
  const result = spawnSync(
    electron,
    [root, '--user-data-dir=' + join(dir, 'profile'), '--smoke-' + arg],
    {
      cwd: dir,
      env: {
        ...process.env,
        TEMP: dir,
        TMP: dir,
        TMPDIR: dir,
        ELECTRON_RENDERER_URL: '',
        NIKO_SMOKE: '',
        NIKO_SMOKE_DIR: dir,
        NIKO_SMOKE_FX_RES: '1080p',
        NIKO_SMOKE_FX_MODE: 'full',
        NIKO_SMOKE_PROBE_RATE: String(8 * 1024 * 1024)
      },
      windowsHide: true,
      encoding: 'utf8',
      timeout: 600_000
    }
  )
  writeFileSync(log, [result.stdout, result.stderr].join('\n'))
  if (result.error) throw result.error
  assert.equal(result.status, 0, mode + ' 执行失败，请查看 ' + log)
  if (mode === 'test') {
    assert.equal(readFileSync(join(dir, 'smoke-result.txt'), 'utf8'), 'PING_OK:pong')
  } else {
    const kind = arg.split('=')[0]
    const report = JSON.parse(readFileSync(join(dir, 'smoke-' + kind + '-report.json'), 'utf8'))
    if (kind === 'detect') assert.ok(report.effective.available, '请确认系统可用的 FFmpeg')
    else if (kind === 'bench') assert.ok(report.verdict)
    else assert.equal(report.ok, true, mode + ' 断言未通过')
    if (kind === 'export') {
      assert.deepEqual(
        report.results.map((entry) => entry.resolution),
        expected
      )
      for (const entry of report.results) {
        assert.equal(entry.phase, 'done')
        assert.ok(statSync(entry.outputPath).size > 0)
      }
    }
  }
  // 只检查本轮独立目录。工程自测会刻意留下需要重开的外部音频和字体样本。
  const exportDir = join(dir, 'niko-export')
  const pending = existsSync(exportDir)
    ? readdirSync(exportDir).filter((name) =>
        /^(?:niko-(?:input|stream|video)|audio|decode|video)-/.test(name)
      )
    : []
  assert.deepEqual(pending, [], mode + ' 遗留临时媒体文件')
  console.log('通过', mode)
}
