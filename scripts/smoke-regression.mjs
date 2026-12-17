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
  ['boundary', 'export=boundary@2.453', ['tail-30-0', 'tail-60-0', 'tail-30-317', 'tail-60-317']],
  ['expressive', 'export=4k@5', ['4k', '4k+fx', '720p+af']],
  ['resolution', 'export=720p,1080p,4k@8', ['720p', '1080p', '4k', '1080p+fx', '720p+af']]
]

let ffmpeg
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
        NIKO_SMOKE_FX_RES: mode === 'expressive' ? '4k' : '1080p',
        NIKO_SMOKE_FX_MODE: mode === 'expressive' ? 'v130' : 'full',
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
    if (kind === 'detect') {
      assert.ok(report.effective.available, '请确认系统可用的 FFmpeg')
      ffmpeg = report.effective.path
    } else if (kind === 'bench') assert.ok(report.verdict)
    else assert.equal(report.ok, true, mode + ' 断言未通过')
    if (kind === 'export') {
      assert.deepEqual(
        report.results.map((entry) => entry.resolution),
        expected
      )
      const frames = []
      for (const entry of report.results) {
        assert.equal(entry.phase, 'done')
        assert.ok(statSync(entry.outputPath).size > 0)
        // 对最终 MP4 解码计数，编码器统计无法反映混流时丢失的末帧。
        const file = entry.outputPath
        const decode = spawnSync(
          ffmpeg,
          [
            '-v',
            'error',
            '-xerror',
            '-i',
            file,
            '-map',
            '0:v:0',
            '-fps_mode',
            'passthrough',
            '-progress',
            'pipe:1',
            '-nostats',
            '-f',
            'null',
            '-'
          ],
          { encoding: 'utf8', windowsHide: true, timeout: 120000 }
        )
        if (decode.error) throw decode.error
        assert.equal(decode.status, 0, file + ' 解码失败 ' + decode.stderr)
        assert.match(decode.stdout, /progress=end/)
        const actual = Number([...decode.stdout.matchAll(/^frame=(\d+)/gm)].at(-1)?.[1])
        const encoded = entry.metrics.frames
        const expectedFrames =
          mode === 'boundary'
            ? { 'tail-30-0': 74, 'tail-60-0': 147, 'tail-30-317': 83, 'tail-60-317': 166 }[
                entry.resolution
              ]
            : encoded
        if (mode === 'expressive') assert.equal(encoded, entry.resolution === '720p+af' ? 210 : 150)
        // 有前导的两个样片在独立主题尾段叠加火花。末帧要达到全黑，前一帧仍在淡出。
        if (mode === 'boundary' && entry.resolution.endsWith('-317')) {
          const tail = spawnSync(
            ffmpeg,
            [
              '-v',
              'error',
              '-xerror',
              '-i',
              file,
              '-an',
              '-vf',
              'select=gte(n\\,' + (actual - 2) + '),format=gray',
              '-fps_mode',
              'passthrough',
              '-f',
              'rawvideo',
              'pipe:1'
            ],
            { windowsHide: true, timeout: 30000, maxBuffer: 4 * 1024 * 1024 }
          )
          if (tail.error) throw tail.error
          assert.equal(tail.status, 0)
          const pixels = 1280 * 720
          assert.equal(tail.stdout.length, 2 * pixels)
          const [penultimate, last] = [0, pixels].map((offset) =>
            tail.stdout.subarray(offset, offset + pixels).reduce((max, v) => Math.max(max, v), 0)
          )
          assert.ok(
            last <= 4 && penultimate > last,
            entry.resolution + ' 淡出末两帧峰值 ' + penultimate + ' → ' + last
          )
        }
        frames.push({ resolution: entry.resolution, encoded, actual, expected: expectedFrames })
        assert.equal(actual, expectedFrames, entry.resolution + ' 混流后视频帧数异常')
        assert.equal(actual, encoded, entry.resolution + ' 编码与成片帧数不一致')
      }
      writeFileSync(join(dir, 'frames.json'), JSON.stringify(frames, null, 2))
    }
  }
  // 只检查本轮独立目录。工程自测会刻意留下需要重开的外部音频和字体样本。
  const exportDir = join(dir, 'niko-export')
  const pending = existsSync(exportDir)
    ? readdirSync(exportDir).filter((name) =>
        /^(?:niko-(?:input|stream|video)|audio|decode|video)-/.test(name)
      )
    : []
  const outputs = join(dir, 'TEST-ARTIFACTS')
  if (existsSync(outputs))
    pending.push(...readdirSync(outputs).filter((name) => name.startsWith('.niko-')))
  assert.deepEqual(pending, [], mode + ' 遗留临时媒体文件')
  console.log('通过', mode)
}
