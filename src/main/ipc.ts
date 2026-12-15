import { registerAppIpc } from './appIpc'
import { registerFfmpegIpc } from './ffmpegIpc'
import { registerAudioIpc } from './audioIpc'
import { registerExportIpc } from './exportIpc'
import { registerProjectIpc } from './projectIpc'
import { registerMuxIpc } from './muxIpc'
import { registerUpdaterIpc } from './updaterIpc'

/** 仅在主进程就绪时注册一次，重新打开窗口不重复绑定。 */
export function registerIpcHandlers(): void {
  registerAppIpc()
  registerFfmpegIpc()
  registerAudioIpc()
  registerExportIpc()
  registerProjectIpc()
  registerMuxIpc()
  registerUpdaterIpc()
}
