// 后台保活决策纯层的离线校验：直接跑 keepalive.ts（Node 22 strip-types），不依赖 iOS。
// 用法：node tests/check_keepalive.mjs
import {normKeeperSetting, planKeeper, fallbackKeeper, BK_DENY_COOLDOWN_MS, bkDeniedUntil, isBkDenied, shouldTouchBk, shouldRestartPip, pipRestartDelayMs, keeperStatusText, nextInlineLevel, inlineFrame, isUserClose} from '../keepalive.ts'

const checks = []
const check = (name, fn) => {
  try {
    fn()
    checks.push([name, true, ''])
  } catch (e) {
    checks.push([name, false, e.message])
  }
}
const eq = (actual, expected, label) => {
  if (actual !== expected) throw new Error(`${label}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`)
}

check('设置归一：未知值一律 auto', () => {
  eq(normKeeperSetting('pip'), 'pip', 'pip')
  eq(normKeeperSetting('off'), 'off', 'off')
  eq(normKeeperSetting('auto'), 'auto', 'auto')
  eq(normKeeperSetting(undefined), 'auto', '未存过')
  eq(normKeeperSetting('乱填'), 'auto', '乱填')
})

check('auto：BackgroundKeeper 可用先走无感 audio', () => {
  eq(planKeeper('auto', {bkAvailable: true, bkDenied: false, playing: false}), 'audio', '可用')
})

check('auto：被拒冷却期或无 BackgroundKeeper 直接小窗，不再申请', () => {
  eq(planKeeper('auto', {bkAvailable: true, bkDenied: true, playing: false}), 'pip', '冷却期')
  eq(planKeeper('auto', {bkAvailable: false, bkDenied: false, playing: false}), 'pip', '无 BK')
})

check('pip 设置不碰 BackgroundKeeper；off 全关', () => {
  eq(planKeeper('pip', {bkAvailable: true, bkDenied: false, playing: false}), 'pip', 'pip')
  eq(planKeeper('off', {bkAvailable: true, bkDenied: false, playing: false}), 'none', 'off')
})

check('正在播放时不叠加保活（播放器本身在保活）', () => {
  eq(planKeeper('auto', {bkAvailable: true, bkDenied: false, playing: true}), 'none', 'auto+播放')
  eq(planKeeper('pip', {bkAvailable: false, bkDenied: false, playing: true}), 'none', 'pip+播放')
})

check('audio 申请失败：auto 落小窗', () => {
  eq(fallbackKeeper('auto'), 'pip', 'auto')
  eq(fallbackKeeper('pip'), 'none', 'pip')
  eq(fallbackKeeper('off'), 'none', 'off')
})

check('小窗自动重启节制：次数与冷却', () => {
  const base = {wanted: true, userClosed: false, restarts: 0, lastStartAt: 0, now: 60000}
  eq(shouldRestartPip(base), true, '首次可重启')
  eq(shouldRestartPip({...base, restarts: 3}), false, '重启满 3 次停手')
  eq(shouldRestartPip({...base, lastStartAt: 55000}), false, '冷却期内不重启')
  eq(shouldRestartPip({...base, userClosed: true}), false, '用户关掉的不自动重开')
  eq(shouldRestartPip({...base, wanted: false}), false, '任务结束不重启')
})

check('冷却期内被停：给出延时重试而不是认输', () => {
  const base = {wanted: true, userClosed: false, restarts: 0, lastStartAt: 55000, now: 60000}
  eq(pipRestartDelayMs(base), 5000, '还差 5 秒冷却')
  eq(pipRestartDelayMs({...base, lastStartAt: 0}), 0, '冷却已过立即重启')
  eq(pipRestartDelayMs({...base, restarts: 3}), null, '次数用完不再重启')
  eq(pipRestartDelayMs({...base, userClosed: true}), null, '用户关掉不再重启')
  eq(pipRestartDelayMs({...base, wanted: false}), null, '任务结束不再重启')
})

check('状态文案：off/none 不显示', () => {
  eq(keeperStatusText('off'), null, 'off')
  eq(keeperStatusText('none'), null, 'none')
  eq(keeperStatusText('audio'), null, 'audio 不显示提示')
  eq(keeperStatusText('pip'), null, 'pip 不显示提示')
  eq(keeperStatusText('pip-armed'), null, 'pip-armed 不显示提示')
  eq(typeof keeperStatusText('pip-closed'), 'string', 'pip-closed 有文案')
})

check('内嵌视图自愈升级：只升不降', () => {
  eq(nextInlineLevel(0, 'refused'), 1, '2x2 被拒放大')
  eq(nextInlineLevel(0, 'failed'), 1, '2x2 失败放大')
  eq(nextInlineLevel(0, 'started'), 0, '成功保持小尺寸')
  eq(nextInlineLevel(1, 'failed'), 1, '已放大不再升')
  eq(inlineFrame(0).width, 2, 'level0 宽')
  eq(inlineFrame(1).width, 64, 'level1 宽')
})

check('关小窗判定：运行满 3 秒算用户关', () => {
  eq(isUserClose(1000, 5000), true, '跑了 4 秒被关')
  eq(isUserClose(1000, 2500), false, '刚启动就停')
  eq(isUserClose(0, 9000), false, '没启动过')
})

check('被拒冷却 30 天：期内不再申请，期满重试一次', () => {
  const t0 = 1700000000000
  eq(BK_DENY_COOLDOWN_MS, 30 * 24 * 3600 * 1000, '冷却时长 30 天')
  eq(bkDeniedUntil(t0), t0 + BK_DENY_COOLDOWN_MS, '到期时刻')
  eq(isBkDenied(t0, t0), true, '刚被拒')
  eq(isBkDenied(t0, t0 + 29 * 24 * 3600 * 1000), true, '29 天后仍冷却')
  eq(isBkDenied(t0, t0 + BK_DENY_COOLDOWN_MS), false, '满 30 天可重试')
  eq(isBkDenied(0, t0), false, '没被拒过不冷却')
  eq(bkDeniedUntil(0), 0, '无记录无到期')
})

check('释放时碰不碰 BackgroundKeeper：被拒走小窗一次都别碰', () => {
  eq(shouldTouchBk({audioActive: true, bkMaybeOn: false}), true, '音频保活开着要停')
  eq(shouldTouchBk({audioActive: false, bkMaybeOn: true}), true, '申请超时可能迟到成功要收尾')
  eq(shouldTouchBk({audioActive: false, bkMaybeOn: false}), false, '被拒/小窗轮次不碰，免弹 TF 提示')
})

let failed = 0
for (const [name, ok, msg] of checks) {
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ' —— ' + msg}`)
  if (!ok) failed++
}
console.log('---')
console.log(`${checks.length - failed}/${checks.length} 通过`)
if (failed) process.exit(1)
