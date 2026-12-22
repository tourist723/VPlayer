// 旧名迁移决策纯层：只算计划、不碰文件系统与 Storage，离线可测（tests/check_migrate.mjs）。
// 1.0.5 起内部命名统一 VPlayer：数据目录 Documents/VPlayer、Storage 键 vp*。
// 旧数据目录有两个（由新到旧）：Documents/VideoHub-Demo（1.0.4 及以前）、
// Documents/VideoHub（更早）。启动迁移按这个顺序逐个并入新目录：
// 先迁的（较新的那份）先占位，后迁的只补缺，冲突时以新目录已有文件为准、
// 不覆盖；唯一例外是 logs/diag.log，旧历史拼在新日志前面，不丢。
// 本文件是旧名字面量唯一允许出现的地方之一（另一处是 index.tsx 的迁移执行块）。

export const NEW_APP_DIR = 'VPlayer'
export const LEGACY_APP_DIRS = ['VideoHub-Demo', 'VideoHub']
export const DIAG_LOG_REL = 'logs/diag.log'

// Storage 键 vh* → vp* 对照表（同后缀）。目录迁移标记 vhDirMigrated /
// vhDirMigrating 不在此表：旧标记只证明「VideoHub 已迁到 VideoHub-Demo」，
// 不能挡住本次 VideoHub-Demo → VPlayer，由目录迁移单独处理、迁完删除。
export const LEGACY_STORAGE_KEYS = [
  ['vhFollow', 'vpFollow'],
  ['vhScope', 'vpScope'],
  ['vhSearchHistory', 'vpSearchHistory'],
  ['vhSiteFavs', 'vpSiteFavs'],
  ['vhSiteImported', 'vpSiteImported'],
  ['vhSourceSites2', 'vpSourceSites2'],
  ['vhKeepaliveAssetSize', 'vpKeepaliveAssetSize'],
  ['vhBkRejectedAt', 'vpBkRejectedAt'],
  ['vhKeeperDeniedUntil', 'vpKeeperDeniedUntil'],
]

function normRelList(files) {
  const seen = new Set()
  const out = []
  for (const f of files || []) {
    const rel = String(f == null ? '' : f).replace(/^\/+/, '')
    if (!rel || seen.has(rel)) continue
    seen.add(rel)
    out.push(rel)
  }
  return out.sort()
}

// 输入旧/新目录的相对文件清单，输出逐文件搬移计划：
//  move          新目录没有 → 搬过去
//  merge-log     两边都有 diag.log → 旧历史拼到新日志前面，再删旧文件
//  skip-existing 两边都有其它文件 → 以新目录为准，旧副本随旧目录清理删除
// 新目录不存在/为空时全部是 move（整体搬）；旧目录为空时计划为空。
export function planDirMigration(oldFiles, newFiles) {
  const olds = normRelList(oldFiles)
  const news = new Set(normRelList(newFiles))
  const actions = []
  let moves = 0, merges = 0, skips = 0
  for (const rel of olds) {
    if (!news.has(rel)) { actions.push({ rel, kind: 'move' }); moves++ }
    else if (rel === DIAG_LOG_REL) { actions.push({ rel, kind: 'merge-log' }); merges++ }
    else { actions.push({ rel, kind: 'skip-existing' }); skips++ }
  }
  return { actions, moves, merges, skips, total: olds.length }
}

// 计划执行结果汇总：有任何文件没迁成（或目录读不出来）即未完成——
// 旧目录必须保留、完成标记不能打，下次启动重试；源清单据此不做缺失清理。
export function summarizeMigration(failedCount) {
  const failed = Math.max(0, Number(failedCount) || 0)
  return { failed, complete: failed === 0, keepOldDir: failed > 0, incomplete: failed > 0 }
}

// Storage 键搬移计划：oldPresent/newPresent 是「键有值」的键名集合（数组或 Set）。
//  旧有新无 → move（搬值并删旧键）；两边都有 → drop-old（以新键为准，删旧键）；
//  旧无 → none（不动）。
export function planStorageKeyMigration(pairs, oldPresent, newPresent) {
  const has = (s, k) => (s instanceof Set ? s.has(k) : (s || []).includes(k))
  return (pairs || []).map(([from, to]) => {
    if (!has(oldPresent, from)) return { from, to, kind: 'none' }
    return { from, to, kind: has(newPresent, to) ? 'drop-old' : 'move' }
  })
}
