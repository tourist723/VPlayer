// 源库分享包：把全部源打成一份 JSON 文件分享，对方用本脚本导入文件（或该文件的直链）即可还原。
// 格式：{vplayerShare:1, sources:[CMS 条目], files:[{name,ext,body}]}
// 导入兼容旧标记 videohubShare（1.0.4 及以前导出的分享包仍可导入）。
// sources 与现有订阅导入同构（expandCmsSources 能展开）；files 保存 py/js/v2 规则正文原样。
// 同名判定与导入合并同口径（dedupe.ts 的 normName）：去副本后缀/扩展名/空白、小写。
// 分享包里同名多份时导入端只会留一份（后到的覆盖先到的），打包时先合并，
// 计数才与源库显示、对方导入结果一致，不再出现「库里与分享计数不一致」。
function shareNormName(raw) {
  let s = String(raw == null ? '' : raw).trim()
  s = s.replace(/\s*[（(]\s*\d+\s*[)）]\s*$/, '')
  s = s.replace(/\s*副本\s*$/, '')
  s = s.replace(/\.(json|py|js|txt|list|m3u)$/i, '')
  s = s.replace(/\s+/g, '')
  return s.toLowerCase()
}

// 分享打包以源库清单（_index.json 登记的文件）为准，不扫目录凑数：
// 同名源重新导入时旧文件会留作孤儿在存档目录里，扫目录会把孤儿也打包，
// 分享数就比源库显示多（库里与分享计数不一致）。目录里未登记的文件不打包，
// 单独报孤儿数。清单读不到（null）才回退目录扫描，调用方须明说。
// indexEntries: [{file,name}] | null；dirFiles: 目录实际源文件名；builtInFile: 内置源文件名。
export function planShareFiles(indexEntries, dirFiles, builtInFile) {
  const isSrc = n => /\.(py|js|json)$/i.test(n) && n !== '_index.json' && n !== builtInFile
  const dir = (dirFiles || []).map(n => String(n || '')).filter(isSrc)
  if (!Array.isArray(indexEntries)) {
    return { fromIndex: false, entries: dir.map(file => ({ file, name: '' })), orphans: [] }
  }
  const seen = new Set()
  const entries = []
  for (const e of indexEntries) {
    const file = String((e && e.file) || '')
    if (!isSrc(file) || seen.has(file)) continue
    seen.add(file)
    entries.push({ file, name: String((e && e.name) || '') })
  }
  const orphans = dir.filter(n => !seen.has(n))
  return { fromIndex: true, entries, orphans }
}

export function buildShareBundle(items, exportedAt) {
  const rawSources = []
  const rawFiles = []
  for (const it of items || []) {
    if (!it || typeof it !== 'object') continue
    const name = String(it.name == null ? '' : it.name).trim()
    const body = typeof it.body === 'string' ? it.body : ''
    if (!name || !body.trim()) continue
    const ext = String(it.ext || (name.match(/\.(py|js|json)$/i) || [])[1] || 'json').toLowerCase()
    if (ext === 'json') {
      try {
        const parsed = JSON.parse(body)
        if (parsed && Array.isArray(parsed.sources) && parsed.sources.length &&
            parsed.sources.every(s => s && String(s.type || '') === 'cms' && s.url)) {
          for (const s of parsed.sources) rawSources.push(s)
          continue
        }
      } catch (e) {}
    }
    rawFiles.push({ name, ext, body })
  }
  // 按源名去重、保留最后一份（与导入合并后留下的那份一致），顺序按保留份的位置。
  const entries = [
    ...rawSources.map(s => ({ kind: 'cms', name: String(s.name || ''), value: s })),
    ...rawFiles.map(f => ({ kind: 'file', name: f.name, value: f })),
  ]
  const lastAt = new Map()
  entries.forEach((e, i) => { const k = shareNormName(e.name); if (k) lastAt.set(k, i) })
  const sources = []
  const files = []
  let merged = 0
  entries.forEach((e, i) => {
    const k = shareNormName(e.name)
    if (k && lastAt.get(k) !== i) { merged++; return }
    if (e.kind === 'cms') sources.push(e.value); else files.push(e.value)
  })
  return { vplayerShare: 1, exportedAt: exportedAt || '', count: sources.length + files.length, merged, sources, files }
}

export function isShareBundle(parsed) {
  return !!(parsed && typeof parsed === 'object' && !Array.isArray(parsed) &&
    (Number(parsed.vplayerShare) >= 1 || Number(parsed.videohubShare) >= 1) && (Array.isArray(parsed.sources) || Array.isArray(parsed.files)))
}

// 分享包 → 待写入条目 [{name,body,ext}]；CMS 条目保持 {sources:[条目]} 单源形态，
// 与订阅展开落盘一致；files 原样。认不出返回 null。
export function shareBundleEntries(parsed) {
  if (!isShareBundle(parsed)) return null
  const out = []
  for (const s of parsed.sources || []) {
    if (!s || typeof s !== 'object' || !s.url) continue
    out.push({ name: String(s.name || '分享源'), body: JSON.stringify({ sources: [s] }, null, 2), ext: 'json' })
  }
  for (const f of parsed.files || []) {
    if (!f || typeof f.body !== 'string' || !f.body.trim()) continue
    const ext = ['py', 'js', 'json'].includes(String(f.ext || '').toLowerCase())
      ? String(f.ext).toLowerCase() : 'json'
    out.push({ name: String(f.name || '分享源'), body: f.body, ext })
  }
  return out
}

