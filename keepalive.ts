// ============ 后台保活决策纯层 ============
// 只做判定，不碰任何宿主 API，离线可测（tests/check_keepalive.mjs）。
//
// 背景：全源搜索要跑几分钟，用户切后台/熄屏后 iOS 会挂起脚本，搜索就断了。
// 两条保活路：
//   audio —— 宿主的 BackgroundKeeper（借后台音频资源）。TF/PRO 账户可用且完全无感；
//            正式版非 PRO 会被拒，还可能弹升级提示，所以被拒后要记冷却、别反复申请。
//   pip   —— 一段静音循环视频进系统画中画小窗。正式版非 PRO 也能用（SideInstaller
//            非 TF 版就是靠它在配对时保活），代价是屏幕上会多一个小窗。
// 策略：auto 先试无感的 audio，被拒/不可用就自动落到 pip；用户也可直接选 pip
// （非 PRO 账户免得先吃一次升级提示）或关掉。正在播放视频/直播时播放器本身
// 就在保活，不再叠加任何一种。

export type KeeperSetting = 'auto' | 'pip' | 'off'
export type KeeperPlan = 'audio' | 'pip' | 'none'

export function normKeeperSetting(raw: any): KeeperSetting {
  return raw === 'pip' || raw === 'off' ? raw : 'auto'
}

export function planKeeper(
  setting: KeeperSetting,
  opts: { bkAvailable: boolean; bkDenied: boolean; playing: boolean },
): KeeperPlan {
  if (setting === 'off') return 'none'
  if (opts.playing) return 'none'
  if (setting === 'pip') return 'pip'
  // auto：BackgroundKeeper 可用且不在被拒冷却期，先走无感路线；
  // 申请失败时调用方再落到 pip（见 fallbackKeeper）。
  if (opts.bkAvailable && !opts.bkDenied) return 'audio'
  return 'pip'
}

/** audio 申请失败后的落点：auto 落到 pip，其余不再尝试。 */
export function fallbackKeeper(setting: KeeperSetting): KeeperPlan {
  return setting === 'auto' ? 'pip' : 'none'
}

// BackgroundKeeper 被拒后的冷却：30 天内完全不再调用它（申请、查状态、停止
// 都算——宿主对任何 BackgroundKeeper API 都可能弹 TF/PRO 提示，真机实测
// 每次搜索结束无条件 stopKeepAlive 就每次都弹）。冷却期直接走小窗待命，
// 期满才重试一次；申请成功（TF/PRO 设备）清掉被拒记录，不受影响。
export const BK_DENY_COOLDOWN_MS = 30 * 24 * 3600 * 1000

export function bkDeniedUntil(rejectedAt: number): number {
  return rejectedAt > 0 ? rejectedAt + BK_DENY_COOLDOWN_MS : 0
}

export function isBkDenied(rejectedAt: number, now: number): boolean {
  return rejectedAt > 0 && now < bkDeniedUntil(rejectedAt)
}

/** 释放/关闭时要不要碰 BackgroundKeeper：只有音频保活真的开着、或申请超时
 *  可能迟到成功时才需要收尾；被拒走小窗的轮次一次都别碰，免得弹提示。 */
export function shouldTouchBk(opts: {audioActive: boolean; bkMaybeOn: boolean}): boolean {
  return opts.audioActive || opts.bkMaybeOn
}

// 小窗被系统停掉时的自动重启节制：最多重启 3 次、间隔至少 10 秒，
// 超过就停手等用户手动重开，避免小窗反复闪烁打扰用户。
export const PIP_MAX_RESTARTS = 3
export const PIP_RESTART_COOLDOWN_MS = 10000

export function shouldRestartPip(opts: {
  wanted: boolean
  userClosed: boolean
  restarts: number
  lastStartAt: number
  now: number
}): boolean {
  return pipRestartDelayMs(opts) === 0
}

/** 还要等多久才能自动重启小窗；null 表示不再自动重启（任务结束/用户关掉/次数用完）。
 *  冷却期内被系统停掉不能直接认输：调用方按这个延时排一次重试，
 *  否则「刚启动就被停」永远撞在冷却期里，重启逻辑等于不存在。 */
export function pipRestartDelayMs(opts: {
  wanted: boolean
  userClosed: boolean
  restarts: number
  lastStartAt: number
  now: number
}): number | null {
  if (!opts.wanted || opts.userClosed) return null
  if (opts.restarts >= PIP_MAX_RESTARTS) return null
  return Math.max(0, PIP_RESTART_COOLDOWN_MS - (opts.now - opts.lastStartAt))
}

// 内嵌源视图的自愈升级：先用 2×2 近乎不可见的视图拉小窗（不打扰）；
// 若宿主因此拒绝/失败，放大到 64×36 的小卡片再试（SideInstaller 验证过的尺寸），
// 成功就保持这个尺寸，失败才认输。level 只升不降，避免来回闪烁。
export type InlineLevel = 0 | 1

export function nextInlineLevel(level: InlineLevel, outcome: 'started' | 'refused' | 'failed'): InlineLevel {
  if (outcome === 'started') return level
  return level === 0 ? 1 : 1
}

export function inlineFrame(level: InlineLevel): {width: number; height: number} {
  return level === 0 ? {width: 2, height: 2} : {width: 64, height: 36}
}

// 小窗停掉时区分「用户手动关」与「刚启动就被系统停掉」：
// 运行满 3 秒后停掉按用户关闭处理（尊重，不自动重开）；
// 3 秒内停掉更像启动失败，允许有限次自动重启。
export const PIP_USER_CLOSE_MIN_MS = 3000

export function isUserClose(startedAt: number, stoppedAt: number): boolean {
  return startedAt > 0 && stoppedAt - startedAt >= PIP_USER_CLOSE_MIN_MS
}

// 搜索进度行下方的保活状态文案；null 表示不显示这一行。
export type KeeperUiState = 'off' | 'audio' | 'pip' | 'pip-armed' | 'pip-closed' | 'pip-failed' | 'none'

export function keeperStatusText(state: KeeperUiState): string | null {
  switch (state) {
    // 保活正常开启/待命时不显示提示（用户要求删掉搜索时的保活提示，diag 日志保留）；
    // 只在小窗被关/没能开启时露一行警告 + 重新开启入口。
    case 'audio':
    case 'pip-armed':
    case 'pip':
      return null
    case 'pip-closed':
      return '小窗已被关闭：切后台后搜索可能被系统暂停'
    case 'pip-failed':
      return '小窗保活没能开启：切后台后搜索可能被系统暂停'
    default:
      return null
  }
}
