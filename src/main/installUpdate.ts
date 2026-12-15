import { app } from 'electron'
import { dirname, isAbsolute, join } from 'node:path'
import type { WindowsPackage } from '../shared/updater'

export type UpdateTarget = { kind: 'setup' } | { kind: 'portable'; launcher: string }

/** NSIS 便携版的进程文件在临时解压目录，启动器路径由 portable.nsi 传入。 */
export function updateTarget(env: NodeJS.ProcessEnv): UpdateTarget {
  const launcher = env.PORTABLE_EXECUTABLE_FILE
  if (!launcher) return { kind: 'setup' }
  if (
    !isAbsolute(launcher) ||
    !/\.exe$/i.test(launcher) ||
    dirname(launcher) !== env.PORTABLE_EXECUTABLE_DIR
  ) {
    throw new Error('invalid-launcher')
  }
  return { kind: 'portable', launcher }
}

export function releaseAssetName(version: string, kind: WindowsPackage): string {
  return `niko-karaoke-video-maker-${version}-${kind}.exe`
}

// 仅使用内置 .NET API，避免启动环境的 PSModulePath 影响命令解析。
// 固定命令，路径仅作数据传入。Electron 退出后等待 NSIS 启动器解锁，超时保留原文件。
// 下载文件与启动器同目录，File.Replace 避免先截断旧文件；启动失败时恢复备份。
export const portableUpdateCommand = String.raw`
$ErrorActionPreference = 'Stop'
$target = $env:NIKO_LAUNCHER
$source = $env:NIKO_STAGED
$backup = $source + '.bak'
$sha = [Security.Cryptography.SHA256]::Create()
$stream = [IO.File]::OpenRead($source)
try {
  $actual = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '')
  if ($actual -ne $env:NIKO_DIGEST) { exit 2 }
} finally {
  $stream.Dispose()
  $sha.Dispose()
}
$until = [DateTime]::UtcNow.AddSeconds(30)
while ($true) {
  try {
    [IO.File]::Replace($source, $target, $backup)
    break
  } catch {
    if ([DateTime]::UtcNow -ge $until -or [IO.File]::Exists($backup)) { throw }
    [Threading.Thread]::Sleep(300)
  }
}
try {
  $start = [Diagnostics.ProcessStartInfo]::new($target)
  $start.WorkingDirectory = [IO.Path]::GetDirectoryName($target)
  $start.UseShellExecute = $false
  [void][Diagnostics.Process]::Start($start)
} catch {
  [IO.File]::Replace($backup, $target, $source)
  throw
}
[IO.File]::Delete($backup)
`

/** 让 Electron 自己在退出后启动更新，避免 Windows 在主进程退出时终止其子进程。 */
export function launchUpdate(target: UpdateTarget, file: string, sha256: string): void {
  if (target.kind === 'setup') {
    app.relaunch({ execPath: file, args: [] })
    return
  }
  const root = process.env.SystemRoot
  if (!root) throw new Error('missing-system-root')
  process.env.NIKO_LAUNCHER = target.launcher
  process.env.NIKO_STAGED = file
  process.env.NIKO_DIGEST = sha256
  app.relaunch({
    execPath: join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    args: [
      '-NoProfile',
      '-NonInteractive',
      '-WindowStyle',
      'Hidden',
      '-Command',
      portableUpdateCommand
    ]
  })
}
