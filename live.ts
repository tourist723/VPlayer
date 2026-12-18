// ============ 直播源解析纯层 ============
// 只做纯文本 / 纯 JSON 解析，不发网络请求，离线可测。
// 识别三种常见形态：
//   1. M3U 播放列表（#EXTINF 带 group-title / tvg-name / tvg-logo，
//      #EXTGRP 分组，#EXTVLCOPT 带 User-Agent / Referer）；
//   2. TXT 频道表（「分组,#genre#」分段，「频道名,地址」逐行，
//      同一频道多线路用 # 分隔多个地址）；
//   3. JSON 频道数组（[{name,url,group}] / {channels:[…]} 等）。
// 同名同分组的频道合并成一条，多条地址就是它的多条线路。

export type LiveLine = { url: string, headers?: Record<string, string> }
export type LiveChannel = { name: string, group: string, logo: string, lines: LiveLine[] }

const DEFAULT_GROUP = '未分组'

function cleanName(s) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim()
}

/** 频道唯一键：分组 + 名称（收藏与合并都用它）。 */
export function liveChannelKey(ch) {
  return String(ch?.group || DEFAULT_GROUP) + '|' + String(ch?.name || '')
}

/** 地址看起来能不能交给播放器：只收 http(s) 直链。 */
export function isLiveUrl(u) {
  return /^https?:\/\/\S+$/i.test(String(u == null ? '' : u).trim())
}

