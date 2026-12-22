// 旧名迁移离线校验：目录搬移计划（migrate.ts 纯层）四种情形 + Storage 键搬移计划。
// 用法：node tests/check_migrate.mjs
import { NEW_APP_DIR, LEGACY_APP_DIRS, LEGACY_STORAGE_KEYS,
         planDirMigration, summarizeMigration, planStorageKeyMigration } from '../migrate.ts'

const checks = []
const check = (name, fn) => {
  try { fn(); checks.push([name, true, '']) }
  catch (e) { checks.push([name, false, e.message]) }
}
const must = (ok, msg) => { if (!ok) throw new Error(msg) }
const kinds = (plan) => Object.fromEntries(plan.actions.map(a => [a.rel, a.kind]))

const OLD_FILES = [
  'sources/_index.json', 'sources/甲站.json', 'sources/乙站.py',
  'livetv/playlists.json', 'live/频道.m3u', 'share/videohub-sources.json',
  'logs/diag.log', 'net_policy.json', 'keepalive.mp4',
]

check('命名口径：新目录 VPlayer，旧目录由新到旧两个', () => {
  must(NEW_APP_DIR === 'VPlayer', '新目录名不是 VPlayer')
  must(JSON.stringify(LEGACY_APP_DIRS) === JSON.stringify(['VideoHub-Demo', 'VideoHub']),
       '旧目录清单/顺序不对（应先迁较新的 VideoHub-Demo）')
})

check('旧有新无：整体搬，全部 move', () => {
  const plan = planDirMigration(OLD_FILES, [])
  must(plan.total === OLD_FILES.length && plan.moves === OLD_FILES.length,
       '应全部搬移，实际 moves=' + plan.moves + '/' + plan.total)
  must(plan.merges === 0 && plan.skips === 0, '新目录为空不应有 merge/skip')
  const k = kinds(plan)
  must(k['logs/diag.log'] === 'move', '新目录没有 diag.log 时应直接搬，不是合并')
  must(k['sources/_index.json'] === 'move' && k['net_policy.json'] === 'move' &&
       k['keepalive.mp4'] === 'move' && k['livetv/playlists.json'] === 'move',
       '源清单/网络策略/保活素材/直播表都应在搬移计划里')
})

check('双有：只补缺不覆盖，diag.log 合并旧历史', () => {
  const plan = planDirMigration(OLD_FILES,
    ['sources/_index.json', 'sources/甲站.json', 'logs/diag.log'])
  const k = kinds(plan)
  must(k['sources/_index.json'] === 'skip-existing', '新目录已有源清单时旧的不能覆盖')
  must(k['sources/甲站.json'] === 'skip-existing', '同名源文件应以新目录为准')
  must(k['logs/diag.log'] === 'merge-log', 'diag.log 撞名应合并（旧历史拼前面）')
  must(k['sources/乙站.py'] === 'move' && k['livetv/playlists.json'] === 'move' &&
       k['share/videohub-sources.json'] === 'move', '新目录缺的文件应补搬')
  must(plan.moves + plan.merges + plan.skips === plan.total, '计划计数对不上')
})

check('皆无：空计划，汇总为完成、不保留旧目录', () => {
  const plan = planDirMigration([], [])
  must(plan.total === 0 && plan.actions.length === 0, '皆无时计划应为空')
  const out = summarizeMigration(0)
  must(out.complete && !out.keepOldDir && !out.incomplete, '无失败应判定迁移完成')
  const onlyNew = planDirMigration([], ['sources/甲站.json'])
  must(onlyNew.total === 0, '只有新目录有文件时不应产生任何动作')
})

check('迁移失败：未完成、保留旧目录、下次重试（不打完成标记）', () => {
  const out = summarizeMigration(2)
  must(!out.complete && out.keepOldDir && out.incomplete,
       '有文件没迁成必须保留旧目录并置 incomplete（源清单不做缺失清理）')
  must(out.failed === 2, '失败数应原样带出供 diag 报告')
})

check('双旧目录先后并入：较新的先占位，更旧的只补缺', () => {
  // 模拟执行器顺序：先 VideoHub-Demo 并入空的 VPlayer，再 VideoHub 并入。
  const inNew = new Set()
  const apply = (plan) => {
    for (const a of plan.actions) if (a.kind !== 'skip-existing') inNew.add(a.rel)
  }
  apply(planDirMigration(['sources/甲站.json', 'logs/diag.log'], [...inNew]))
  const second = planDirMigration(
    ['sources/甲站.json', 'sources/丙站.py', 'logs/diag.log'], [...inNew])
  const k = kinds(second)
  must(k['sources/甲站.json'] === 'skip-existing', '更旧目录的同名源不能覆盖较新那份')
  must(k['sources/丙站.py'] === 'move', '更旧目录独有的源应补进来')
  must(k['logs/diag.log'] === 'merge-log', '更旧的 diag.log 应拼到最前面（merge）')
})

check('Storage 键：vh*→vp* 对照完整，目录标记不在表内', () => {
  for (const [from, to] of LEGACY_STORAGE_KEYS) {
    must(from.startsWith('vh') && to === 'vp' + from.slice(2),
         '键对照不对：' + from + ' → ' + to)
  }
  const froms = LEGACY_STORAGE_KEYS.map(p => p[0])
  for (const k of ['vhFollow', 'vhScope', 'vhSearchHistory', 'vhSiteFavs', 'vhSiteImported',
                   'vhSourceSites2', 'vhKeepaliveAssetSize', 'vhBkRejectedAt', 'vhKeeperDeniedUntil']) {
    must(froms.includes(k), '对照表缺 ' + k)
  }
  must(!froms.includes('vhDirMigrated') && !froms.includes('vhDirMigrating'),
       '目录迁移标记不能进通用键表（旧标记会挡住本次目录迁移）')
})

check('Storage 键搬移计划：旧有新无搬、双有删旧、旧无不动', () => {
  const plan = planStorageKeyMigration(LEGACY_STORAGE_KEYS,
    ['vhFollow', 'vhScope', 'vhSearchHistory'], ['vpScope'])
  const k = Object.fromEntries(plan.map(s => [s.from, s.kind]))
  must(k.vhFollow === 'move', '旧有新无应搬值')
  must(k.vhScope === 'drop-old', '两边都有应以新键为准、删旧键')
  must(k.vhSearchHistory === 'move', '旧有新无应搬值（搜索历史）')
  must(k.vhSiteFavs === 'none', '旧键无值不应动')
  const none = planStorageKeyMigration(LEGACY_STORAGE_KEYS, [], [])
  must(none.every(s => s.kind === 'none'), '全新安装不应搬任何键')
})

let failed = 0
for (const [name, ok, err] of checks) {
  if (!ok) failed++
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  -> ' + err))
}
console.log('---')
console.log(`${checks.length - failed}/${checks.length} 通过`)
process.exit(failed ? 1 : 0)