/** 文本是不是直播播放列表（M3U 或 TXT 频道表），与订阅 JSON / 目录页区分。 */
export function isLivePlaylistText(text) {
  const t = String(text == null ? '' : text)
  if (!t.trim()) return false
  // JSON 一律不是直播文本：分享包/订阅 JSON 的源正文里常带 #EXTINF 等字符串，
  // 按文本嗅探会把备份源文件误判成直播表、导入 0 个源。JSON 频道表走 parseLiveJson。
  const head = t.trimStart()
  if (head.startsWith('{') || head.startsWith('[')) return false
  if (/#EXTM3U/i.test(t.slice(0, 512))) return true
  if (/#EXTINF\s*:/i.test(t)) return true
  // TXT 频道表：有 #genre# 分段，或多行「名称,http 地址」。
  if (/#genre#/i.test(t)) return true
  let hits = 0
  for (const line of t.split(/\r?\n/)) {
    if (/^[^,\s][^,]{0,60},\s*https?:\/\//i.test(line.trim())) hits++
    if (hits >= 3) return true
  }
  return false
}

function attrOf(extinf, key) {
  const re = new RegExp(key + '\\s*=\\s*"([^"]*)"', 'i')
  const m = re.exec(extinf)
  if (m) return m[1].trim()
  const re2 = new RegExp(key + "\\s*=\\s*'([^']*)'", 'i')
  const m2 = re2.exec(extinf)
  return m2 ? m2[1].trim() : ''
}

/** 解析 M3U / TXT 直播文本 → 频道列表（同名同分组已合并线路）。 */
export function parseLivePlaylist(text) {
  const raw = String(text == null ? '' : text).replace(/^﻿/, '')
  const out = []
  const byKey = {}
  const add = (name, group, logo, url, headers) => {
    const nm = cleanName(name)
    const u = String(url == null ? '' : url).trim()
    if (!nm || !isLiveUrl(u)) return
    const grp = cleanName(group) || DEFAULT_GROUP
    const key = grp + '|' + nm
    let ch = byKey[key]
    if (!ch) {
      ch = { name: nm, group: grp, logo: String(logo || '').trim(), lines: [] }
      byKey[key] = ch
      out.push(ch)
    }
    if (!ch.logo && logo) ch.logo = String(logo).trim()
    if (ch.lines.some(l => l.url === u)) return
    const line = { url: u }
    if (headers && Object.keys(headers).length) line.headers = { ...headers }
    ch.lines.push(line)
  }

  const lines = raw.split(/\r?\n/)
  let pending = null // {name, group, logo, headers}
  let txtGroup = DEFAULT_GROUP
  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) continue
    if (/^#EXTM3U/i.test(line)) continue
    if (/^#EXTINF\s*:/i.test(line)) {
      // 频道名在最后一个逗号之后（属性值里可能带逗号，先剥掉带引号的属性段再找）。
      const noAttrs = line.replace(/[A-Za-z-]+="[^"]*"/g, '')
      const comma = noAttrs.lastIndexOf(',')
      const name = comma >= 0 ? noAttrs.slice(comma + 1) : ''
      pending = {
        name: cleanName(name) || cleanName(attrOf(line, 'tvg-name')),
        group: cleanName(attrOf(line, 'group-title')) || txtGroup,
        logo: attrOf(line, 'tvg-logo'),
        headers: {}
      }
      continue
    }
    if (/^#EXTGRP\s*:/i.test(line)) {
      txtGroup = cleanName(line.replace(/^#EXTGRP\s*:/i, '')) || DEFAULT_GROUP
      if (pending && (!pending.group || pending.group === DEFAULT_GROUP)) pending.group = txtGroup
      continue
    }
    if (/^#EXTVLCOPT\s*:/i.test(line)) {
      const opt = line.replace(/^#EXTVLCOPT\s*:/i, '')
      const eq = opt.indexOf('=')
      if (pending && eq > 0) {
        const k = opt.slice(0, eq).trim().toLowerCase()
        const v = opt.slice(eq + 1).trim()
        if (v && (k === 'http-user-agent' || k === 'user-agent')) pending.headers['User-Agent'] = v
        if (v && (k === 'http-referrer' || k === 'http-referer' || k === 'referer' || k === 'referrer')) pending.headers['Referer'] = v
      }
      continue
    }
    if (line.startsWith('#')) continue
    if (isLiveUrl(line)) {
      // M3U 的地址行；没有 #EXTINF 时用地址末段当频道名兜底。
      if (pending) {
        add(pending.name, pending.group, pending.logo, line, pending.headers)
        pending = null
      } else {
        const seg = line.split(/[?#]/)[0].split('/').filter(Boolean).pop() || '频道'
        add(seg.replace(/\.(m3u8?|ts|mp4)$/i, ''), txtGroup, '', line, null)
      }
      continue
    }
    // TXT 频道表：「分组,#genre#」或「频道名,地址[#地址2]」。
    const comma = line.indexOf(',')
    if (comma > 0) {
      const left = cleanName(line.slice(0, comma))
      const right = line.slice(comma + 1).trim()
      if (/^#genre#$/i.test(right)) {
        txtGroup = left || DEFAULT_GROUP
        continue
      }
      // 地址段可能用 # 分隔多线路；但地址自身的 # 片段不能误切：
      // 只在「#http」处切。
      const urls = right.split(/#(?=https?:\/\/)/i).map(s => s.trim()).filter(isLiveUrl)
      for (const u of urls) add(left, txtGroup, '', u, null)
      continue
    }
    // 「频道名$地址」形态。
    const dollar = line.indexOf('$')
    if (dollar > 0) {
      const u = line.slice(dollar + 1).trim()
      if (isLiveUrl(u)) add(line.slice(0, dollar), txtGroup, '', u, null)
    }
  }
  return out
}

/** JSON 频道表 → 频道列表；认不出返回空数组。 */
export function parseLiveJson(data) {
  let arr = null
  if (Array.isArray(data)) arr = data
  else if (data && typeof data === 'object') {
    for (const k of ['channels', 'channel', 'list', 'data', 'items']) {
      if (Array.isArray(data[k])) { arr = data[k]; break }
    }
  }
  if (!arr) return []
  const out = []
  const byKey = {}
  for (const it of arr) {
    if (!it || typeof it !== 'object') continue
    const name = cleanName(it.name || it.title || it.channel)
    if (!name) continue
    const group = cleanName(it.group || it.groupTitle || it.category || it.type) || DEFAULT_GROUP
    const rawUrls = []
    const pushUrl = (v) => {
      if (typeof v === 'string') rawUrls.push(...v.split(/#(?=https?:\/\/)/i))
      else if (Array.isArray(v)) v.forEach(pushUrl)
      else if (v && typeof v === 'object' && typeof v.url === 'string') rawUrls.push(v.url)
    }
    pushUrl(it.url); pushUrl(it.urls); pushUrl(it.lines); pushUrl(it.playUrl)
    const urls = rawUrls.map(s => String(s).trim()).filter(isLiveUrl)
    if (!urls.length) continue
    const key = group + '|' + name
    let ch = byKey[key]
    if (!ch) {
      ch = { name, group, logo: String(it.logo || it.icon || '').trim(), lines: [] }
      byKey[key] = ch
      out.push(ch)
    }
    for (const u of urls) {
      if (!ch.lines.some(l => l.url === u)) ch.lines.push({ url: u })
    }
  }
  return out
}

/**
 * 合集 / 订阅 JSON 里指向直播播放列表的引用（TVBox 的 lives 等）：
 * [{name,url}]，地址须是 http(s) 且像播放列表（.m3u/.m3u8/.txt 或带 live 字段名）。
 * 只提取引用、不抓取；抓取与入库由界面层做。
 */
export function livePlaylistRefs(data) {
  const out = []
  const seen = {}
  const push = (name, url) => {
    const u = String(url == null ? '' : url).trim()
    if (!isLiveUrl(u) || seen[u]) return
    seen[u] = true
    out.push({ name: cleanName(name) || '直播源', url: u })
  }
  const walk = (j, depth) => {
    if (!j || depth > 3 || typeof j !== 'object') return
    if (Array.isArray(j)) { j.forEach(it => walk(it, depth + 1)); return }
    for (const k of ['lives', 'live', 'liveSources', 'iptv']) {
      const v = j[k]
      if (Array.isArray(v)) {
        for (const it of v) {
          if (typeof it === 'string') push('', it)
          else if (it && typeof it === 'object') push(it.name || it.title, it.url || it.api || it.link)
        }
      } else if (typeof v === 'string') push(j.name || j.title, v)
      else if (v && typeof v === 'object') push(v.name || j.name, v.url || v.api)
    }
    for (const k of ['data', 'config', 'list']) {
      if (j[k] && typeof j[k] === 'object' && !Array.isArray(j[k])) walk(j[k], depth + 1)
    }
  }
  walk(data, 0)
  return out
}

/** 分组清单（保持首次出现顺序）+ 每组频道数。 */
export function liveGroups(channels) {
  const out = []
  const at = {}
  for (const ch of channels || []) {
    const g = String(ch?.group || DEFAULT_GROUP)
    if (at[g] == null) { at[g] = out.length; out.push({ name: g, count: 0 }) }
    out[at[g]].count++
  }
  return out
}
