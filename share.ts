// 视频备份：把全部视频源打成一份 JSON 备份文件，用本脚本「导入源文件」（或该文件的直链）即可还原。
// 格式：{vplayerVideoBackup:1, vplayerShare:1, sources:[CMS 条目], files:[{name,ext,body}]}
// 导入兼容旧标记 vplayerShare / videohubShare（旧版导出的视频备份仍可导入）；
// 导出同时带旧标记 vplayerShare，旧版本也能导入新备份文件。
// sources 与现有订阅导入同构（expandCmsSources 能展开）；files 保存 py/js/v2 规则正文原样。
// 同名判定与导入合并同口径（dedupe.ts 的 normName）：去副本后缀/扩展名/空白、小写。
// 备份里同名多份时导入端只会留一份（后到的覆盖先到的），打包时先合并，
// 计数才与源库显示、导入结果一致，不再出现「库里与备份计数不一致」。
function backupNormName(raw) {
let s = String(raw == null ? '' : raw).trim()
s = s.replace(/\s*[（(]\s*\d+\s*[)）]\s*$/, '')
s = s.replace(/\s*副本\s*$/, '')
s = s.replace(/\.(json|py|js|txt|list|m3u)$/i, '')
s = s.replace(/\s+/g, '')
return s.toLowerCase()
}
// 视频备份打包以源库清单（_index.json 登记的文件）为准，不扫目录凑数：
// 同名源重新导入时旧文件会留作孤儿在存档目录里，扫目录会把孤儿也打包，
// 备份数就比源库显示多（库里与备份计数不一致）。目录里未登记的文件不打包，
// 单独报孤儿数。清单读不到（null）才回退目录扫描，调用方须明说。
// indexEntries: [{file,name}] | null；dirFiles: 目录实际源文件名；builtInFile: 内置源文件名。
export function planVideoBackupFiles(indexEntries, dirFiles, builtInFile) {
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
export function buildVideoBackup(items, exportedAt) {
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
entries.forEach((e, i) => { const k = backupNormName(e.name); if (k) lastAt.set(k, i) })
const sources = []
const files = []
let merged = 0
entries.forEach((e, i) => {
const k = backupNormName(e.name)
if (k && lastAt.get(k) !== i) { merged++; return }
if (e.kind === 'cms') sources.push(e.value); else files.push(e.value)
})
return { vplayerVideoBackup: 1, vplayerShare: 1, exportedAt: exportedAt || '', count: sources.length + files.length, merged, sources, files }
}
export function isVideoBackup(parsed) {
return !!(parsed && typeof parsed === 'object' && !Array.isArray(parsed) &&
(Number(parsed.vplayerVideoBackup) >= 1 || Number(parsed.vplayerShare) >= 1 || Number(parsed.videohubShare) >= 1) && (Array.isArray(parsed.sources) || Array.isArray(parsed.files)))
}
// 视频备份 → 待写入条目 [{name,body,ext}]；CMS 条目保持 {sources:[条目]} 单源形态，
// 与订阅展开落盘一致；files 原样。认不出返回 null。
export function videoBackupEntries(parsed) {
if (!isVideoBackup(parsed)) return null
const out = []
for (const s of parsed.sources || []) {
if (!s || typeof s !== 'object' || !s.url) continue
out.push({ name: String(s.name || '视频源'), body: JSON.stringify({ sources: [s] }, null, 2), ext: 'json' })
}
for (const f of parsed.files || []) {
if (!f || typeof f.body !== 'string' || !f.body.trim()) continue
const ext = ['py', 'js', 'json'].includes(String(f.ext || '').toLowerCase())
? String(f.ext).toLowerCase() : 'json'
out.push({ name: String(f.name || '视频源'), body: f.body, ext })
}
return out
}
const bkStr=(v,m)=>String(v==null?'':v).slice(0,m||500)
const bkSiteList=list=>{const seen=new Set(),out=[];for(const f of Array.isArray(list)?list:[]){const site=bkStr(f&&f.site,500).trim();if(!/^https?:\/\//i.test(site)||seen.has(site))continue;seen.add(site);out.push({site,name:bkStr(f.name,200)||site.replace(/^https?:\/\//,'')})}return out}
// 直播备份：订阅链接 source、节目单 epgUrl、频道表（id/tvg-id、分组、台标、
// 多线路）与收藏全量入备份。线路请求头只保留 UA/Referer 等非凭据头，
// Cookie/Authorization 等凭据头剥离（与直链/密码不进备份同一口径）。
const bkHeaders=h=>{const out={};if(h&&typeof h==='object')for(const k of Object.keys(h)){if(!/^(user-agent|referer|origin|accept|accept-language)$/i.test(k))continue;const v=bkStr(h[k],500).trim();if(v)out[bkStr(k,80)]=v}return out}
const bkLive=list=>{const out=[];for(const p of Array.isArray(list)?list:[]){if(!p||!Array.isArray(p.channels))continue;const channels=[];for(const ch of p.channels){if(!ch||!Array.isArray(ch.lines))continue;const lines=ch.lines.filter(l=>l&&/^https?:\/\//i.test(String(l.url||''))).map(l=>{const hd=bkHeaders(l.headers);return Object.keys(hd).length?{url:bkStr(l.url,2000),headers:hd}:{url:bkStr(l.url,2000)}});if(lines.length)channels.push({id:bkStr(ch.id,200),name:bkStr(ch.name,200),group:bkStr(ch.group,100),logo:bkStr(ch.logo,1000),lines})}if(channels.length||bkStr(p.source,2000))out.push({name:bkStr(p.name,200)||'直播源',source:bkStr(p.source,2000),epgUrl:bkStr(p.epgUrl,2000),channels})}return out}
// 音乐源备份：导入音源的地址 + 脚本正文（粘贴导入的只有正文），还原时逐个重导入验证。
const bkMusicSources=list=>{const seen=new Set(),out=[];for(const m of Array.isArray(list)?list:[]){if(!m)continue;const url=bkStr(m.url,2000).trim();const code=typeof m.code==='string'?m.code:'';if(!url&&!code.trim())continue;const key=url||('code:'+bkStr(m.name,200));if(seen.has(key))continue;seen.add(key);out.push({name:bkStr(m.name,200),version:bkStr(m.version,50),author:bkStr(m.author,200),url,enabled:m.enabled!==false,code})}return out}
const bkPikFavs=list=>{const seen=new Set(),out=[];for(const f of Array.isArray(list)?list:[]){if(!f||(f.type!=='share'&&f.type!=='video')||!f.shareId||(f.type==='video'&&!f.fileId))continue;const key=f.type+':'+f.shareId+'/'+(f.type==='video'?String(f.fileId||''):String(f.parentId||''));if(seen.has(key))continue;seen.add(key);
out.push({key,type:f.type,title:bkStr(f.title||f.name,300),addedAt:Number(f.addedAt)||0,shareId:bkStr(f.shareId,128),parentId:bkStr(f.parentId,128),passCode:bkStr(f.passCode,32),url:bkStr(f.url,500),fileId:bkStr(f.fileId,128),name:bkStr(f.name,300),size:Number(f.size)||0,thumb:bkStr(f.thumb,2000),duration:Number(f.duration)||0,mime:bkStr(f.mime,128),pinned:f.pinned===true,pinnedAt:f.pinned===true?Number(f.pinnedAt)||0:0})}return out}
// —— 全模块数据扩展（此前只备源/清单/直播/网盘收藏/音乐源，追剧、观看与
// 搜索历史、置顶、音乐收藏/歌单/历史、偏好设置都没进备份，还原即丢）——
const bkStrList=(list,cap)=>[...new Set((Array.isArray(list)?list:[]).map(x=>bkStr(x,300).trim()).filter(Boolean))].slice(0,cap||500)
// 直播收藏键单独清洗：新键含 playlist 身份且分组/频道名经百分号编码，
// 中文一字变 9 字符，按 bkLive 的分组 100/频道名 200 上限最长约 2750，
// 不能走 bkStrList 的 300 截断（截断即键损坏、还原对不上）。
// 写入备份前先按备份内的播放列表把旧键（分组|频道名）迁移成带身份的新键，
// 旧备份经 parseBackup 进来也走同一条路；孤儿旧键原样保留不丢。
const bkLiveFavs=(list,playlists)=>[...new Set(migrateLiveFavs(list,playlists).favs.map(x=>bkStr(x,3000).trim()).filter(Boolean))].slice(0,500)
const bkFollow=list=>{const seen=new Set(),out=[];for(const f of Array.isArray(list)?list:[]){if(!f||!f.vodId)continue;const key=bkStr(f.sourceFile,300)+'|'+bkStr(f.vodId,200);if(seen.has(key))continue;seen.add(key);out.push({vodId:bkStr(f.vodId,200),title:bkStr(f.title,300),sourceName:bkStr(f.sourceName,200),sourceFile:bkStr(f.sourceFile,300),pic:bkStr(f.pic,1000),addedAt:Number(f.addedAt)||0,epIndex:Number(f.epIndex)||0,epName:bkStr(f.epName,200),flag:bkStr(f.flag,500),lineIndex:Number(f.lineIndex)||0,seconds:Number(f.seconds)||0,updatedAt:Number(f.updatedAt)||0})}return out}
const bkWatch=list=>{const seen=new Set(),out=[];for(const h of Array.isArray(list)?list:[]){if(!h||!h.vodId)continue;const key=bkStr(h.sourceFile,300)+'|'+bkStr(h.vodId,200);if(seen.has(key))continue;seen.add(key);out.push({vodId:bkStr(h.vodId,200),title:bkStr(h.title,300),sourceName:bkStr(h.sourceName,200),sourceFile:bkStr(h.sourceFile,300),epIndex:Number(h.epIndex)||0,epName:bkStr(h.epName,200),seconds:Number(h.seconds)||0,updatedAt:Number(h.updatedAt)||0})}return out.slice(0,100)}
// 歌曲只留可重解析的标识字段（平台+id+元信息），播放直链类字段不进备份。
const bkSong=s=>{if(!s||!s.id||!s.source)return null;const types=(Array.isArray(s.types)?s.types:[]).filter(t=>t&&t.type).map(t=>({type:bkStr(t.type,20),hash:bkStr(t.hash,200),size:bkStr(t.size,50)}));return {source:bkStr(s.source,20),id:bkStr(s.id,200),songmid:bkStr(s.songmid,200),strMediaMid:bkStr(s.strMediaMid,200),albumMid:bkStr(s.albumMid,200),hash:bkStr(s.hash,200),copyrightId:bkStr(s.copyrightId,200),name:bkStr(s.name,300),singer:bkStr(s.singer,300),albumName:bkStr(s.albumName,300),albumId:bkStr(s.albumId,200),img:bkStr(s.img,1000),intervalSec:Number(s.intervalSec)||0,interval:bkStr(s.interval,50),types}}
const bkSongs=list=>{const seen=new Set(),out=[];for(const raw of Array.isArray(list)?list:[]){const s=bkSong(raw);if(!s)continue;const key=s.source+':'+s.id;if(seen.has(key))continue;seen.add(key);out.push(s)}return out}
const bkMusicData=m=>{const d=m&&typeof m==='object'?m:{};const playlists=[];for(const p of Array.isArray(d.playlists)?d.playlists:[]){if(!p||!p.name)continue;playlists.push({id:bkStr(p.id,100)||('pl'+String(playlists.length)),name:bkStr(p.name,200),createdAt:Number(p.createdAt)||0,songs:bkSongs(p.songs)})}return {favorites:bkSongs(d.favorites),history:bkSongs(d.history).slice(0,100),playlists,searchHistory:bkStrList(d.searchHistory,50),quality:['128k','320k','flac'].includes(d.quality)?d.quality:'320k',playMode:['sequence','random','single'].includes(d.playMode)?d.playMode:'sequence'}}
// 当前备份格式版本。高于此版本的备份来自更新的 VPlayer，字段语义
// 可能已变，拒绝还原而不是半懂不懂地写坏数据（界面提示先升级）。
export const BACKUP_VERSION=2
export function buildBackup(data,exportedAt,appVersion){
const d=data||{}
// 源条目带原文件名 file 与内容指纹 fp：追剧/历史/置顶/删除标记存的
// 是文件名，还原到另一台设备时文件名会变，靠 file→fp/源名重映射
// （见 remapBackupSourceRefs），否则还原后追剧全报「源已删除」。
const files=(Array.isArray(d.sources)?d.sources:[]).filter(f=>f&&f.name&&typeof f.body==='string'&&f.body.trim()).map(f=>({name:bkStr(f.name,300),file:bkStr(f.file,300),fp:fingerprint(f.body),ext:['py','js','json'].includes(String(f.ext||'').toLowerCase())?String(f.ext).toLowerCase():'json',body:f.body}))
const ver=Math.min(BACKUP_VERSION,Math.max(1,Math.floor(Number(d.vplayerBackup)||BACKUP_VERSION)))
// 直播收藏迁移以清洗后的播放列表为准：身份按 source/名称算（bkLive 不存
// 本机 id），清洗前后的截断口径一致，导出→还原→再导出的收藏键才稳定。
const livePlaylists=bkLive(d.livePlaylists)
return {vplayerBackup:ver,exportedAt:exportedAt||'',appVersion:appVersion||'',sources:files,siteFavs:bkSiteList(d.siteFavs),siteImported:bkSiteList(d.siteImported),livePlaylists,liveFavs:bkLiveFavs(d.liveFavs,livePlaylists),pikpakFavs:bkPikFavs(d.pikpakFavs),musicSources:bkMusicSources(d.musicSources),follow:bkFollow(d.follow),watchHistory:bkWatch(d.watchHistory),searchHistory:bkStrList(d.searchHistory,50),pinnedSources:bkStrList(d.pinnedSources),deletedSources:bkStrList(d.deletedSources),demoGone:d.demoGone===true,searchScope:d.searchScope==='all'?'all':'quality',http:{ua:bkStr(d.http&&d.http.ua,500),referer:bkStr(d.http&&d.http.referer,500)},musicData:bkMusicData(d.musicData)}
}
// 单模块备份：与一键备份同格式，只保留该模块字段并标 scope；
// 还原时缺字段不碰（合并/覆盖都只作用于备份里有的字段）。
export function buildModuleBackup(full,scope){
const fields={music:['musicSources','musicData'],live:['livePlaylists','liveFavs'],pikpak:['pikpakFavs'],settings:['searchScope','http','demoGone']}[scope]||[]
const out={vplayerBackup:full.vplayerBackup,exportedAt:full.exportedAt,appVersion:full.appVersion,scope}
for(const f of fields)out[f]=full[f]
return out
}
export function parseBackup(parsed){
if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)||!(Number(parsed.vplayerBackup)>=1))return null
if(Number(parsed.vplayerBackup)>BACKUP_VERSION)return null
return buildBackup(parsed,bkStr(parsed.exportedAt,50),bkStr(parsed.appVersion,20))
}
// 还原后把备份里的源文件名引用重映射到本机实际文件：
// 判据从强到弱——同名文件仍在且源名对得上 → 内容指纹相同 →
// 源名唯一匹配（追剧/历史自带 sourceName，置顶/删除标记靠备份
// 源条目的 file→name）。对不上的保留原值（追剧打开时仍有
// 「源已删除」提示，不静默指向别的源）。current 条目可带 fp。
export function remapBackupSourceRefs(backup,current){
const cur=(Array.isArray(current)?current:[]).filter(x=>x&&x.file)
const byFile=new Map(cur.map(x=>[String(x.file),x]))
const byName=new Map(),byFp=new Map()
for(const x of cur){
const nk=normName(String(x.name||''))
if(nk)byName.set(nk,byName.has(nk)?null:x)
if(x.fp)byFp.set(String(x.fp),byFp.has(String(x.fp))?null:x)
}
const bakByFile=new Map()
for(const f of (backup&&backup.sources)||[])if(f&&f.file)bakByFile.set(String(f.file),f)
let remapped=0,unmapped=0
const resolve=(oldFile,sourceName)=>{
const old=String(oldFile||'')
if(!old)return old
const bak=bakByFile.get(old)
const hit=byFile.get(old)
if(hit&&(!bak||normName(String(hit.name||''))===normName(String(bak.name||''))||(bak.fp&&hit.fp&&String(hit.fp)===String(bak.fp))))return old
if(bak&&bak.fp){const x=byFp.get(String(bak.fp));if(x){remapped++;return String(x.file)}}
const name=String(sourceName||(bak&&bak.name)||'')
if(name){const x=byName.get(normName(name));if(x){remapped++;return String(x.file)}}
unmapped++
return old
}
const remapRows=list=>{
const seen=new Set(),out=[]
for(const r of Array.isArray(list)?list:[]){
const next={...r,sourceFile:resolve(r&&r.sourceFile,r&&r.sourceName)}
const key=next.sourceFile+'|'+String(next.vodId||'')
if(seen.has(key))continue
seen.add(key);out.push(next)
}
return out
}
const remapFiles=list=>[...new Set((Array.isArray(list)?list:[]).map(f=>resolve(f,'')))]
return {follow:remapRows(backup&&backup.follow),watchHistory:remapRows(backup&&backup.watchHistory),pinnedSources:remapFiles(backup&&backup.pinnedSources),deletedSources:remapFiles(backup&&backup.deletedSources),remapped,unmapped}
}
export function backupCounts(b){const md=b&&b.musicData?b.musicData:{favorites:[],playlists:[]};return b?{sources:b.sources.length,siteFavs:b.siteFavs.length,siteImported:b.siteImported.length,live:b.livePlaylists.length,liveChannels:b.livePlaylists.reduce((n,p)=>n+p.channels.length,0),pikpakFavs:b.pikpakFavs.length,musicSources:(b.musicSources||[]).length,follow:(b.follow||[]).length,watchHistory:(b.watchHistory||[]).length,musicFavs:(md.favorites||[]).length,musicPlaylists:(md.playlists||[]).length}:{sources:0,siteFavs:0,siteImported:0,live:0,liveChannels:0,pikpakFavs:0,musicSources:0,follow:0,watchHistory:0,musicFavs:0,musicPlaylists:0}}
export function mergeSiteList(cur,inc){const seen=new Set((cur||[]).map(f=>f.site));const fresh=(inc||[]).filter(f=>!seen.has(f.site));return {list:[...(cur||[]),...fresh],added:fresh.length}}
export function mergeLivePlaylists(cur,inc,now){const out=[...(cur||[])];let added=0,updated=0;for(const p of inc||[]){const at=out.findIndex(x=>(p.source&&x.source===p.source)||x.name===p.name);const entry={id:at>=0?out[at].id:'live'+String(now||Date.now())+String(out.length),name:p.name,source:p.source,epgUrl:p.epgUrl||(at>=0?out[at].epgUrl:''),updatedAt:Number(now)||Date.now(),channels:(p.channels&&p.channels.length)?p.channels:(at>=0?out[at].channels:[])};if(at>=0){out[at]=entry;updated++}else{out.push(entry);added++}}return {list:out,added,updated}}
export function mergePikpakFavs(cur,inc){const seen=new Set((cur||[]).map(f=>f.key));const fresh=(inc||[]).filter(f=>!seen.has(f.key));return {list:[...fresh,...(cur||[])],added:fresh.length}}
// 通用合并：按 key 去重补新增（现有优先，备份同键不覆盖现有进度）。
export function mergeByKey(cur,inc,keyOf){const seen=new Set((cur||[]).map(keyOf));const fresh=(inc||[]).filter(x=>!seen.has(keyOf(x)));return {list:[...(cur||[]),...fresh],added:fresh.length}}
export function mergeMusicData(cur,inc){const c=bkMusicData(cur),n=bkMusicData(inc);const fav=mergeByKey(c.favorites,n.favorites,s=>s.source+':'+s.id);const his=mergeByKey(c.history,n.history,s=>s.source+':'+s.id);const pls=c.playlists.slice();let plAdded=0;for(const p of n.playlists){const at=pls.findIndex(x=>x.name===p.name);if(at>=0){const merged=mergeByKey(pls[at].songs,p.songs,s=>s.source+':'+s.id);pls[at]={...pls[at],songs:merged.list}}else{pls.push(p);plAdded++}}return {data:{favorites:fav.list,history:his.list.slice(0,100),playlists:pls,searchHistory:bkStrList([...c.searchHistory,...n.searchHistory],50),quality:c.quality,playMode:c.playMode},added:fav.added+plAdded}}

// ===== 还原事务计划（纯层，先校验全量再提交、失败可回滚）=====
// 现有还原是逐段直写：覆盖模式先删现有源，再依次写源/收藏/直播/网盘/
// 追剧/音乐，中途失败就停在半还原状态，且没有一份「已写了什么、怎么
// 退回去」的清单。parseBackup 又会把坏字段静默清洗成空值——例如
// livePlaylists 写坏成对象时会被当成空列表，覆盖还原即静默清空直播。
// 本层只做纯计算、不碰 Storage/文件：
//   1. validateRestoreBackup 对原始备份全量校验，结构错误（版本、字段
//      类型）是 error，单条坏条目/孤儿引用是 warning 并逐条列出；
//   2. planRestore 校验不过就不给 backup/steps（调用方无从提交），
//      校验过才给清洗后的 backup、提交步骤与逆序回滚清单；
//   3. 调用方提交前用 snapshotRestoreState 抓当前状态快照（覆盖模式
//      必须在删任何现有数据之前抓），每完成一步记下 step id，失败时
//      用 rollbackRestorePlan 拿到只含已完成步骤的逆序回滚清单执行。
// 步骤顺序与现有还原阶段一致；直播播放列表与收藏同一步（同文件落盘，
// 分开写会出现列表已换、收藏还是旧键的中间态）。
const RESTORE_STEPS = [
{ id: 'sources', label: '视频源', fields: ['sources'], kind: 'files' },
{ id: 'siteFavs', label: '源链接收藏/清单', fields: ['siteFavs', 'siteImported'], kind: 'value' },
{ id: 'live', label: '直播播放列表与收藏', fields: ['livePlaylists', 'liveFavs'], kind: 'value' },
{ id: 'pikpakFavs', label: '网盘收藏', fields: ['pikpakFavs'], kind: 'value' },
{ id: 'follow', label: '追剧/观看与搜索历史', fields: ['follow', 'watchHistory', 'searchHistory'], kind: 'value' },
{ id: 'prefs', label: '置顶/删除标记与偏好', fields: ['pinnedSources', 'deletedSources', 'demoGone', 'searchScope', 'http'], kind: 'value' },
{ id: 'musicData', label: '音乐收藏/歌单/历史', fields: ['musicData'], kind: 'value' },
{ id: 'musicSources', label: '音乐源', fields: ['musicSources'], kind: 'files' },
]
const RESTORE_ARRAY_FIELDS = ['sources', 'siteFavs', 'siteImported', 'livePlaylists', 'liveFavs',
'pikpakFavs', 'musicSources', 'follow', 'watchHistory', 'searchHistory', 'pinnedSources', 'deletedSources']
function restoreClone(value) {
if (value === undefined) return undefined
try { return JSON.parse(JSON.stringify(value)) } catch (e) { return value }
}
// 全量校验原始备份（parseBackup 清洗之前）：error 表示语义不可靠、
// 不得提交；warning 表示该条会被清洗丢弃或成为孤儿，提交前应明说。
export function validateRestoreBackup(parsed) {
const errors = []
const warnings = []
const err = (field, index, reason) => errors.push({ field, index, reason })
const warn = (field, index, reason) => warnings.push({ field, index, reason })
if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
err('', -1, '不是备份对象')
return { ok: false, version: 0, errors, warnings }
}
const version = Number(parsed.vplayerBackup)
if (!(version >= 1)) err('vplayerBackup', -1, '缺少备份版本标记')
else if (version > BACKUP_VERSION) err('vplayerBackup', -1, '备份来自更新版本，先升级再还原')
for (const field of RESTORE_ARRAY_FIELDS) {
if (field in parsed && !Array.isArray(parsed[field])) {
err(field, -1, '字段类型不对（应为数组），按空列表还原会静默清空现有数据')
}
}
for (const field of ['http', 'musicData']) {
if (field in parsed && (!parsed[field] || typeof parsed[field] !== 'object' || Array.isArray(parsed[field]))) {
err(field, -1, '字段类型不对（应为对象）')
}
}
if ('demoGone' in parsed && typeof parsed.demoGone !== 'boolean') warn('demoGone', -1, '类型不对，还原时按未删除处理')
if ('searchScope' in parsed && parsed.searchScope !== 'all' && parsed.searchScope !== 'quality') {
warn('searchScope', -1, '取值不对，还原时按默认范围处理')
}
const rows = field => Array.isArray(parsed[field]) ? parsed[field] : []
const sourceNames = new Set()
rows('sources').forEach((s, i) => {
if (!s || typeof s !== 'object' || !String(s.name || '').trim() || typeof s.body !== 'string' || !s.body.trim()) {
warn('sources', i, '源条目缺名称或正文，还原时会跳过')
return
}
if (s.ext && !['py', 'js', 'json'].includes(String(s.ext).toLowerCase())) warn('sources', i, '源扩展名不对，还原时按 json 处理')
const nk = normName(String(s.name))
if (nk && sourceNames.has(nk)) warn('sources', i, '与备份内另一源同名，还原时后到覆盖先到')
if (nk) sourceNames.add(nk)
})
// 直播：播放列表身份重复会被合并更新；收藏键认不出/对不上任何
// 播放列表的是孤儿（合并还原时可能对上本机已有列表，只警告不拦截）。
const liveIds = new Set()
const liveChannelKeys = new Set()
rows('livePlaylists').forEach((p, i) => {
if (!p || typeof p !== 'object' || !Array.isArray(p.channels)) {
warn('livePlaylists', i, '播放列表缺频道表，还原时会跳过')
return
}
const identity = livePlaylistIdentity(p)
if (identity && liveIds.has(identity)) warn('livePlaylists', i, '与备份内另一播放列表身份相同（同订阅地址或同名），还原时合并更新')
if (identity) liveIds.add(identity)
p.channels.forEach((ch, j) => {
if (!ch || typeof ch !== 'object' || !Array.isArray(ch.lines) ||
!ch.lines.some(l => l && /^https?:\/\//i.test(String(l.url || '')))) {
warn('livePlaylists', i, '频道 ' + String(j) + ' 无可用线路，还原时会跳过该频道')
return
}
liveChannelKeys.add(liveChannelKey(ch))
})
})
rows('liveFavs').forEach((k, i) => {
const parsedKey = typeof k === 'string' ? parseLiveFavKey(k.trim()) : null
if (!parsedKey || !parsedKey.name) {
warn('liveFavs', i, '收藏键认不出，原样保留但不会命中任何频道')
} else if (parsedKey.version === 2 && !liveIds.has(parsedKey.playlist)) {
warn('liveFavs', i, '收藏所属播放列表不在备份内，合并还原时靠本机同身份列表对上')
} else if (parsedKey.version === 1 && !liveChannelKeys.has(k.trim())) {
warn('liveFavs', i, '旧收藏键在备份内无对应频道，保留为孤儿不迁移')
}
})
rows('musicSources').forEach((m, i) => {
if (!m || typeof m !== 'object' || (!String(m.url || '').trim() && !String(m.code || '').trim())) {
warn('musicSources', i, '音乐源缺地址与正文，还原时会跳过')
}
})
rows('pikpakFavs').forEach((f, i) => {
if (!f || typeof f !== 'object' || (f.type !== 'share' && f.type !== 'video') || !f.shareId || (f.type === 'video' && !f.fileId)) {
warn('pikpakFavs', i, '网盘收藏条目不完整，还原时会跳过')
}
})
for (const field of ['follow', 'watchHistory']) {
rows(field).forEach((r, i) => {
if (!r || typeof r !== 'object' || !r.vodId) warn(field, i, '条目缺 vodId，还原时会跳过')
})
}
for (const field of ['siteFavs', 'siteImported']) {
rows(field).forEach((f, i) => {
if (!f || typeof f !== 'object' || !/^https?:\/\//i.test(String(f.site || '').trim())) {
warn(field, i, '源链接条目无可用站点地址，还原时会跳过')
}
})
}
for (const field of ['searchHistory', 'pinnedSources', 'deletedSources']) {
rows(field).forEach((v, i) => {
if (typeof v !== 'string' || !v.trim()) warn(field, i, '条目不是非空字符串，还原时会跳过')
})
}
return { ok: errors.length === 0, version: version >= 1 ? version : 0, errors, warnings }
}
// 还原计划：mode 必须显式给 merge/overwrite（事务语义不同，不猜）。
// 校验有 error 时 backup 为 null、steps 为空——先校验全量再提交，
// 不存在「写了一半才发现备份坏了」。覆盖模式下备份里缺失的字段
// （旧版备份没有新字段）会清空现有数据，逐字段列进 missingFields
// 并警告，调用方确认前必须让用户看见；合并模式缺失字段直接跳过。
export function planRestore(parsed, mode) {
const validation = validateRestoreBackup(parsed)
const errors = validation.errors.slice()
const warnings = validation.warnings.slice()
if (mode !== 'merge' && mode !== 'overwrite') {
errors.push({ field: 'mode', index: -1, reason: '还原模式必须是 merge 或 overwrite' })
}
if (errors.length) {
return { ok: false, mode: mode || '', version: validation.version, errors, warnings, backup: null, counts: null, steps: [], rollback: [] }
}
const backup = parseBackup(parsed)
if (!backup) {
errors.push({ field: '', index: -1, reason: '备份清洗失败' })
return { ok: false, mode, version: validation.version, errors, warnings, backup: null, counts: null, steps: [], rollback: [] }
}
const over = mode === 'overwrite'
const steps = RESTORE_STEPS.map(spec => {
const missingFields = spec.fields.filter(f => !(f in parsed))
const presentFields = spec.fields.filter(f => f in parsed)
const count = presentFields.reduce((n, f) => n + (Array.isArray(backup[f]) ? backup[f].length : 1), 0)
if (over) {
for (const f of missingFields) warnings.push({ field: f, index: -1, reason: '备份里没有此字段，覆盖还原会清空现有数据' })
}
return {
id: spec.id, label: spec.label, fields: spec.fields.slice(), kind: spec.kind,
// 合并模式且备份里整段缺失：跳过不写；覆盖模式永远 replace（含清空）。
action: !over && !presentFields.length ? 'skip' : over ? 'replace' : 'merge',
count, destructive: over, snapshotRequired: true, missingFields,
}
})
// 回滚清单与提交逆序；files 类步骤（源/音乐源）快照必须含文件正文，
// 只记文件名退不回被覆盖/删除的文件，清单里明说 needsFileBodies。
const rollback = steps.filter(s => s.action !== 'skip').slice().reverse().map(s => ({
id: s.id, label: s.label, fields: s.fields.slice(), kind: s.kind,
action: 'restore-snapshot', needsFileBodies: s.kind === 'files',
}))
return { ok: true, mode, version: validation.version, errors, warnings, backup, counts: backupCounts(backup), steps, rollback }
}
// 提交前快照：current 按备份字段名给当前值（源/音乐源给文件清单与
// 正文、直播给播放列表与收藏、其余给 Storage 现值），深拷贝防提交
// 过程改动污染快照。缺失字段逐个列出，回滚时知道哪些退不回去。
export function snapshotRestoreState(current) {
const cur = current && typeof current === 'object' ? current : {}
const fields = {}
const capturedFields = []
const missingFields = []
for (const spec of RESTORE_STEPS) {
for (const f of spec.fields) {
if (f in cur && cur[f] !== undefined) {
fields[f] = restoreClone(cur[f])
capturedFields.push(f)
} else {
missingFields.push(f)
}
}
}
return { fields, capturedFields, missingFields }
}
// 失败回滚清单：只回滚已完成的步骤（未提交的不用退），逆序执行；
// 带上快照值供调用方直接写回。snapshotComplete 为 false 表示快照
// 缺字段、退不全，调用方必须明说而不是假装已回滚。
export function rollbackRestorePlan(plan, completedIds, snapshot) {
if (!plan || !plan.ok) return { complete: false, steps: [], skipped: [], unknown: [] }
const completed = new Set(Array.isArray(completedIds) ? completedIds.map(String) : [])
const known = new Set(plan.steps.map(s => s.id))
const unknown = [...completed].filter(id => !known.has(id))
const snapFields = snapshot && snapshot.fields && typeof snapshot.fields === 'object' ? snapshot.fields : {}
const steps = plan.rollback.filter(s => completed.has(s.id)).map(s => {
const values = {}
let snapshotComplete = true
for (const f of s.fields) {
if (f in snapFields) values[f] = restoreClone(snapFields[f])
else snapshotComplete = false
}
return { ...s, values, snapshotComplete }
})
const skipped = plan.steps.filter(s => s.action !== 'skip' && !completed.has(s.id)).map(s => s.id)
return { complete: unknown.length === 0 && steps.every(s => s.snapshotComplete), steps, skipped, unknown }
}

// ===== 合并自 labels.ts（减少根目录文件数，编译二分）=====
// 选集区标签规范化（纯函数，供 index.tsx 使用，tests/check_labels.mjs 直接跑）。
// 源返回的剧集名五花八门：第12集 / 12 / EP12 / 第12话 / 更新至12集 / HD中文字 /
// 甚至整条站名（有的站把每集都叫成站名）。原始文本直接当
// Button 标题会把按钮撑成竖排多行，一行里高度各不相同（真机截图即如此）。
// 这里统一压成「短、单行、可辨识」的标签；完整原名仍保留在 episodes 里，
// 播放提示与观看历史用的都是原名，不受显示影响。
// 手机：4 列 × 78pt = 312 + 3×8 间距 = 336，iPhone 上 List 内容区约 353，留余量；48 集/页。
// iPad 宽屏（场景宽 ≥700）：8 列、96 集/页，按钮宽按可用宽均分。
export const EP_COLS=4
export const EP_W=78
export const EP_PAGE=48
export const EP_COLS_WIDE=8
export const EP_PAGE_WIDE=96
export function epGrid(width:number):{cols:number,w:number,page:number}{
if(!(width>=700)){
// 窄屏/分屏窄窗按可用宽反算列宽防溢出（320 宽固定 78 必溢），下限 44 守触控。
const w=width>0?Math.max(44,Math.min(EP_W,Math.floor((width-32-(EP_COLS-1)*8)/EP_COLS))):EP_W
return {cols:EP_COLS,w,page:EP_PAGE}
}
const w=Math.max(64,Math.floor((width-32-(EP_COLS_WIDE-1)*8)/EP_COLS_WIDE))
return {cols:EP_COLS_WIDE,w,page:EP_PAGE_WIDE}
}
function epNum(text:string):number{
 // 纯集号：第12集 / 12集 / 12 / EP12 / 第12话 / 更新至12集
const m=text.match(/^第?(\d{1,4})\s*[集话期回]?$/)
||text.match(/^(?:EP|E)(\d{1,4})$/i)
||text.match(/第(\d{1,4})\s*[集话期回]/)
||text.match(/^(\d{1,4})\s*[集话期回]/)
||(/[集话期]/.test(text)?text.match(/(\d{1,4})/):null)
if(!m)return -1
const n=Number(m[1])
return n>0?n:-1
}
// 按显示宽度截断（中文/全角计 1，ASCII 计 0.55）：78pt 的按钮里 caption 字号
// 大约能放 4.2 个全角宽，半角字符不白占一个中文字的位置（"HD中文字" 能完整显示）。
function charWidth(ch:string):number{
return /[\u0000-\u00ff]/.test(ch)?0.55:1
}
function clipLabel(text:string,max:number):string{
let out=''
let w=0
for(const ch of text){
const cw=charWidth(ch)
if(w+cw>max)return out+'…'
out+=ch
w+=cw
}
return out
}
export function epLabel(raw:string,index:number):string{
const t=String(raw??'').replace(/\s+/g,'')
if(!t)return '第'+String(index+1)+'集'
const n=epNum(t)
 // 「第N集」最多 4 个全角宽度：N<100 用「第N集」，三位数用「N集」。
if(n>0)return n<100?'第'+String(n)+'集':String(n)+'集'
 // 非集号（清晰度/语言/花絮…）：按显示宽度截断，保证单行不折行。
return clipLabel(t,4.2)
}
// 线路名常是完整 URL（有的站 flag 就是 https://…/search?wd=）或一长串站名，
// 当按钮标题会竖排两三行把整行顶高。压成「线路N」，原始值由调用方另行回显。
export function lineLabel(raw:string,index:number):string{
const t=String(raw??'').trim()
if(!t)return '线路'+String(index+1)
if(/^https?:\/\//i.test(t))return '线路'+String(index+1)
if(t.length>8||/[\/?#&=]/.test(t))return '线路'+String(index+1)
return t
}
// 整条线路的显示标签（全量，按线路顺序，序号即第几集）。
// 有的源把每一集 name 都填成同一个站名，截断后全是同一串，用户分不清要点哪一集
// —— 重复率过高时整条线路退回「第N集」序号。短剧（≤8 集）不做这个判断，
// 避免把「HD中文字/HD国语」这类清晰度标签冲掉。
// 返回全量而不是当前页：翻页时序号必须保持全局连续（第 49 集仍是第 49 集）。
export function epLabels(names:string[]):string[]{
const raw=names.map((name,i)=>epLabel(name,i))
if(names.length<=8)return raw
const uniq=new Set(raw) // Set 判重：长剧此前 indexOf 为 O(N²)
if(uniq.size<Math.ceil(raw.length*0.7)){
return names.map((_,i)=>'第'+String(i+1)+'集')
}
return raw
}

// 集数自动重排（纯函数）：源给的顺序常乱（倒序、番外插中间、同集重复），
// 直接平铺就是杂乱网格。规则：同线路同名同地址去重；能认出集号的占多数时
// 按集号升序，番外/花絮/预告等非正片排到正片之后并保持原相对顺序；
// 认不出集号为主（电影清晰度/语言标签）时不乱动原顺序。只改显示顺序，
// 播放仍按对象在可用列表里定位，集的身份不变。
export function epArrange(items:any[]):any[]{
const seen=new Set<string>()
const uniq:any[]=[]
for(const e of items||[]){
const key=String(e?.flag??'')+'|'+String(e?.name??'').replace(/\s+/g,'').toLowerCase()+'|'+String(e?.id??'')
if(seen.has(key))continue
seen.add(key);uniq.push(e)
}
const tagged=uniq.map((e,i)=>({e:e,i:i,n:epNum(String(e?.name??'').replace(/\s+/g,''))}))
const numeric=tagged.filter(x=>x.n>0)
if(numeric.length<3||numeric.length<Math.ceil(tagged.length/2))return uniq
const rest=tagged.filter(x=>x.n<=0)
numeric.sort((a,b)=>(a.n-b.n)||(a.i-b.i))
return numeric.concat(rest).map(x=>x.e)
}

// ===== 合并自 migrate.ts（减少根目录文件数，编译二分）=====
// MIGRATION-OLD-PATH-BEGIN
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

// MIGRATION-OLD-PATH-END

// ---- 原 dedupe.ts 纯层（合并，注释保留）----
// 判定规则（从强到弱）：
//   1. 内容指纹相同 → 一定是同一份源，跳过（或覆盖，内容相同没有区别）。
//   2. 名称归一后相同、内容不同 → 同一个源的新版本，覆盖原文件而不是新增一条。
//   3. 名称不同、内容也不同 → 新源。
// 名称归一：去扩展名、去空白、去「(xxx)」「【xxx】」这类后缀、小写，这样
// 「示例影院」「示例影院.json」「示例影院 (1)」都会归一到同一个键。
// 源库去重：导入几百个订阅时，同一份源会被反复导入（同一部剧常挂着好几个
// 一模一样的条目、或者用户把同一个订阅点了几次「抓取」）。重复条目会让源库列表
// 变长、全源搜索把同一个源搜 N 遍（时间成倍增加），结果里也会出现重复卡片。
export type ExistingSource={file:string,name:string}
export type IncomingSource={name:string,body:string}
export type DedupeAction='add'|'replace'|'skip'
// reason 说明这条计划为什么这么定，导入报告按它分类计数（成功/重复/重复新版/
// 重复旧版不覆盖/同批被后到版本取代），用户才能对上「导 200 只进 100」的账。
export type DedupeReason='new'|'same'|'newer'|'older'|'superseded'|'same-batch'
export type DedupePlan={action:DedupeAction;name:string;body:string;file?:string;reason?:DedupeReason;detail?:string}
export type DedupeStats={added:number,updated:number,skipped:number}
export function normName(raw:string):string{
let s=String(raw??'').trim()
 // 去掉导入时可能带上的副本后缀：「xxx (1)」「xxx(2)」「xxx 副本」
s=s.replace(/\s*[（(]\s*\d+\s*[)）]\s*$/,'')
s=s.replace(/\s*副本\s*$/,'')
 // 去掉扩展名（.json/.py/.js/.txt）与所有空白
s=s.replace(/\.(json|py|js|txt|list|m3u)$/i,'')
s=s.replace(/\s+/g,'')
return s.toLowerCase()
}
// 源文件的文件名（不含目录）。同一份源包被复制进不同目录时，路径不同、
// 文件名相同 —— 真机上是几百个源、十几批，每批「首败」都在 #10 且同名，
// 就是这个形态。去重得能看见文件名本身，所以单独抽出来。
export function baseNameOf(file:string):string{
const s=String(file??'').replace(/\\/g,'/')
const i=s.lastIndexOf('/')
return (i>=0?s.slice(i+1):s).trim().toLowerCase()
}
// djb2：对压缩掉空白的内容算指纹。不同缩进/换行的同一份 JSON 会得到同一个值，
// 这正是「内容相同」的判据；换行与空格不改变语义。
export function fingerprint(body:string):string{
const s=String(body??'').replace(/\s+/g,'')
let h=5381
for(let i=0;i<s.length;i++){
h=((h*33)^s.charCodeAt(i))>>>0
}
return h.toString(36)+'-'+String(s.length)
}
// —— 导入诊断：版本判据 + 损坏/缺支持分类 + shims 自检清单 ——
// 重复源取「最新修复版本」的判据（从强到弱）：
//   1. 内容指纹相同 → 同一份，重复跳过。
//   2. 两边都写了版本号（__version__/version 字段/文件头 vX.Y.Z）→ 版本高者胜；
//      导入的是低版本（或同版本不同内容）→ 旧版不覆盖库里已修复的版本。
//   3. 两边都写了日期（文件头 2026-01-02 / 20260102）→ 日期新者胜，旧者不覆盖。
//   4. 没有可比的版本信息 → 无法证明谁旧，按导入顺序后到为准（用户主动导入
//      修复版的常见形态就是无版本号）；同一次导入同名多份取最后一份，
//      前面的记「同批被后到版本取代」，不再像以前那样先到先得留旧版。
export type SourceVersion={ver:number[]|null,date:number,label:string}
export function sourceVersion(body:string):SourceVersion{
const s=String(body??'')
const head=s.slice(0,4000)
let ver:number[]|null=null
let label=''
const vm=head.match(/__version__\s*=\s*['"](\d+(?:\.\d+){0,3})['"]/)
||head.match(/["']version["']\s*:\s*["']v?(\d+(?:\.\d+){1,3})["']/)
||head.match(/(?:版本|ver(?:sion)?)\s*[:：]?\s*v?(\d+(?:\.\d+){1,3})/i)
||head.match(/(?:^|[\s#/*])v(\d+\.\d+(?:\.\d+){0,2})(?=[\s#/*]|$)/m)
if(vm){ver=vm[1].split('.').map(x=>parseInt(x,10));label='v'+vm[1]}
let date=0
const dm=head.match(/(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})/)||head.match(/(?:^|\D)(20\d{2})(\d{2})(\d{2})(?:\D|$)/)
if(dm){const y=parseInt(dm[1],10),mo=parseInt(dm[2],10),d=parseInt(dm[3],10);if(mo>=1&&mo<=12&&d>=1&&d<=31)date=y*10000+mo*100+d}
if(!label&&date)label=String(date)
return {ver,date,label}
}
function cmpVer(a:number[],b:number[]):number{
const n=Math.max(a.length,b.length)
for(let i=0;i<n;i++){const x=a[i]||0,y=b[i]||0;if(x!==y)return x>y?1:-1}
return 0
}
// 返回 'newer'（导入份更新）/ 'older'（导入份更旧或同版不同内容，不覆盖）/
// 'unknown'（无可比版本信息，按导入顺序后到为准）。
export function compareFreshness(incomingBody:string,existingBody:string):{kind:string,detail:string}{
const a=sourceVersion(incomingBody)
const b=sourceVersion(existingBody)
if(a.ver&&b.ver){
const c=cmpVer(a.ver,b.ver)
if(c>0)return {kind:'newer',detail:b.label+' → '+a.label}
return {kind:'older',detail:'库里 '+b.label+'，导入份 '+a.label+(c===0?'（同版本内容不同）':'')}
}
if(a.date&&b.date){
if(a.date>b.date)return {kind:'newer',detail:String(b.date)+' → '+String(a.date)}
return {kind:'older',detail:'库里 '+String(b.date)+'，导入份 '+String(a.date)}
}
return {kind:'unknown',detail:'无版本号，按导入顺序取后到'}
}
// shims 自检清单：shims/ 与 base/ 实际提供的顶层模块（离线测试与目录逐项对账，
// 新增 shim 必须同步登记，否则导入诊断会把已支持的依赖误报「缺少支持」）。
export const SHIM_MODULES=['base','Crypto','Cryptodome','HTMLParser','_netcore','bs4','cachetools','cloudscraper','cryptography','curl_cffi','demjson','fake_useragent','jinja2','json5','jsonpath','lxml','pyaes','pyquery','requests','urllib2','urllib3','urlparse']
// Python 标准库常用顶层模块（插件 import 这些不算缺支持）。
export const PY_STDLIB_MODULES=['abc','argparse','ast','asyncio','base64','binascii','bisect','calendar','codecs','collections','concurrent','configparser','contextlib','copy','csv','ctypes','datetime','decimal','difflib','email','enum','errno','fnmatch','functools','gc','glob','gzip','hashlib','heapq','hmac','html','http','importlib','inspect','io','itertools','json']
.concat(['locale','logging','lzma','math','mimetypes','multiprocessing','operator','os','pathlib','pickle','platform','pprint','queue','random','re','secrets','shlex','shutil','signal','socket','sqlite3','ssl','string','struct','subprocess','sys','tarfile','tempfile','textwrap','threading','time','traceback','types','typing','unicodedata','urllib','uuid','warnings','weakref','xml','zipfile','zlib','_thread'])
export type SourceClass={kind:'ok'|'broken'|'unsupported',reason:string,missing:string[]}
// 导入时静态分类（不执行代码）：损坏=语法/格式明显不对，缺支持=依赖了宿主没有的
// 模块或 jar/Java/native 形态。分类只进报告、不拦截落盘——缺支持的源补了 shim
// 后重启即可用，删掉反而要用户重新找文件。
export function classifySource(name:string,ext:string,body:string):SourceClass{
const s=String(body??'')
const e=String(ext??'').toLowerCase().replace(/^\./,'')
if(!s.trim())return {kind:'broken',reason:'空内容',missing:[]}
if(s.trimStart().startsWith('<'))return {kind:'broken',reason:'内容是网页 HTML，不是源文件',missing:[]}
if(e==='json'){
try{JSON.parse(s)}catch(err){return {kind:'broken',reason:'JSON 语法错误',missing:[]}}
return {kind:'ok',reason:'',missing:[]}
}
if(e==='py'){
if(/\b(?:csp_|Guard\b)|\.jar\b|\.dex\b|from\s+java\.|import\s+java\./.test(s))return {kind:'unsupported',reason:'依赖 jar/Java 形态，iOS 无 JVM',missing:['jar/Java']}
// 加密/混淆插件只有 exec/eval 加载器、Spider 类解码后才出现，不算损坏；
// 子类名带 Spider 前后缀（class MySpider(Spider)）同样认。
if(!/class\s+\w*Spider\w*\s*[:(]/.test(s)&&!(/\b(?:exec|eval)\s*\(/.test(s)&&/(?:b64decode|marshal\.loads|zlib\.decompress|codecs\.decode|__import__\s*\()/.test(s)))return {kind:'broken',reason:'没有 Spider 类（格式不对或文件截断）',missing:[]}
const known=new Set(SHIM_MODULES.concat(PY_STDLIB_MODULES))
const missing:string[]=[]
const seen=new Set<string>()
const re=/^[ \t]*(?:from|import)[ \t]+([A-Za-z_][\w]*)/gm
let m:any=null
while((m=re.exec(s))!==null){
const top=String(m[1])
if(known.has(top)||seen.has(top))continue
seen.add(top);missing.push(top)
}
const re2=/__import__\(\s*['"]([A-Za-z_][\w]*)/g
while((m=re2.exec(s))!==null){
const top=String(m[1])
if(known.has(top)||seen.has(top))continue
seen.add(top);missing.push(top)
}
if(missing.length)return {kind:'unsupported',reason:'缺模块 '+missing.join('、'),missing}
return {kind:'ok',reason:'',missing:[]}
}
if(e==='js'){
// 混淆 JS（eval(atob(...)) / _0x 标识符 / 裸 rule 赋值）同样是可执行源结构。
if(!/Spider|module\.exports|exports\.|function\s+\w+|(?:^|\n)\s*(?:var|let|const)?\s*rule\s*=\s*\{|\b(?:eval|Function)\s*\(\s*(?:atob|unescape|decodeURIComponent)\s*\(|_0x[0-9a-fA-F]{4,}/.test(s))return {kind:'broken',reason:'认不出 JS 源结构',missing:[]}
return {kind:'ok',reason:'',missing:[]}
}
return {kind:'ok',reason:'',missing:[]}
}
// 给定已有列表与本批要写入的源，算出每个源该 add / replace / skip。
// fpOf 负责读已有文件的内容指纹（调用方传异步读盘；同名项才会被问到）。
export async function planBatch(
existing:ExistingSource[],
incoming:IncomingSource[],
fpOf?:(file:string)=>Promise<string>|string
):Promise<DedupePlan[]>{
const byName=new Map<string,ExistingSource>()
for(const e of existing){
const k=normName(e.name)
if(!k)continue
  // 同名多条（历史遗留的重复）取第一条：后续的由「去重」按钮清理。
if(!byName.has(k))byName.set(k,e)
}
const plans:DedupePlan[]=[]
  // 同批同名多份（200 源里同一源出现几次、后面是修复版）：只保留最后一份参与
  // 与库比对，前面几份记 superseded/same-batch，不再先到先得把旧版留下来。
const lastAt=new Map<string,number>()
incoming.forEach((s,i)=>{
const key=normName(String(s.name??'').trim())
if(key)lastAt.set(key,i)
})
for(let i=0;i<incoming.length;i++){
const s=incoming[i]
const body=String(s.body??'')
if(!body)continue
const name=String(s.name??'').trim()
const key=normName(name)
const fp=fingerprint(body)
if(key&&lastAt.get(key)!==i){
const later=incoming[lastAt.get(key) as number]
const same=fingerprint(String(later.body??''))===fp
plans.push({action:'skip',name,body,reason:same?'same-batch':'superseded',detail:same?'同批同内容':'同批后有更新的一份，取最后一份'})
continue
}
const hit=key?byName.get(key):undefined
if(!hit){
plans.push({action:'add',name,body,reason:'new'})
continue
}
let oldBody=''
if(fpOf){
try{oldBody=String(await fpOf(hit.file))}catch(e){oldBody=''}
}
  // 读不到旧文件（文件被删/损坏）时当作「要更新」，覆盖到同名条目上，
  // 这样不会因为一次读失败又新增一条重复。
if(oldBody&&fingerprint(oldBody)===fp){plans.push({action:'skip',name,body,file:hit.file,reason:'same',detail:'同名同内容'});continue}
if(oldBody){
const fresh=compareFreshness(body,oldBody)
  // 导入份明确更旧（版本/日期可比）：不覆盖库里已修复的版本。
if(fresh.kind==='older'){plans.push({action:'skip',name,body,file:hit.file,reason:'older',detail:fresh.detail});continue}
plans.push({action:'replace',name,body,file:hit.file,reason:'newer',detail:fresh.detail})
continue
}
plans.push({action:'replace',name,body,file:hit.file,reason:'newer',detail:'旧文件读不到，按更新处理'})
}
return plans
}
export function tally(plans:DedupePlan[]):DedupeStats{
const st:DedupeStats={added:0,updated:0,skipped:0}
for(const p of plans){
if(p.action==='add')st.added++
else if(p.action==='replace')st.updated++
else st.skipped++
}
return st
}
// 已有源列表按「名称归一 + 内容指纹」去重：保留第一条，指纹相同的后续条目删掉。
// 同名但内容不同的保留（可能是同名不同站的两个源，宁可多留也不误删）。
// 返回要保留的条目与要移除的条目，调用方负责落 Storage（删文件属破坏性操作，不做）。
export async function dedupeExisting(
existing:ExistingSource[],
fpOf?:(file:string)=>Promise<string>|string
):Promise<{keep:ExistingSource[],drop:ExistingSource[]}>{
return (async()=>{
const keep:ExistingSource[]=[]
const drop:ExistingSource[]=[]
const byNameFp=new Map<string,string>()  // name|fp → 首次出现的文件
const byFp=new Map<string,string>()      // fp → 首次出现的文件（不同名的同内容源）
const seenFile=new Set<string>()
for(const e of existing){
if(seenFile.has(e.file)){drop.push(e);continue}
seenFile.add(e.file)
let fp=''
if(fpOf){
try{fp=fingerprint(await fpOf(e.file))}catch(err){fp=''}
}
const key=normName(e.name)
if(fp){
const hit=byFp.get(fp)
if(hit){drop.push(e);continue}
byFp.set(fp,e.file)
}
if(key&&fp){
const prev=byNameFp.get(key)
if(prev&&prev===fp){drop.push(e);continue}
if(!prev)byNameFp.set(key,fp)
}
keep.push(e)
}
return {keep,drop}
})()
}
// —— 孤儿文件判定 ——
// saveSources 落盘的文件名是 import_<毫秒>_<序号>.<ext>。同名源重新导入
// （replace）时旧文件曾被留在存档目录里，启动孤儿登记又把它按文件名当新源
// 加回清单，源库就被旧版本撑大（真实数量与显示数量不一致）。区分口径：
//   · 未登记的 import_* 文件 = 已被新版本取代/已删源的旧文件，不登记、清理；
//   · 用户手动放进存档目录的文件（有意义的文件名）才补登记，
//     但与清单内源同名（normName）或内容指纹相同的是旧副本，同样不登记。
// 清单为空（_index 丢失、靠目录恢复）时不按此规则清理，全部登记救回源库。
export function importFileStamp(file:string):number|null{
const m=/^import_(\d+)_(\d+)\.(?:py|js|json)$/i.exec(baseNameOf(file))
return m?Number(m[1])*100000+Number(m[2]):null
}
export function isGeneratedImportFile(file:string):boolean{
return importFileStamp(file)!==null
}
// 已被孤儿登记误加回清单的条目：文件名是 import_* 且显示名就是文件名本身
// （登记时按文件名起名），与正常导入的源（显示名是源名）可区分。
export function isAdoptedOrphanEntry(e:ExistingSource):boolean{
if(!isGeneratedImportFile(e.file))return false
const stem=baseNameOf(e.file).replace(/\.(py|js|json)$/i,'')
return normName(e.name)===normName(stem)
}
// 清单已被孤儿登记撑大时的收敛：误登记的孤儿条目移出；同名组保留最新一份
// （import 时间戳最大者，无时间戳的排最后、保持原顺序），其余移出。
// 清单里全是误登记形态（清单丢失后靠目录恢复的）时不清理，避免把源库清零。
export function pruneInflatedIndex(existing:ExistingSource[]):{keep:ExistingSource[],drop:ExistingSource[]}{
const drop:ExistingSource[]=[]
let rest=existing.slice()
const adopted=rest.filter(isAdoptedOrphanEntry)
if(adopted.length&&adopted.length<rest.length){
const ids=new Set(adopted.map(e=>e.file))
drop.push(...adopted)
rest=rest.filter(e=>!ids.has(e.file))
}
const groups=new Map<string,ExistingSource[]>()
for(const e of rest){
const k=normName(e.name)
if(!k)continue
const g=groups.get(k)
if(g)g.push(e);else groups.set(k,[e])
}
const dropFiles=new Set<string>()
for(const g of groups.values()){
if(g.length<2)continue
let best=g[0]
for(const e of g){
const s=importFileStamp(e.file)??-1
const bs=importFileStamp(best.file)??-1
if(s>bs)best=e
}
for(const e of g)if(e!==best)dropFiles.add(e.file)
}
if(dropFiles.size){
drop.push(...rest.filter(e=>dropFiles.has(e.file)))
rest=rest.filter(e=>!dropFiles.has(e.file))
}
return {keep:rest,drop}
}
// 目录里未登记文件 → 补登记 / 清理孤儿 的计划（纯函数，调用方负责删文件）。
// knownFingerprints / orphanFingerprints 可选：给了才做内容指纹比对。
export function planOrphanAdoption(
known:ExistingSource[],
dirFiles:string[],
opts?:{gone?:Set<string>,skip?:Set<string>,knownFingerprints?:Set<string>,orphanFingerprints?:Map<string,string>}
):{adopt:ExistingSource[],prune:string[]}{
const adopt:ExistingSource[]=[]
const prune:string[]=[]
const have=new Set(known.map(s=>s.file))
const gone=opts?.gone??new Set<string>()
const skip=opts?.skip??new Set<string>()
const knownNames=new Set(known.map(s=>normName(s.name)).filter(Boolean))
for(const n of dirFiles){
if(!/\.(py|js|json)$/i.test(n))continue
if(have.has(n)||gone.has(n)||skip.has(n))continue
const stem=n.replace(/\.(py|js|json)$/i,'')
  // 清单非空时，未登记的 import_* 必是被取代/已删的旧文件；清单为空是恢复场景，登记救回。
if(known.length&&isGeneratedImportFile(n)){prune.push(n);continue}
if(knownNames.has(normName(stem))){prune.push(n);continue}
const fp=opts?.orphanFingerprints?.get(n)
if(fp&&opts?.knownFingerprints?.has(fp)){prune.push(n);continue}
adopt.push({file:n,name:stem})
}
return {adopt,prune}
}

// ---- 原 extract.ts 纯层（合并，注释保留）----
// 认的形态（与 runtime.py / cms.ts 的落盘口径对齐）：
//   cms    —— {sources:[{type:'cms',url}]} 或扁平 {url/api/searchurl/detailurl}
//   v2     —— website_v2 规则（siteURL / searchUrl / detailUrl 等模板）
//   legacy —— {zhanyuan:{websearchurl,…}} 老站源
//   spider —— .py / .js 源代码里写死的站点地址（变量赋值优先、api.php 特征加权）
// 提取不到返回 null，界面就不显示域名，不猜。
// ============ 源站链接提取纯层 ============
// 用户导入的源文件/链接落进源库后，自动从源正文里解析出它指向的源站链接，
// 在源库列表里标出域名：同名源靠域名区分、失效源靠域名排查、过滤也能按域名搜。
// 只做纯文本/纯 JSON 解析，不发网络请求，离线可测（tests/check_extract.mjs）。
export type SourceSite = {site: string; host: string; kind: 'cms' | 'v2' | 'legacy' | 'spider'}
// 明显不是源站的域名：示例、文档、静态资源、代码托管、测试流。
const NOISE_HOST = /(^|\.)(example\.(com|org|net|test)|w3\.org|github\.com|githubusercontent\.com|gstatic\.com|googleapis\.com|cloudflare\.com|jsdelivr\.net|unpkg\.com|mux\.dev|scripting\.fun)$/i
const NOISE_EXT = /\.(css|js|mjs|png|jpg|jpeg|gif|svg|webp|ico|woff2?|ttf|mp4|m3u8|ts)(?:$|[?#])/i
/** 把候选地址清洗成可展示的源站链接；不像 http 地址返回 ''。 */
export function cleanSiteUrl(raw: any): string {
let s = String(raw == null ? '' : raw).trim()
if (!s) return ''
  // 模板占位（{keyword}、{{wd}}、%s、## 等）之后的部分不是地址本身，截掉。
s = s.split(/[{<]/)[0].split('##')[0].trim()
s = s.replace(/[\s'"`,;)\]}>]+$/, '')
if (!/^https?:\/\//i.test(s)) return ''
  // 地址里带账号密码的只留主机部分展示，凭据不进界面也不进缓存。
s = s.replace(/^(https?:\/\/)[^/@\s]+@/i, '$1')
const m = s.match(/^(https?):\/\/([^/?#\s]+)([^?#\s]*)/i)
if (!m) return ''
const host = m[2].toLowerCase()
if (!host.includes('.') && host !== 'localhost') return ''
if (NOISE_HOST.test(host)) return ''
const path = m[3] || ''
if (NOISE_EXT.test(path)) return ''
  // 源站链接只留 origin：CMS 的 api.php/provide/vod 是接口地址，点开是一坨 JSON，
  // 不是源站主页（真机实测）。接口域名与站点同域时 origin 就是主页。
return m[1].toLowerCase() + '://' + host
}
export function siteHost(site: string): string {
const m = String(site || '').match(/^https?:\/\/([^/?#]+)/i)
return m ? m[1].toLowerCase() : ''
}
function firstUrl(obj: any, keys: string[]): string {
if (!obj || typeof obj !== 'object') return ''
for (const k of keys) {
const v = cleanSiteUrl(obj[k])
if (v) return v
}
return ''
}
const CMS_KEYS = ['url', 'api', 'apiUrl', 'searchurl', 'detailurl', 'searchUrl', 'detailUrl']
const V2_KEYS = ['siteURL', 'siteUrl', 'homeUrl', 'baseUrl', 'searchUrl', 'detailUrl', 'url']
const LEGACY_KEYS = ['websearchurl', 'searchUrl', 'detailurl', 'url']
function fromJson(parsed: any): SourceSite | null {
if (!parsed || typeof parsed !== 'object') return null
  // 落盘的 CMS 形态：{sources:[条目]}，取第一条。
if (Array.isArray(parsed.sources) && parsed.sources.length) {
const site = firstUrl(parsed.sources[0], CMS_KEYS)
if (site) return {site, host: siteHost(site), kind: 'cms'}
}
if (parsed.zhanyuan && typeof parsed.zhanyuan === 'object') {
const site = firstUrl(parsed.zhanyuan, LEGACY_KEYS)
if (site) return {site, host: siteHost(site), kind: 'legacy'}
}
const kind = String(parsed.type ?? '')
if (parsed.schema === 'any.website-source/v2' || kind === 'website_v2' || kind === 'generic_web') {
const site = firstUrl(parsed, V2_KEYS)
if (site) return {site, host: siteHost(site), kind: 'v2'}
}
if (kind === 'cms' || parsed.api || parsed.searchurl || parsed.detailurl) {
const site = firstUrl(parsed, CMS_KEYS)
if (site) return {site, host: siteHost(site), kind: 'cms'}
}
  // 陌生 JSON 结构：浅层找一遍常见字段，再往 data/list/items 里深挖一层。
const site = firstUrl(parsed, [...V2_KEYS, ...CMS_KEYS, 'websearchurl'])
if (site) return {site, host: siteHost(site), kind: 'v2'}
for (const k of ['data', 'list', 'items', 'sites', 'result']) {
const v = parsed[k]
const first = Array.isArray(v) ? v[0] : v
if (first && typeof first === 'object') {
const hit = fromJson(first)
if (hit) return hit
}
}
return null
}
/** .py / .js 源代码：给每个出现的地址打分，取最像源站的那个。 */
function fromCode(body: string): SourceSite | null {
const scores = new Map<string, number>()
const add = (raw: string, weight: number) => {
const site = cleanSiteUrl(raw)
if (!site) return
scores.set(site, (scores.get(site) || 0) + weight)
}
  // 变量赋值最可信：self.api = '…' / host = "…" / base_url: '…'
const assignRe = /(?:api|host|base_?url|site_?url|domain|url|地址|站点)\s*[:=]\s*['"`](https?:\/\/[^'"`\s]{4,300})['"`]/gi
let m: RegExpExecArray | null
while ((m = assignRe.exec(body))) add(m[1], 10)
  // 无协议域名赋值：host = 'www.xxx.com'（运行时再拼 https://）
const bareHostRe = /(?:api|host|base_?url|site_?url|domain)\s*[:=]\s*['"`]([a-z0-9-]+(?:\.[a-z0-9-]+)+\.[a-z]{2,})(?:\/[^'"`\s]*)?['"`]/gi
while ((m = bareHostRe.exec(body))) add('https://' + m[1], 9)
  // 其余裸地址：api.php/provide/vod 特征最强，普通地址按出现次数计。
const bareRe = /https?:\/\/[^\s'"`<>()\[\]{}]+/gi
while ((m = bareRe.exec(body))) {
const raw = m[0]
add(raw, /api\.php|provide\/vod/i.test(raw) ? 8 : 1)
}
let best = ''
let bestScore = 0
scores.forEach((score, site) => {
if (score > bestScore) { bestScore = score; best = site }
})
if (!best) return null
return {site: best, host: siteHost(best), kind: 'spider'}
}
/** 从一份源正文提取源站链接；file 只用来判断 .json 还是代码。 */
export function extractSourceSite(body: string, file = ''): SourceSite | null {
const text = String(body == null ? '' : body).trim()
if (!text) return null
if (/\.json$/i.test(file) || text.startsWith('{') || text.startsWith('[')) {
try {
const hit = fromJson(JSON.parse(text.replace(/^\uFEFF/, '')))
if (hit) return hit
} catch (e) { /* JSON 坏了就按代码文本扫，不放弃 */ }
}
return fromCode(text)
}

// ============ 直播源解析纯层（原 live.ts 合并减少文件数） ============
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
export type LiveChannel = { id?: string, name: string, group: string, logo: string, lines: LiveLine[] }
const DEFAULT_GROUP = '未分组'
function cleanName(s) {
return String(s == null ? '' : s).replace(/\s+/g, ' ').trim()
}
/**
 * 频道在单份播放列表内的唯一键：分组 + 名称（同列表内合并同名频道用）。
 * 它不含播放列表身份，不能再单独当收藏键：两份列表都有「央视|频道一」
 * 时收藏会跨列表串扰——一处点星另一处也亮、取消一处另一处也掉、
 * 收藏页两份都出现，某份列表更新时 remap 还可能迁走另一份的收藏。
 * 收藏一律用 liveFavKey（带 playlist 身份）；旧的「分组|名称」键
 * 只作迁移输入（migrateLiveFavs），不再新写。
 */
export function liveChannelKey(ch) {
return String(ch?.group || DEFAULT_GROUP) + '|' + String(ch?.name || '')
}
// 收藏键分段编码：分组/频道名可能含 | 与 :，不编码会让
// 「分组 a|b + 频道 c」与「分组 a + 频道 b|c」撞成同一个键。
function liveFavEnc(s) {
const text = String(s == null ? '' : s)
try { return encodeURIComponent(text) } catch (e) {
// 含孤立代理字符时 encodeURIComponent 会抛，退回只编码分隔符本身。
return text.replace(/[%|:]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())
}
}
function liveFavDec(s) {
try { return decodeURIComponent(String(s || '')) } catch (e) { return String(s || '') }
}
// 第二路哈希（FNV-1a）与 fingerprint（djb2+长度）拼用：身份只存哈希，
// 两路都撞的概率可忽略；不把订阅地址原文塞进每个收藏键——地址可能
// 带令牌参数，重复进收藏列表只会扩大暴露面且撑长键。
function liveHash2(s) {
let h = 2166136261
for (let i = 0; i < s.length; i++) {
h ^= s.charCodeAt(i)
h = Math.imul(h, 16777619) >>> 0
}
return h.toString(36)
}
function liveIdentityHash(tag, value) {
return tag + fingerprint(value) + '.' + liveHash2(value)
}
/**
 * 播放列表的可移植身份（收藏键与备份共用）：
 * 有订阅地址按地址算（改名不影响收藏），无地址（文件导入）按名称算，
 * 都没有才退回本机 id。不能首选 id：备份 bkLive 不保存 id、还原会
 * 重新生成，按 id 写的收藏键跨备份必然对不上；而地址/名称正是导入
 * 与合并判定「同一份列表」的口径（同地址或同名即更新原列表），
 * 身份与之对齐。同地址不同名、同名无地址的两份列表本就会被导入/
 * 合并当成一份，收藏共享与该口径一致，不另造区分。
 * 截断上限与 bkLive 一致（地址 2000、名称 200），保证导出→还原
 * 前后算出的身份相同。
 */
// 身份哈希按对象引用缓存：收藏过滤/行 key 每渲染对上万频道逐个调用，
// 地址最长 2000 字两路哈希是纯重复劳动。签名校验防对象原地改名/改址后
// 读到旧身份；更新频道表生成新对象时 WeakMap 自然失效。
const liveIdentityCache = new WeakMap()
export function livePlaylistIdentity(playlist) {
const p = playlist && typeof playlist === 'object' ? playlist : {}
const source = String(p.source || '').trim().slice(0, 2000)
const name = String(p.name || '').trim().slice(0, 200)
const id = String(p.id || '').trim().slice(0, 200)
const sig = source + '\n' + name + '\n' + id
const hit = liveIdentityCache.get(p)
if (hit && hit.sig === sig) return hit.identity
let identity = ''
if (source) identity = liveIdentityHash('s', source)
else if (name) identity = liveIdentityHash('n', name)
else if (id) identity = liveIdentityHash('i', id)
liveIdentityCache.set(p, { sig, identity })
return identity
}
/**
 * 带 playlist 身份的直播收藏键：lf2:<身份>:<分组>:<频道名>（后两段编码）。
 * 分组/频道名截断与 bkLive 一致（100/200），备份往返后仍能对上频道。
 * 拿不到播放列表身份时退回旧键——调用方应传齐播放列表，退回只为
 * 不丢收藏，串扰风险仍在，迁移时也无法归属。
 */
export function liveFavKey(playlist, channel) {
const identity = livePlaylistIdentity(playlist)
if (!identity) return liveChannelKey(channel)
const group = String(channel?.group || DEFAULT_GROUP).slice(0, 100)
const name = String(channel?.name || '').slice(0, 200)
return 'lf2:' + identity + ':' + liveFavEnc(group) + ':' + liveFavEnc(name)
}
/**
 * 解析收藏键：新键 {version:2, playlist:身份, group, name}；
 * 旧键「分组|频道名」{version:1, playlist:'', group, name}
 * （旧格式分组本身含 | 时无法无歧义拆分，按第一个 | 切，迁移时
 * 以整键与频道表精确匹配为准，不靠拆分结果）；认不出返回 null。
 */
export function parseLiveFavKey(key) {
const k = String(key == null ? '' : key)
if (k.startsWith('lf2:')) {
const parts = k.split(':')
if (parts.length !== 4 || !parts[1]) return null
return { version: 2, playlist: parts[1], group: liveFavDec(parts[2]), name: liveFavDec(parts[3]) }
}
const at = k.indexOf('|')
if (at < 0) return null
return { version: 1, playlist: '', group: k.slice(0, at), name: k.slice(at + 1) }
}
/**
 * 某频道在某播放列表里是否已收藏。旧键命中也算收藏（迁移前的存量
 * 状态不能突然变未收藏），但旧键会同时命中所有同名频道——调用方
 * 应在加载/还原后先跑 migrateLiveFavs 把旧键归属到具体列表，
 * 之后旧键只剩孤儿，串扰窗口随之关闭。
 */
export function isLiveFav(favs, playlist, channel) {
const list = Array.isArray(favs) ? favs : []
return list.includes(liveFavKey(playlist, channel)) || list.includes(liveChannelKey(channel))
}
/**
 * 旧收藏键迁移到带身份的新键（纯函数，加载/还原/导出备份时跑）：
 * - 已是新键：原样保留（所属列表不在当前集合也保留，孤儿新键
 *   不会串扰到别的列表，列表回来还能对上）；
 * - 旧键只在一份列表命中：迁到该列表；
 * - 旧键在多份列表命中（同名频道）：展开成每份列表各一个新键。
 *   旧语义下这些频道本来就全部显示已收藏，展开保住可见状态，
 *   之后可逐份取消；只归一份会让其余列表的星标无故消失；
 * - 旧键无处命中：孤儿，原样保留（频道随更新回来时再迁移，
 *   与 remapLiveFavs 保留原键同一口径），计入 orphans 供提示；
 * - 认不出的键原样保留不丢，计入 invalid。
 * 返回 {favs, migrated, expanded, ambiguous, orphans, invalid}：
 * migrated 是被迁移的旧键数，expanded 是生成的新键数。
 */
export function migrateLiveFavs(favs, playlists) {
const lists = (Array.isArray(playlists) ? playlists : [])
.filter(p => p && Array.isArray(p.channels) && livePlaylistIdentity(p))
// 旧频道键 -> 含该频道的播放列表（按身份去重，同身份多份只算一份）。
const byChannel = new Map()
for (const p of lists) {
const identity = livePlaylistIdentity(p)
const seenInList = new Set()
for (const ch of p.channels) {
const ck = liveChannelKey(ch)
if (seenInList.has(ck)) continue
seenInList.add(ck)
if (!byChannel.has(ck)) byChannel.set(ck, [])
const hits = byChannel.get(ck)
if (!hits.some(x => livePlaylistIdentity(x) === identity)) hits.push(p)
}
}
const out = []
const outSet = new Set()
const push = k => { if (k && !outSet.has(k)) { outSet.add(k); out.push(k) } }
const seenInput = new Set()
let migrated = 0
let expanded = 0
let ambiguous = 0
let orphans = 0
let invalid = 0
for (const raw of Array.isArray(favs) ? favs : []) {
const key = String(raw == null ? '' : raw).trim()
if (!key || seenInput.has(key)) continue
seenInput.add(key)
const parsed = parseLiveFavKey(key)
if (!parsed) { invalid++; push(key); continue }
if (parsed.version === 2) { push(key); continue }
const hits = byChannel.get(key) || []
if (!hits.length) { orphans++; push(key); continue }
if (hits.length > 1) ambiguous++
for (const p of hits) {
const ch = p.channels.find(c => liveChannelKey(c) === key)
const before = out.length
push(liveFavKey(p, ch))
if (out.length > before) expanded++
}
migrated++
}
return { favs: out, migrated, expanded, ambiguous, orphans, invalid }
}
/**
 * 收藏合并（还原合并/导入时用）：先把两边旧键按合并后的播放列表
 * 集合迁移再并集，避免同一收藏以旧键+新键两份并存、取消时清不干净。
 * added 是相对当前收藏（迁移后）真正新增的键数。
 */
export function mergeLiveFavs(cur, inc, playlists) {
const curMigrated = migrateLiveFavs(cur, playlists)
const merged = migrateLiveFavs([...(Array.isArray(cur) ? cur : []), ...(Array.isArray(inc) ? inc : [])], playlists)
const curSet = new Set(curMigrated.favs)
return {
list: merged.favs,
added: merged.favs.filter(k => !curSet.has(k)).length,
migrated: merged.migrated, ambiguous: merged.ambiguous, orphans: merged.orphans,
}
}
/**
 * 点星切换（纯函数）：先按全部播放列表迁移旧键（保住其它列表的
 * 可见收藏），再只切换目标列表的新键，绝不因取消一份列表的收藏
 * 连带取消另一份同名频道。playlists 应含目标列表在内的全部列表；
 * 迁移后仍残留的同名旧键（孤儿）视为已收藏，取消时一并清掉，
 * 但先给其它含该频道的列表补上新键保住它们的收藏。
 */
export function toggleLiveFav(favs, playlists, playlist, channel) {
// 快路径：收藏全是新键时无需全表迁移扫描（上万频道点星此前遍历全部列表建表）。
// 有任一旧键才走完整迁移，语义不变。
const rawFavs = Array.isArray(favs) ? favs : []
const hasLegacyKey = rawFavs.some(k => { const v = parseLiveFavKey(String(k == null ? '' : k).trim()); return v && v.version === 1 })
const migrated = hasLegacyKey ? migrateLiveFavs(favs, playlists).favs
: [...new Set(rawFavs.map(k => String(k == null ? '' : k).trim()).filter(Boolean))]
const scoped = liveFavKey(playlist, channel)
const legacy = liveChannelKey(channel)
const hasScoped = migrated.includes(scoped)
const hasLegacy = migrated.includes(legacy)
if (!hasScoped && !hasLegacy) return [...migrated, scoped]
const out = migrated.filter(k => k !== scoped && k !== legacy)
if (hasLegacy) {
const targetIdentity = livePlaylistIdentity(playlist)
for (const p of Array.isArray(playlists) ? playlists : []) {
if (!p || !Array.isArray(p.channels)) continue
if (livePlaylistIdentity(p) === targetIdentity) continue
const ch = p.channels.find(c => liveChannelKey(c) === legacy)
if (ch) {
const key = liveFavKey(p, ch)
if (!out.includes(key)) out.push(key)
}
}
}
return out
}
/** 地址是不是 IPv6 字面量（http://[::1]/…）：当前网络不支持 IPv6 时播不了，界面要提示。 */
export function isIpv6Url(u) {
return /^https?:\/\/\[[0-9a-fA-F:]+\]/i.test(String(u == null ? '' : u).trim())
}
/** 频道全部线路都是 IPv6 时才提示（还有 IPv4 线路就不用吓用户）。 */
export function liveChannelIpv6Only(ch) {
const lines = (ch && ch.lines) || []
return lines.length > 0 && lines.every(l => isIpv6Url(l.url))
}
/**
 * 每日自动更新判定：订阅播放列表（source 是 http 链接）今天还没成功更新过、
 * 且距上次尝试超过 1 小时（失败不每开一次刷一次）才自动抓。
 * 只抓用户自己导入的订阅链接，脚本不内置任何源地址。
 */
export function liveAutoUpdateDue(playlist, lastTryAt, now) {
const src = String((playlist && playlist.source) || '')
if (!/^https?:\/\//i.test(src)) return false
const t = Number(now) || Date.now()
const upd = Number(playlist.updatedAt) || 0
const day = (ms) => { const d = new Date(ms); return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate() }
if (upd && day(upd) === day(t)) return false
if (lastTryAt && t - Number(lastTryAt) < 3600000) return false
return true
}
/**
 * 更新后收藏保全：源改分组/改名会让收藏变孤儿。先保留仍存在的键；
 * 消失的键按旧频道 tvg-id 在新表里找同 id 频道，找到就把收藏键
 * 迁到新分组/新名；实在找不到也保留（源下次更新回来还能对上）。
 * tvg-id 在新旧表任一侧重复时不迁移——同 id 多频道无法判定是哪一
 * 个，乱迁会把收藏串到别的频道，宁可保留原键。
 *
 * 传 oldPlaylist（更新前的列表）即按列表隔离：只动属于该列表的新键，
 * 其它列表的同名频道收藏与未迁移的旧键一律原样保留（旧键归属不明，
 * 应先 migrateLiveFavs，不能在某份列表更新时顺手迁走）。
 * newPlaylist 是更新后的列表（订阅地址可能已换、身份随之变化），
 * 本列表收藏键的身份段一并改写；不传则视为身份不变。
 * 不传 oldPlaylist 时保持旧行为（全量旧键迁移），兼容既有调用方，
 * 但新键在该模式下无法归属、原样保留——新调用方应传播放列表。
 */
export function remapLiveFavs(oldChannels, newChannels, favs, oldPlaylist, newPlaylist) {
const news = newChannels || []
const newByKey = {}
const byId = {}
const idCount = {}
for (const ch of news) {
newByKey[liveChannelKey(ch)] = ch
if (ch.id) { idCount[ch.id] = (idCount[ch.id] || 0) + 1; byId[ch.id] = ch }
}
const oldByKey = {}
const oldKeyCount = {}
for (const ch of oldChannels || []) {
const ck = liveChannelKey(ch)
oldKeyCount[ck] = (oldKeyCount[ck] || 0) + 1
oldByKey[ck] = ch
}
// 旧频道键在新表里的去向：仍在 -> 该频道；消失但 tvg-id 唯一命中
// -> 改名后的频道；否则 null（保留原收藏）。
const resolveChannel = channelKey => {
if (newByKey[channelKey]) return newByKey[channelKey]
const old = oldKeyCount[channelKey] === 1 ? oldByKey[channelKey] : null
if (old && old.id && idCount[old.id] === 1) return byId[old.id]
return null
}
const scoped = !!oldPlaylist
const fromIdentity = scoped ? livePlaylistIdentity(oldPlaylist) : ''
const toPlaylist = newPlaylist || oldPlaylist
const out = []
const outSet = new Set()
const push = k => { if (k && !outSet.has(k)) { outSet.add(k); out.push(k) } }
for (const raw of favs || []) {
const key = String(raw)
const parsed = parseLiveFavKey(key)
if (scoped) {
if (!parsed || parsed.version !== 2 || parsed.playlist !== fromIdentity) {
push(key)
continue
}
const hit = resolveChannel(parsed.group + '|' + parsed.name)
// 频道消失也把身份段改到新列表：孤儿收藏仍归属本列表，
// 频道随下次更新回来时能对上，也不会串到旧身份的其它列表。
// 新列表拿不到身份时保留原键，绝不降级成会串扰的旧键。
if (!livePlaylistIdentity(toPlaylist)) { push(key); continue }
push(hit ? liveFavKey(toPlaylist, hit)
: liveFavKey(toPlaylist, { group: parsed.group, name: parsed.name }))
continue
}
if (parsed && parsed.version === 2) { push(key); continue }
const hit = newByKey[key] ? null : resolveChannel(key)
push(hit ? liveChannelKey(hit) : key)
}
return out
}
/** 地址看起来能不能交给播放器：只收 http(s) 直链。 */
export function isLiveUrl(u) {
return /^https?:\/\/\S+$/i.test(String(u == null ? '' : u).trim())
}
/**
 * 正文是不是点播源代码（.py spider / .js 源），返回 'py' / 'js' / ''。
 * 这类插件正文里常带 #EXTINF / #genre# 模板字符串和「名称,https://…」
 * 数据行，只按子串嗅探会把点播源误判成直播表：直播解析出 0 频道刷屏
 * 「直播源解析为空」，且该源被分流掉、进不了源库。代码形态一律不进直播解析。
 */
export function sourceCodeExt(text) {
const t = String(text == null ? '' : text)
if (!t.trim()) return ''
if (/from\s+base\.spider\s+import|class\s+\w*Spider\w*\s*[:(]/.test(t)) return 'py'
if (/^\s*(?:import|from)\s+[\w.]+/m.test(t) && /^\s*def\s+\w+\s*\(/m.test(t)) return 'py'
if (/^\s*def\s+(?:homeContent|categoryContent|detailContent|searchContent|playerContent)\s*\(/m.test(t)) return 'py'
  // 加密/混淆 py 插件：正文只有加载器一行，Spider 类解码后才出现，
  // 没有 class/def 可认；exec/eval 与解码/反序列化组合出现才算，
  // 单独提到 exec 的说明文不误判。
if (/\b(?:exec|eval)\s*\(/.test(t) && /(?:b64decode|a2b_base64|marshal\.loads|zlib\.decompress|gzip\.decompress|codecs\.decode|__import__\s*\()/.test(t)) return 'py'
if (/^#!.*\bpython/m.test(t) && /^\s*(?:import|from|def|class)\s/m.test(t)) return 'py'
if (/module\.exports|export\s+default|__JS_SPIDER__/.test(t)) return 'js'
  // drpy 规则也常写裸 rule = {...} / const rule = {...}，不只 var/let。
if (/(?:^|\n)\s*(?:var|let|const)?\s*rule\s*=\s*\{/.test(t)) return 'js'
  // 混淆 JS：eval(atob(...)) 加载器、_0x 混淆标识符成串出现。
if (/\b(?:eval|Function)\s*\(\s*(?:atob|unescape|decodeURIComponent)\s*\(/.test(t)) return 'js'
if ((t.match(/_0x[0-9a-fA-F]{4,}/g) || []).length >= 3) return 'js'
if (/function\s+\w+\s*\([^)]*\)\s*\{/.test(t)) return 'js'
return ''
}
/** 文本是不是直播播放列表（M3U 或 TXT 频道表），与订阅 JSON / 目录页区分。 */
export function isLivePlaylistText(text) {
const t = String(text == null ? '' : text)
if (!t.trim()) return false
  // JSON 一律不是直播文本：视频备份/订阅 JSON 的源正文里常带 #EXTINF 等字符串，
  // 按文本嗅探会把备份源文件误判成直播表、导入 0 个源。JSON 频道表走 parseLiveJson。
const head = t.trimStart()
if (head.startsWith('{') || head.startsWith('[') || head.startsWith('<')) return false
  // 点播源代码不是直播表（见 sourceCodeExt 注释）：正文里的直播模板字符串
  // 不能把 .py/.js 源拖进直播解析。
if (sourceCodeExt(t)) return false
if (/^#EXTM3U\b/im.test(t.slice(0, 512))) return true
  // 只认直播形态的整行：行首 #EXTINF:、整行「分组,#genre#」、整行
  // 「频道名,http 地址」。代码/数据表里的同形子串（带引号、括号、分号等）
  // 不算，避免误判后解析为空刷屏。
let hits = 0
for (const line of t.split(/\r?\n/)) {
const s = line.trim()
if (/^#EXTINF\s*:/i.test(s)) return true
if (/^[^,]{1,60},#genre#$/i.test(s)) return true
if (/^[^,\s'"()[\]{};=<>][^,]{0,60},\s*https?:\/\/\S+$/i.test(s)) hits++
if (hits >= 3) return true
}
return false
}
/**
* 无扩展名/.txt 文本的内容形态深层识别（deepTextShape）：
* 可导入 —— py/js 点播代码、json 订阅、live 直播表，以及它们的编码形态
* b64-py / b64-js / b64-json / b64-live（整份 base64，含换行包裹、
* urlsafe、缺 padding、嵌套一层）、hex-*、urlenc-*（%7B… 串）、
* 代码块围栏里的源、带注释的 JSON、说明/注释行之后内嵌的
* JSON、只有一两条频道行的直播表。body 给解码/提取后的正文，
* 调用方按 ext 落盘或展开，不把编码串原样塞进源库。
* 不可导入但明确分类 —— config 配置串（kv / INI / query / $$$ 等 ext
* 分隔串，缺 spider 本体不能单独成源）、note 说明文、magnet 磁链清单、
* xml、csv 数据表、code-frag 代码片段、binary 二进制改名、
* b64-bin/hex-bin 等解码后是二进制（疑似加密/压缩）、b64-config 等
* 解码后仍不是源、urls 链接清单、html、empty、text 残余。
* 转发的 .py 脚本常被 iOS 存成「文本 N.txt」，只按扩展名分流会把它们
* 拖进直播解析、解析为空整批跳过；分流必须看内容形态。真机对账曾出现
* 一批 text 形态未导入——它们多半就是上面这些编码/配置/说明形态，
* 深层识别后能导入的导入、不能的在 diag 里按形态 + 脱敏样本特征计数，
* 不静默丢弃、也不把原文写进日志。
* 返回 {shape, ext, body, via, detail, sample}：ext/body 只在可导入时有值；
* sample 是脱敏特征（长度/行数/首行类型/字符集），不含任何原文。
*/
const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const B64_VAL = {}
B64_ALPHABET.split('').forEach((c, i) => { B64_VAL[c] = i})
// 手写 UTF-8 解码（宿主没有 TextDecoder 的保证，与 bridge.ts 同口径）；
// bad 记非法序列数、ctrl 记控制字符数，调用方据此判二进制/加密串。
function utf8Text(bytes) {
let out = ''
let bad = 0
let ctrl = 0
let i = 0
while (i < bytes.length) {
const b = bytes[i]
let c = 0
let n = 0
if (b < 0x80) { c = b; n = 1}
else if ((b & 0xe0) === 0xc0) { c = b & 0x1f; n = 2}
else if ((b & 0xf0) === 0xe0) { c = b & 0x0f; n = 3}
else if ((b & 0xf8) === 0xf0) { c = b & 0x07; n = 4}
else { bad++; i++; continue}
if (i + n > bytes.length) { bad++; break}
let ok = true
for (let k = 1; k < n; k++) {
const cb = bytes[i + k]
if ((cb & 0xc0)!== 0x80) { ok = false; break}
c = (c << 6) | (cb & 0x3f)
}
if (!ok || c > 0x10ffff || (c >= 0xd800 && c <= 0xdfff)) { bad++; i++; continue}
if (c < 0x20 && c!== 0x09 && c!== 0x0a && c!== 0x0d) ctrl++
out += String.fromCodePoint(c)
i += n
}
return { text: out, bad, ctrl}
}
function b64EncodeBytes(bytes) {
let out = ''
for (let i = 0; i < bytes.length; i += 3) {
const a = bytes[i]
const b = i + 1 < bytes.length? bytes[i + 1]: 0
const c = i + 2 < bytes.length? bytes[i + 2]: 0
out += B64_ALPHABET[a >> 2]
out += B64_ALPHABET[((a & 3) << 4) | (b >> 4)]
out += i + 1 < bytes.length? B64_ALPHABET[((b & 15) << 2) | (c >> 6)]: '='
out += i + 2 < bytes.length? B64_ALPHABET[c & 63]: '='
}
return out
}
// 整份文本是不是 base64 串：单行无空格，或多行等宽包裹（64/76 列常见）。
// 判据收紧（长度、padding 位置、重编码 canonical 对照），避免把说明文里
// 的英文长词、kv 配置值误判成编码串；解码后是不是源再由上层递归判定。
function tryBase64Bytes(text) {
let s = String(text == null? '': text).trim()
s = s.replace(/^data:[^,]*;base64,/i, '').replace(/^base64[:：]\s*/i, '')
if (s.length >= 2 && ((s[0] === '"' && s[s.length - 1] === '"') || (s[0] === "'" && s[s.length - 1] === "'"))) s = s.slice(1, -1).trim()
const lines = s.split(/\r?\n/).map(x => x.trim()).filter(Boolean)
if (!lines.length) return null
if (lines.some(x =>!/^[A-Za-z0-9+/=_-]+$/.test(x))) return null
if (lines.length > 2) {
const w = lines[0].length
if (!lines.slice(0, -1).every(x => x.length === w)) return null
}
const compact = lines.join('').replace(/-/g, '+').replace(/_/g, '/')
if (compact.length < 32 || compact.length % 4 === 1) return null
const padAt = compact.indexOf('=')
if (padAt >= 0 &&!/^={1,2}$/.test(compact.slice(padAt))) return null
const core = padAt >= 0? compact.slice(0, padAt): compact
if (core.length < 32) return null
// 短串又无 padding/特殊字符时，要求大小写+数字混排才认，纯英文词不算。
if (core.length < 64 && padAt < 0 &&!/[+/]/.test(core) &&
!(/[A-Z]/.test(core) && /[a-z]/.test(core) && /[0-9]/.test(core))) return null
let padded = core
while (padded.length % 4) padded += '='
const bytes = []
for (let i = 0; i < padded.length; i += 4) {
const v0 = B64_VAL[padded[i]]
const v1 = B64_VAL[padded[i + 1]]
const v2 = padded[i + 2] === '='? 0: B64_VAL[padded[i + 2]]
const v3 = padded[i + 3] === '='? 0: B64_VAL[padded[i + 3]]
if (v0 == null || v1 == null || v2 == null || v3 == null) return null
bytes.push((v0 << 2) | (v1 >> 4))
if (padded[i + 2]!== '=') bytes.push(((v1 & 15) << 4) | (v2 >> 2))
if (padded[i + 3]!== '=') bytes.push(((v2 & 3) << 6) | v3)
}
if (bytes.length < 16) return null
// canonical 对照：重编码须与原串一致（容忍缺 padding / urlsafe），
// 尾部位非零的「像 base64 的普通串」在这里被挡掉。
if (b64EncodeBytes(bytes).replace(/=+$/, '')!== core) return null
return bytes
}
// 整份文本是不是 hex 串（加密插件/配置常见）：偶数长、含 a-f 与数字混排。
function tryHexBytes(text) {
const lines = String(text == null? '': text).trim().split(/\r?\n/).map(x => x.trim()).filter(Boolean)
if (!lines.length || lines.some(x =>!/^[0-9a-fA-F]+$/.test(x))) return null
const compact = lines.join('')
if (compact.length < 64 || compact.length % 2) return null
if (!/[a-fA-F]/.test(compact) ||!/[0-9]/.test(compact)) return null
const bytes = []
for (let i = 0; i < compact.length; i += 2) bytes.push(parseInt(compact.slice(i, i + 2), 16))
return bytes
}
// 剥 JSON 里的 // 与 /* */ 注释（字符串内的 // 不动，如地址里的 https://）。
function stripJsonComments(s) {
let out = ''
let inStr = false
let esc = false
for (let i = 0; i < s.length; i++) {
const c = s[i]
const d = i + 1 < s.length? s[i + 1]: ''
if (inStr) {
out += c
if (esc) esc = false
else if (c === '\\') esc = true
else if (c === '"') inStr = false
continue
}
if (c === '"') { inStr = true; out += c; continue}
if (c === '/' && d === '/') { while (i < s.length && s[i]!== '\n') i++; out += '\n'; continue}
if (c === '/' && d === '*') { i += 2; while (i < s.length &&!(s[i] === '*' && s[i + 1] === '/')) i++; i++; out += ' '; continue}
out += c
}
return out
}
function parseJsonObject(s) {
try {
const v = JSON.parse(s)
return v && typeof v === 'object'? v: null
} catch (e) { return null}
}
// 从 start 处的 { / [ 扫到配平的闭括号（跳过字符串），取完整 JSON 片段。
function balancedJson(s, start) {
const stack = []
let inStr = false
let esc = false
for (let i = start; i < s.length; i++) {
const c = s[i]
if (inStr) {
if (esc) esc = false
else if (c === '\\') esc = true
else if (c === '"') inStr = false
continue
}
if (c === '"') inStr = true
else if (c === '{' || c === '[') stack.push(c)
else if (c === '}' || c === ']') {
if (stack[stack.length - 1]!== (c === '}'? '{': '[')) return ''
stack.pop()
if (!stack.length) return s.slice(start, i + 1)
}
}
return ''
}
/**
* 脱敏样本特征：只报长度/行数/最长行/首行类型/字符集/中文占比，
* 不含任何原文片段，diag 里可放心记录、用户贴日志也不泄源内容。
*/
export function textSampleFeature(text) {
const t = String(text == null? '': text)
const lines = t.split(/\r?\n/)
let maxLine = 0
let first = ''
for (const line of lines) {
if (line.length > maxLine) maxLine = line.length
if (!first && line.trim()) first = line.trim()
}
let firstKind = 'empty'
if (first) {
if (/^https?:\/\//i.test(first)) firstKind = 'url'
else if (/^(?:magnet:|ed2k:\/\/|thunder:\/\/)/i.test(first)) firstKind = 'magnet'
else if (/^```/.test(first)) firstKind = 'fence'
else if (/^[{[]/.test(first)) firstKind = 'brace'
else if (/^</.test(first)) firstKind = 'angle'
else if (/^(?:#|\/\/|\/\*)/.test(first)) firstKind = 'hash-or-comment'
else if (/^[A-Za-z0-9_.-]+\s*[:=]/.test(first)) firstKind = 'kv'
else if (/^[0-9a-fA-F]+$/.test(first) && first.length >= 32) firstKind = 'hex-charset'
else if (/^[A-Za-z0-9+/=_-]+$/.test(first) && first.length >= 32) firstKind = 'b64-charset'
else if (/[一-鿿]/.test(first)) firstKind = 'cjk'
else if (/^[0-9][0-9\s.,:;-]*$/.test(first)) firstKind = 'digits'
else if (/^[A-Za-z][A-Za-z\s]*$/.test(first)) firstKind = 'ascii-words'
else firstKind = 'punct-mixed'
}
const cap = t.slice(0, 8000)
let cjk = 0
let ctrl = 0
for (let i = 0; i < cap.length; i++) {
const c = cap.charCodeAt(i)
if (c >= 0x4e00 && c <= 0x9fff) cjk++
else if (c === 0xfffd || (c < 0x20 && c!== 0x09 && c!== 0x0a && c!== 0x0d)) ctrl++
}
const compact = t.replace(/\s+/g, '')
let charset = 'mixed'
if (cap.length && ctrl / cap.length > 0.01) charset = 'binary-ish'
else if (/^[0-9a-fA-F]+$/.test(compact) && compact.length >= 32) charset = 'hex'
else if (/^[A-Za-z0-9+/=_-]+$/.test(compact) && compact.length >= 32) charset = 'b64'
else if (cjk && /^[\x00-\x7f一-鿿\s，。、；：？！·…—「」『』（）《》“”‘’]+$/.test(cap)) charset = 'ascii+cjk'
else if (/^[\x00-\x7f\s]+$/.test(cap)) charset = 'ascii'
return 'len=' + String(t.length) + ' lines=' + String(lines.length) +
' maxLine=' + String(maxLine) + ' first=' + firstKind + ' charset=' + charset +
' cjk=' + String(cap.length? Math.round(cjk / cap.length * 100): 0) + '%'
}
// 残余文本分类（编码/内嵌 JSON/小直播表都试过之后）：配置串、说明文等
// 明确分开，diag 才能回答「未导入的 text 到底是什么」。
function residualKind(t) {
const lines = t.split(/\r?\n/).map(x => x.trim()).filter(Boolean)
const cap = t.slice(0, 20000)
let bad = 0
for (let i = 0; i < cap.length; i++) {
const c = cap.charCodeAt(i)
if (c === 0xfffd || c === 0 || (c < 0x20 && c!== 0x09 && c!== 0x0a && c!== 0x0d)) bad++
}
if (cap.length && bad / cap.length > 0.01) return { shape: 'binary', detail: '含大量替换/控制字符，疑似二进制文件改名'}
if (/<html[\s>]/i.test(t)) return { shape: 'html', detail: '网页 HTML'}
const magnet = lines.filter(x => /^(?:magnet:\?|ed2k:\/\/|thunder:\/\/)/i.test(x)).length
if (magnet && magnet >= Math.ceil(lines.length / 2)) return { shape: 'magnet', detail: '磁链/ed2k 链接清单，不是源'}
// TVBox ext 分隔串（$$$ / @@@ / ||| 拼参数）：只有参数、没有 spider 本体，
// 单独导入成不了源，明确报配置串而不是普通文本。
if (lines.length <= 3 && /\$\$\$|@@@|\|\|\|/.test(t)) return { shape: 'config', detail: 'ext 分隔串（缺 spider 本体）'}
if (lines.length === 1 && /^[\w.-]+=[^&\s]*(&[\w.-]+=[^&\s]*)+$/.test(lines[0])) return { shape: 'config', detail: 'query 配置串'}
// 代码片段：有代码特征但没有 Spider/rule 结构，落盘也执行不了。
const codeHits = [/^\s*def\s+\w+\s*\(/m, /\bself\.\w+/, /^\s*return\s/m, /=>/, /^\s*(?:import|from)\s+[\w.]+/m, /\bfunction\s*\(/]
.filter(re => re.test(t)).length
if (codeHits >= 2) return { shape: 'code-frag', detail: '代码片段（无 Spider/rule 结构）'}
const kv = lines.filter(x => /^[A-Za-z0-9_.-]+\s*[:=]\s*\S/.test(x) || /^\[[^\]]+\]$/.test(x)).length
if (lines.length >= 2 && kv >= Math.ceil(lines.length * 0.6)) return { shape: 'config', detail: 'kv/INI 配置'}
if ((t.match(/"[\w-]+"?\s*:/g) || []).length >= 3 && /[{}]/.test(t)) return { shape: 'config', detail: 'JSON-like 配置（语法不合或截断）'}
const csv = lines.filter(x => (x.match(/,/g) || []).length >= 2).length
if (lines.length >= 3 && csv >= Math.ceil(lines.length * 0.7) &&!/https?:\/\//i.test(t)) return { shape: 'csv', detail: '逗号分隔数据表'}
const cjk = (cap.match(/[一-鿿]/g) || []).length
const md = lines.filter(x => /^(?:#{1,6}\s|[-*+]\s|\d+[.、]\s|>\s)/.test(x)).length
if (/说明|使用方法|更新日志|注意事项|教程|简介|免责/.test(t.slice(0, 2000)) ||
(cap.length && cjk / cap.length >= 0.15) ||
(lines.length >= 3 && md >= Math.ceil(lines.length / 2))) return { shape: 'note', detail: '说明文'}
const wordy = lines.filter(x => x.split(/\s+/).length >= 4).length
if (lines.length >= 2 && wordy >= Math.ceil(lines.length * 0.6)) return { shape: 'note', detail: '说明文'}
return { shape: 'text', detail: '普通文本'}
}

// 附件消息文本存根：iOS 把消息存成「文本 N.txt」时，文件里只有
// 标题 + 日期 + ⬇️ 附件文件名（如 xxx.py），脚本本体在附件里、
// 根本没进这个文件。样本仅 60 字节量级。必须优先于 base64/配置/说明
// 判定——文件名/标题再像 token 也不是加密串，diag 要明说去原处
// 下载附件本体再导入，而不是让用户以为源坏了。判据收紧：短文本、
// 少行数、下载标记行带源文件扩展名、且有日期行（或总共不超过 4 行）；
// 带真实代码结构的文本不算存根。无下载标记时，要求裸文件名行 + 日期行。
function isMsgStub(t) {
if (t.length > 400) return false
const lines = t.split(/\r?\n/).map(x => x.trim()).filter(Boolean)
if (!lines.length || lines.length > 6) return false
if (sourceCodeExt(t)) return false
const date = lines.some(x => /\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}月\d{1,2}日|\d{1,2}:\d{2}/.test(x))
const dl = lines.some(x => /(?:⬇|📥|📎)/.test(x) && /\.(?:py|js|json|m3u8?|txt|zip)(?:\s|[)）·|]|$)/i.test(x))
if (dl && (date || lines.length <= 4)) return true
const bareFile = lines.some(x => /^\S+\.(?:py|js|json)$/i.test(x))
return bareFile && date && lines.length <= 4
}
function deepShapeInner(t, depth) {
const head = t.trimStart()
const done = (shape, ext, body, via, detail) => ({
shape, ext: ext || '', body: body || '', via: via || '', detail: detail || '',
sample: ext || shape === 'live'? '': textSampleFeature(t)
})
if (!head) return done('empty', '', '', '', '空内容')
  // 消息存根优先于一切深层识别：它不是加密/base64，是附件没下载。
if (isMsgStub(t)) return done('msg-stub', '', '', '', '附件消息存根（只有标题/日期/附件名，没有脚本本体；需下载附件本体再导入）')
if (/^<\?xml/i.test(head) || /^<!DOCTYPE\s+plist/i.test(head) || /^<plist[\s>]/i.test(head)) return done('xml', '', '', '', 'XML/plist，不是源')
if (head.startsWith('<')) return done('html', '', '', '', '网页 HTML')
if (head.startsWith('{') || head.startsWith('[')) {
if (parseJsonObject(head)) return done('json', 'json', t, '', '')
// 带注释的 JSON 订阅（TVBox 配置常见）：剥注释后能解析就导入剥净的正文；
// 仍解析不了保持 json 形态，交给下游宽容解析抢救，不在这里丢弃。
const stripped = stripJsonComments(t)
if (parseJsonObject(stripped.trim())) return done('json', 'json', stripped, 'json-comment', '注释 JSON')
const bal = balancedJson(head, 0)
if (bal && bal.length < head.length && parseJsonObject(bal)) return done('json', 'json', bal, 'embedded-json', 'JSON 后带说明文字')
return done('json', 'json', t, '', 'JSON 语法待抢救')
}
// Markdown 代码块围栏：围栏内是源就提取导入；只是说明文里的代码示例
// 则继续往下走，最终按说明文分类。
const fence = t.match(/```[^\n]*\n([\s\S]*?)```/)
if (fence && depth < 3 && !sourceCodeExt(t.slice(0, fence.index || 0))) {
const inner = deepShapeInner(fence[1].trim(), depth + 1)
if (inner.ext || inner.shape === 'live') return done(inner.shape, inner.ext, inner.body, 'fence' + (inner.via? '+' + inner.via: ''), '代码块提取')
}
const code = sourceCodeExt(t)
if (code) return done(code, code, t, '', '')
if (isLivePlaylistText(t)) return done('live', '', t, '', '')
const lines = t.split(/\r?\n/).map(x => x.trim()).filter(Boolean)
if (lines.length && lines.filter(x => /^https?:\/\/\S+$/.test(x) && !/\$\$\$|@@@/.test(x)).length >= Math.ceil(lines.length / 2)) return done('urls', '', t, '', '链接清单')
if (depth < 3) {
// 编码串：base64 / hex 解码、urlencode 还原后递归判定，
// 解码后是 py/js/json/live 才导入（body 用解码正文）；
// 解码后是二进制（疑似加密/压缩）或配置/说明，明确分类不导入。
const attempts = []
const b64 = tryBase64Bytes(t)
if (b64) attempts.push({ via: 'base64', bytes: b64})
else {
const hex = tryHexBytes(t)
if (hex) attempts.push({ via: 'hex', bytes: hex})
}
const pct = (t.match(/%[0-9a-fA-F]{2}/g) || []).length
if (!attempts.length && pct >= 8 && pct * 3 >= t.trim().length * 0.3) {
try {
const dec = decodeURIComponent(t.trim())
if (dec && dec!== t.trim()) attempts.push({ via: 'urlencoded', text: dec})
} catch (e) { /* % 串不合法就放弃这一路 */}
}
for (const a of attempts) {
let decoded = a.text || ''
if (a.bytes) {
const u = utf8Text(a.bytes)
const gzip = a.bytes.length >= 2 && a.bytes[0] === 0x1f && a.bytes[1] === 0x8b
const zlib = a.bytes.length >= 2 && a.bytes[0] === 0x78 && (a.bytes[0] * 256 + a.bytes[1]) % 31 === 0
if (gzip || zlib || u.ctrl > 0 || u.bad > Math.max(2, a.bytes.length * 0.02)) {
return done(a.via === 'base64'? 'b64-bin': a.via + '-bin', '', '', a.via,
(gzip? 'gzip': zlib? 'zlib': '二进制') + '编码串（疑似加密/压缩，未解开）')
}
decoded = u.text
}
const inner = deepShapeInner(decoded, depth + 1)
const innerShape = inner.shape.replace(/^(?:b64|hex|urlencoded)-/, '')
const via = a.via + (inner.via? '+' + inner.via: '')
const prefix = a.via === 'base64'? 'b64': a.via
if (inner.ext || inner.shape === 'live') {
return done(prefix + '-' + innerShape, inner.ext, inner.body, via, '编码串解码为 ' + innerShape)
}
return done(prefix + '-' + innerShape, '', '', via, '编码串解码后为 ' + innerShape + '，不是源')
}
// 说明/注释行之后内嵌的 JSON：从第一个 { / [ 起提取完整片段，
// 能解析成对象/数组才导入提取段，说明行不进源库。
const at = t.search(/[{[]/)
if (at > 0 && at <= 4000) {
const cand = t.slice(at)
const tries = [cand, stripJsonComments(cand), balancedJson(cand, 0), stripJsonComments(balancedJson(cand, 0))]
for (const c of tries) {
if (c && c.length >= 20 && parseJsonObject(c.trim())) return done('json', 'json', c, 'embedded-json', '说明行后内嵌 JSON')
}
}
// 只有一两条频道行的直播表：isLivePlaylistText 的 3 行门槛会漏，
// 这里要求绝大多数行都是频道行才认，避免说明文里的示例地址误判。
if (lines.length && lines.length <= 20 && !/\$\$\$|@@@/.test(t)) {
const chLines = lines.filter(x =>
/^#EXTINF\s*:/i.test(x) || /^[^,]{1,60},#genre#$/i.test(x) ||
/^[^,\s'"()[\]{};=<>][^,]{0,60},\s*https?:\/\/\S+$/i.test(x) ||
/^[^$\s]{1,60}\$\s*https?:\/\/\S+$/i.test(x) || isLiveUrl(x)).length
if (chLines >= Math.ceil(lines.length * 0.6) && parseLivePlaylist(t).length) {
return done('live', '', t, 'live-small', '少量频道行直播表')
}
}
}
const r = residualKind(t)
return done(r.shape, '', '', '', r.detail)
}
export function deepTextShape(text) {
return deepShapeInner(String(text == null? '': text), 0)
}
/** 形态字符串版（兼容旧调用）：深层识别后的 shape，如 py / b64-json / config / note。 */
export function textShape(text) {
return deepTextShape(text).shape
}
// 属性正则按 key 缓存：上万频道逐行新建 3 个 RegExp 是解析期纯浪费，
// key 种类有限（tvg-id/logo/group-title 等），Map 不会膨胀。
const attrReCache = new Map()
function attrOf(extinf, key) {
let res = attrReCache.get(key)
if (!res) {
res = [
new RegExp(key + '\\s*=\\s*"([^"]*)"', 'i'),
new RegExp(key + "\\s*=\\s*'([^']*)'", 'i'),
// 无引号属性（group-title=央视）：取到空白/逗号为止，不少聚合源这样写。
new RegExp(key + '\\s*=\\s*([^\\s,]+)', 'i'),
]
attrReCache.set(key, res)
}
for (const re of res) {
const m = re.exec(extinf)
if (m) return m[1].trim()
}
return ''
}
/** M3U 文件头里的节目单地址：#EXTM3U x-tvg-url="…"（可逗号分隔多份）/ url-tvg。 */
export function livePlaylistEpgUrls(text) {
const head = String(text == null ? '' : text).slice(0, 4096)
const out = []
for (const key of ['x-tvg-url', 'url-tvg', 'tvg-url']) {
const v = attrOf(head, key)
for (const u of v.split(',')) {
const t = u.trim()
if (isLiveUrl(t) && !out.includes(t)) out.push(t)
}
}
return out
}
// 地址尾巴的请求头写法（TVBox/txt 常见）：http://…/a.m3u8|User-Agent=xx&Referer=yy
// 剥出纯地址 + 头；没有 = 的 | 段不当头（可能是地址本身的一部分）。
function splitUrlHeaders(raw) {
const u = String(raw == null ? '' : raw).trim()
const at = u.indexOf('|')
if (at < 0) return { url: u, headers: null }
const tail = u.slice(at + 1)
if (!/^[A-Za-z-]+=[^&]*(?:&[A-Za-z-]+=[^&]*)*$/.test(tail)) return { url: u, headers: null }
const headers = {}
for (const pair of tail.split('&')) {
const eq = pair.indexOf('=')
if (eq > 0) headers[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim()
}
return { url: u.slice(0, at), headers: Object.keys(headers).length ? headers : null }
}
// 请求头键名归一：user-agent/referrer 等写法统一成播放器认的形态，其余原样保留。
function normHeaderKey(k) {
const low = String(k || '').trim().toLowerCase()
if (low === 'user-agent' || low === 'http-user-agent') return 'User-Agent'
if (low === 'referer' || low === 'referrer' || low === 'http-referrer' || low === 'http-referer') return 'Referer'
if (low === 'cookie') return 'Cookie'
return String(k || '').trim()
}
function mergeHeadersInto(dst, src) {
if (!src) return dst
for (const k of Object.keys(src)) {
const v = String(src[k] == null ? '' : src[k]).trim()
if (v) dst[normHeaderKey(k)] = v
}
return dst
}
/** 解析 M3U / TXT 直播文本 → 频道列表（同名同分组已合并线路）。 */
export function parseLivePlaylist(text) {
const raw = String(text == null ? '' : text).replace(/^﻿/, '')
const out = []
const byKey = {}
const add = (name, group, logo, url, headers, id) => {
const nm = cleanName(name)
const split = splitUrlHeaders(url)
const u = split.url
if (!nm || !isLiveUrl(u)) return
// group-title 可写多个分组（如「News;Sports」），取第一个作主分组。
const grp = cleanName(String(group || '').split(';')[0]) || DEFAULT_GROUP
const key = grp + '|' + nm
let ch = byKey[key]
if (!ch) {
ch = { name: nm, group: grp, logo: String(logo || '').trim(), lines: [] }
byKey[key] = ch
out.push(ch)
}
if (!ch.id && id) ch.id = String(id).trim()
if (!ch.logo && logo) ch.logo = String(logo).trim()
if (ch.lines.some(l => l.url === u)) return
const line = { url: u }
const hdrs = mergeHeadersInto(mergeHeadersInto({}, headers), split.headers)
if (Object.keys(hdrs).length) line.headers = hdrs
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
id: attrOf(line, 'tvg-id'),
name: cleanName(name) || cleanName(attrOf(line, 'tvg-name')),
group: cleanName(attrOf(line, 'group-title')) || txtGroup,
logo: attrOf(line, 'tvg-logo') || attrOf(line, 'logo'),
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
if (/^#EXTHTTP\s*:/i.test(line)) {
// #EXTHTTP:{"User-Agent":"…","Referer":"…"} JSON 头（不少聚合源用这个）。
if (pending) {
try {
const obj = JSON.parse(line.replace(/^#EXTHTTP\s*:/i, '').trim())
if (obj && typeof obj === 'object') mergeHeadersInto(pending.headers, obj)
} catch (e) { /* 头写坏了不拖垮整份列表 */ }
}
continue
}
if (/^#KODIPROP\s*:/i.test(line)) {
// Kodi 属性：只认能转成请求头的（ua/referer/cookie），DRM license 类 iOS 播不了，忽略。
const prop = line.replace(/^#KODIPROP\s*:/i, '')
const eq = prop.indexOf('=')
if (pending && eq > 0) {
const k = prop.slice(0, eq).trim().toLowerCase()
const v = prop.slice(eq + 1).trim()
if (v && (k.endsWith('user-agent') || k.endsWith('useragent'))) pending.headers['User-Agent'] = v
else if (v && (k.endsWith('referer') || k.endsWith('referrer'))) pending.headers['Referer'] = v
else if (v && k.endsWith('cookie')) pending.headers['Cookie'] = v
}
continue
}
if (line.startsWith('#')) continue
if (isLiveUrl(line)) {
      // M3U 的地址行；没有 #EXTINF 时用地址末段当频道名兜底。
if (pending) {
add(pending.name, pending.group, pending.logo, line, pending.headers, pending.id)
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
// 分组字典形态：{央视:[{name,url}], 卫视:[...]}，键即分组名。
if (!arr) {
const flat = []
for (const k of Object.keys(data)) {
if (!Array.isArray(data[k])) continue
for (const it of data[k]) if (it && typeof it === 'object') flat.push({ ...it, group: it.group || k })
}
if (flat.length) arr = flat
}
}
if (!arr) return []
// 分组嵌套形态：[{group:'央视',channels:[{name,url}]}] 展开成平铺频道表。
if (arr.some(it => it && typeof it === 'object' && Array.isArray(it.channels))) {
const flat = []
for (const it of arr) {
if (it && Array.isArray(it.channels)) {
for (const ch of it.channels) if (ch && typeof ch === 'object') flat.push({ ...ch, group: ch.group || it.group || it.name || it.title })
} else if (it) flat.push(it)
}
arr = flat
}
const out = []
const byKey = {}
for (const it of arr) {
if (!it || typeof it !== 'object') continue
const name = cleanName(it.name || it.title || it.channel || it['tvg-name'])
if (!name) continue
const group = cleanName(String(it.group || it.groupTitle || it['group-title'] || it.category || it.type || '').split(';')[0]) || DEFAULT_GROUP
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
ch = { name, group, logo: String(it.logo || it['tvg-logo'] || it.icon || '').trim(), lines: [] }
byKey[key] = ch
out.push(ch)
}
const cid = String(it.id || it['tvg-id'] || it.tvgId || '').trim()
if (!ch.id && cid) ch.id = cid
const hdrs = mergeHeadersInto({}, it.headers && typeof it.headers === 'object' ? it.headers : null)
if (it.ua) hdrs['User-Agent'] = String(it.ua)
if (it.referer) hdrs['Referer'] = String(it.referer)
for (const raw of urls) {
const split = splitUrlHeaders(raw)
if (!isLiveUrl(split.url) || ch.lines.some(l => l.url === split.url)) continue
const line = { url: split.url }
const merged = mergeHeadersInto(mergeHeadersInto({}, hdrs), split.headers)
if (Object.keys(merged).length) line.headers = merged
ch.lines.push(line)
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
const push = (name, url, extra) => {
const u = String(url == null ? '' : url).trim()
if (!isLiveUrl(u) || seen[u]) return
seen[u] = true
const ref = { name: cleanName(name) || '直播源', url: u }
// TVBox lives 条目常带 epg（节目单地址）/ logo / ua，带上供导入与每日更新用。
const epg = String((extra && (extra.epg || extra.epgUrl)) || '').trim()
if (isLiveUrl(epg)) ref.epg = epg
const logo = String((extra && extra.logo) || '').trim()
if (logo) ref.logo = logo
const ua = String((extra && extra.ua) || '').trim()
if (ua) ref.ua = ua
out.push(ref)
}
const walk = (j, depth) => {
if (!j || depth > 3 || typeof j !== 'object') return
if (Array.isArray(j)) { j.forEach(it => walk(it, depth + 1)); return }
for (const k of ['lives', 'live', 'liveSources', 'iptv']) {
const v = j[k]
if (Array.isArray(v)) {
for (const it of v) {
if (typeof it === 'string') push('', it)
else if (it && typeof it === 'object') push(it.name || it.title, it.url || it.api || it.link, it)
}
} else if (typeof v === 'string') push(j.name || j.title, v)
else if (v && typeof v === 'object') push(v.name || j.name, v.url || v.api, v)
}
for (const k of ['data', 'config', 'list']) {
if (j[k] && typeof j[k] === 'object' && !Array.isArray(j[k])) walk(j[k], depth + 1)
}
}
walk(data, 0)
return out
}
/** 是不是 XMLTV 节目单文本（单独导入 epg.xml 时识别，挂到当前播放列表）。 */
export function isEpgXmlText(text) {
const t = String(text == null ? '' : text).slice(0, 8192)
return /<tv[\s>]/i.test(t) && /<(channel|programme)\s/i.test(t)
}
/** XMLTV 时间「20261229193000 +0800」→ 毫秒；无时区按本地时间。 */
function epgTimeMs(v) {
const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*([+-]\d{4})?/.exec(String(v || '').trim())
if (!m) return 0
const base = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] || 0))
if (!m[7]) {
const d = new Date(base)
return base + d.getTimezoneOffset() * 60000
}
const sign = m[7][0] === '-' ? -1 : 1
const off = sign * (Number(m[7].slice(1, 3)) * 60 + Number(m[7].slice(3, 5))) * 60000
return base - off
}
function xmlText(s) {
return String(s || '')
.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
.replace(/&apos;/g, "'").replace(/&#(\d+);/g, (a, n) => String.fromCodePoint(Number(n)))
.replace(/&amp;/g, '&').trim()
}
/**
 * XMLTV 节目单 → {频道id: {now, next}}，只留当前时刻的正在播/下一档，
 * 整份 guide.xml 可能几 MB，不把全部节目留在内存。频道 id 与 EXTINF 的
 * tvg-id 对齐；也按频道显示名建一份键，tvg-id 缺失时靠名字对。
 */
export function parseEpgXml(text, nowMs) {
const t = String(text == null ? '' : text)
const now = Number(nowMs) || Date.now()
const names = {}
const chRe = /<channel\s+id="([^"]+)"[^>]*>([\s\S]*?)<\/channel>/g
let m
while ((m = chRe.exec(t))) {
const dn = /<display-name[^>]*>([\s\S]*?)<\/display-name>/.exec(m[2])
if (dn) names[m[1]] = xmlText(dn[1])
}
const out = {}
const put = (key, slot, prog) => {
if (!key) return
if (!out[key]) out[key] = { now: null, next: null }
if (slot === 'now') out[key].now = prog
else if (!out[key].next || prog.start < out[key].next.start) out[key].next = prog
}
const pRe = /<programme\s+([^>]*)>([\s\S]*?)<\/programme>/g
while ((m = pRe.exec(t))) {
const attrs = m[1]
const start = epgTimeMs(attrOf(attrs, 'start'))
const stop = epgTimeMs(attrOf(attrs, 'stop'))
const channel = attrOf(attrs, 'channel')
if (!start || !channel) continue
const isNow = start <= now && (!stop || stop > now)
const isNext = start > now && start - now < 12 * 3600000
if (!isNow && !isNext) continue
const titleM = /<title[^>]*>([\s\S]*?)<\/title>/.exec(m[2])
const prog = { title: titleM ? xmlText(titleM[1]) : '', start, stop }
if (!prog.title) continue
put(channel, isNow ? 'now' : 'next', prog)
put(normEpgKey(channel), isNow ? 'now' : 'next', prog)
if (names[channel] && names[channel] !== channel) {
put(names[channel], isNow ? 'now' : 'next', prog)
put(normEpgKey(names[channel]), isNow ? 'now' : 'next', prog)
}
}
return out
}
// EPG 对齐归一：聚合源频道名与节目单 display-name 写法常不一致
// （CCTV-1 综合高清 / CCTV1 / 央视一套），精确匹配会对不上、正在播整行消失。
// 归一后作兜底键：去空白与分隔符、去清晰度/频道后缀、央视X套→CCTVX。
export function normEpgKey(v) {
let t = String(v == null ? '' : v).toUpperCase().replace(/[\s\-_·.]/g, '')
t = t.replace(/央视/g, 'CCTV').replace(/中央电视台/g, 'CCTV')
const nums = { '一': '1', '二': '2', '三': '3', '四': '4', '五': '5', '六': '6', '七': '7', '八': '8', '九': '9', '十': '10' }
t = t.replace(/CCTV([一二三四五六七八九十])套?/g, (a, n) => 'CCTV' + nums[n])
t = t.replace(/(高清|超清|标清|蓝光|4K|8K|FHD|UHD|HD|频道|综合|直播)+$/g, '')
return t
}
/** 频道当前节目文案：优先 tvg-id，其次频道名，最后归一键兜底；没有返回空串。 */
export function epgNowText(epg, ch) {
if (!epg || !ch) return ''
const hit = (ch.id && epg[ch.id]) || epg[ch.name] || epg[normEpgKey(ch.id)] || epg[normEpgKey(ch.name)]
if (!hit) return ''
if (hit.now) return '正在播：' + hit.now.title
if (hit.next) {
const d = new Date(hit.next.start)
const hh = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
return hh + ' ' + hit.next.title
}
return ''
}
/**
 * 分组名归一：聚合源分组五花八门（央视高清/CCTV/📺卫视/HD频道…），
 * 显示与筛选前先归一成整洁的一组，频道原始 group 不动（收藏键稳定）。
 */
// 英文分组映射表提为模块常量：此前每频道调用都重建 40 键对象。
const EN_GROUP = {
general: '综合', undefined: '未分类', uncategorized: '未分类', other: '其他',
news: '新闻', movies: '电影', movie: '电影', film: '电影', films: '电影',
kids: '少儿', children: '少儿', family: '家庭', sports: '体育', sport: '体育',
entertainment: '娱乐', music: '音乐', series: '剧集', drama: '剧集',
documentary: '纪录', comedy: '喜剧', animation: '动漫', cartoon: '动漫',
legislative: '政务', religion: '宗教', religious: '宗教', shop: '购物', shopping: '购物',
business: '财经', finance: '财经', lifestyle: '生活', outdoor: '户外', outdoors: '户外',
culture: '文化', travel: '旅游', weather: '天气', science: '科教', education: '教育',
relax: '休闲', public: '公共', interactive: '互动', cooking: '美食', food: '美食',
auto: '汽车', health: '健康', history: '历史', nature: '自然', politics: '政治',
classic: '经典', classics: '经典', international: '国际', local: '地方', regional: '地方',
}
// 分组归一结果缓存：分组种类有限，上万频道绝大部分是重复归一。
const normGroupCache = new Map()
export function normLiveGroup(g) {
const cacheKey = String(g || '')
const cached = normGroupCache.get(cacheKey)
if (cached !== undefined) return cached
const out = normLiveGroupInner(g)
if (normGroupCache.size >= 512) normGroupCache.clear()
normGroupCache.set(cacheKey, out)
return out
}
function normLiveGroupInner(g) {
let t = cleanName(String(g || '').split(';')[0])
t = t.replace(/^[\s#*\-_=|]+/, '').replace(/^[^\u4e00-\u9fa5A-Za-z0-9]+/, '').trim()
t = t.replace(/[（(].*?[）)]/g, '').replace(/\s+/g, '')
t = t.replace(/(高清|超清|标清|蓝光|4K|8K|HD|FHD|UHD|频道|直播|专区|专栏)+$/i, '')
if (!t) return DEFAULT_GROUP
if (/^(央视|CCTV|央视频道|中央)/i.test(t)) return '央视'
if (/卫视/.test(t)) return '卫视'
if (/^(地方|省市|地市|本地)/.test(t)) return '地方'
if (/(影视|电影|剧场|电视剧)/.test(t)) return '影视'
if (/(少儿|儿童|卡通|动漫)/.test(t)) return '少儿'
if (/(体育|赛事|足球|篮球)/.test(t)) return '体育'
if (/(新闻|资讯)/.test(t)) return '新闻'
if (/(纪录|科教|探索)/.test(t)) return '纪录'
if (/(国际|海外|港澳台|港台)/.test(t)) return '国际'
if (/^(其他|其它|默认|全部)$/.test(t)) return '其他'
if (/^(综合|未分组)$/.test(t)) return t === '综合' ? '综合' : '未分类'
// 英文聚合源分组映射中文：全英文名在窄胶囊里截断后
// 只剩首字母、毫无区分度，映射后短名一眼可辨；未收录的保留原名全显。
const en = t.toLowerCase().replace(/[^a-z]/g, '')
if (EN_GROUP[en]) return EN_GROUP[en]
return t
}
const LIVE_GROUP_ORDER = ['央视', '卫视', '地方', '综合', '新闻', '影视', '电影', '剧集', '少儿', '体育', '音乐', '娱乐', '纪录', '国际']
/** 分组清单：归一合并同类分组，常用分组靠前、其余按频道数降序。 */
export function liveGroups(channels) {
const out = []
const at = {}
for (const ch of channels || []) {
const g = normLiveGroup(ch?.group)
if (at[g] == null) { at[g] = out.length; out.push({ name: g, count: 0 }) }
out[at[g]].count++
}
out.sort((a, b) => {
const ia = LIVE_GROUP_ORDER.indexOf(a.name), ib = LIVE_GROUP_ORDER.indexOf(b.name)
if (ia >= 0 || ib >= 0) return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib)
if (a.name === '其他') return 1
if (b.name === '其他') return -1
return b.count - a.count
})
return out
}

// ============ 后台保活（原 keepalive.ts 合并减少文件数防编译失败） ============
// 背景：全源搜索要跑几分钟，用户切后台/熄屏后 iOS 会挂起脚本，搜索就断了。
// 两条保活路：
//   audio —— 宿主的 BackgroundKeeper（借后台音频资源）。TF/PRO 账户可用且完全无感；
//            正式版非 PRO 会被拒，还可能弹升级提示，所以被拒后要记冷却、别反复申请。
//   pip   —— 一段静音循环视频进系统画中画小窗。正式版非 PRO 也能用（SideInstaller
//            非 TF 版就是靠它在配对时保活），代价是屏幕上会多一个小窗。
// 策略：auto 先试无感的 audio，被拒/不可用就自动落到 pip；用户也可直接选 pip
// （非 PRO 账户免得先吃一次升级提示）或关掉。正在播放视频/直播时播放器本身
// 就在保活，不再叠加任何一种。
// ============ 后台保活决策纯层 ============
// 只做判定，不碰任何宿主 API，离线可测（tests/check_keepalive.mjs）。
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

// ============ 公共层：导航性能与模块边界（纯函数，无状态仓） ============
// 模块边界约定（不拆物理文件，靠逻辑分区 + 本注释守界）：
//   · 公共层（本文件）：只放纯函数/常量与跨模块数据形态，不读 Storage、
//     不碰播放器、不构造 UI、不持有模块状态；新公共能力先在这里落纯函数 + 离线测试。
//   · 导航仓（index）：drawer/子 tab/stage 只决定「构造哪个模块的视图」，
//     不承载搜索/播放/直播/网盘的业务状态；隐藏模块不构造视图树（轻常驻）。
//   · 播放仓（index 视频播放 + music_view 音乐播放 + pikpak 本地播放）：
//     各自持有播放器与队列，跨模块只经信号（暂停/续播/停止）通信，不直读对方状态。
//   · 搜索仓（index 结果/进度、music_view 搜索结果）：结果与进度只在本仓更新，
//     进度按 owner 分仓显示，不串显到其它模块页面。
//   · 直播仓（index 直播状态）：频道表/收藏/分组/翻页独立，隐藏时不做频道过滤。
//   · 网盘仓（pikpak_view + 模块级缓存队列）：队列在模块级常驻跑，界面只订阅
//     节流后的任务快照；切子 tab 不丢队列，离开抽屉不打断下载。
//   · 诊断仓（index diagLog/diagAll）：关键日志只在设置页可见时上屏，
//     其它模块期间先缓冲，进设置页再合并显示，避免日志刷屏拖住当前列表。
//   · 组合根（index）：只做导航编排与跨模块事务（备份/还原、播放互斥信号），
//     可读各模块纯层做数据清洗，不直读模块内部状态、不绕过模块界面层写其文件。
//   · 界面公共件（VpBottomBar/滑动手势）暂居 music_view 并由 index 复用：
//     share.ts 是纯层不构造 UI；网盘不反向依赖音乐界面，点按抑制经全局窗共享。
//     物理拆分新文件须等编译二分证据，不为边界洁癖新增根文件。
// 脚本关闭清理注册表：各播放仓只登记自己的停播/释放动作，组合根关闭时
// 统一同步执行。controller 模式 PiP 不随页面 dismiss 自动停，播放器又分散在
// 视频/直播、音乐、网盘与保活小窗里；只靠组件卸载清理，Script.exit 会绕过，
// 小窗便在脚本关闭后继续播。注册表只存回调，不持有播放器或模块状态。
const vpShutdownHandlers = new Set<() => void>()
export function registerVpShutdown(handler: () => void): () => void {
vpShutdownHandlers.add(handler)
return () => { vpShutdownHandlers.delete(handler) }
}
export function runVpShutdown(): number {
// 不清空注册表：关脚本后同 JS 上下文重开（最小化还原/重新呈现）时
// 模块级 handler 不会重新登记，清掉就再也关不干净。各 handler 须幂等，
// 组件级 handler 卸载时自行注销，不靠这里清表防重复。
const handlers = Array.from(vpShutdownHandlers)
for (const handler of handlers) {
try { handler() } catch (e) {}
}
return handlers.length
}
// 音频中断（其他软件/来电占用播放器）：官方 SharedAudioSession 只给
// began/ended 类型，不暴露 shouldResume 选项。调用方须自己记「中断前
// 是否在播」，ended 时只恢复那些；用户手动暂停/关闭后清掉恢复意图，
// 不得在占用退出时擅自播起来。主媒体会话不用 mixWithOthers：带混音
// 时其他软件只会与本脚本混音、不发中断，自动暂停/恢复无从触发。
// 保活静音视频仍可临时设 mixWithOthers 不抢焦点，主媒体起播/恢复时
// 调 activateVpAudioSession 切回独占 playback 类别。
export type VpAudioInterruption = 'began' | 'ended' | 'unknown'
export function addVpAudioInterruptionListener(handler: (type: VpAudioInterruption) => void): () => void {
const ses: any = (globalThis as any).SharedAudioSession
if (!ses || typeof ses.addInterruptionListener !== 'function') return () => {}
const listener = (type: any) => {
try { handler(type === 'began' || type === 'ended' ? type : 'unknown') } catch (e) {}
}
try { ses.addInterruptionListener(listener) } catch (e) { return () => {} }
return () => {
try { ses.removeInterruptionListener?.(listener) } catch (e) {}
}
}
// 音频会话单入口（收敛在 share.ts，调用方不再直摸 SharedAudioSession）：
// exclusive=主媒体独占（起播/续播/原生续播 claim 时切回，不带 mixWithOthers，
// 否则外部占用不发中断、自动暂停/恢复无从触发）；keeper=保活静音临时混音，
// 不抢焦点、不打断用户正在听的其他软件。挂载时不激活——没起播就抢会话
// 会把别家音频顶掉，激活只发生在 claim/起播/恢复这三个真实出声点。
export async function activateVpAudioSession(mode: 'exclusive' | 'keeper' = 'exclusive'): Promise<boolean> {
const ses: any = (globalThis as any).SharedAudioSession
if (!ses) return false
try { await ses.setCategory('playback', mode === 'keeper' ? ['mixWithOthers'] : []) } catch (e) {}
try { await ses.setActive(true); return true } catch (e) { return false }
}
// 中断 ended 兜底：其他软件只是暂停播放、没有杀进程/释放会话时，
// 系统可能不发 ended（真机反馈），音乐就永远不恢复。官方
// isOtherAudioPlaying 可判读「还有没有别家在出声」：连续两次为
// false（约 2 秒稳定，避开对方切歌间隙）且本会话能重新激活
// （来电等真中断期间 setActive 会失败，继续等），才算占用退出。
// stillWanted 由调用方判读恢复意图是否还在（手动暂停/关闭即取消）。
export function watchVpAudioInterruptionEnd(handler: () => void, stillWanted: () => boolean): () => void {
const ses: any = (globalThis as any).SharedAudioSession
if (!ses) return () => {}
let cancelled = false
let stable = 0
let timer: any = null
const tick = async () => {
if (cancelled || !stillWanted()) return
let other: any = null
try { other = await ses.isOtherAudioPlaying } catch (e) {}
if (cancelled || !stillWanted()) return
if (other === false) stable += 1
else stable = 0
if (stable >= 2) {
const ok = await activateVpAudioSession()
if (ok && !cancelled && stillWanted()) { handler(); return }
stable = 0
}
if (!cancelled) timer = setTimeout(tick, 1000)
}
timer = setTimeout(tick, 1000)
return () => { cancelled = true; if (timer) clearTimeout(timer) }
}
// 大列表增量渲染窗口：首屏上限 + 点「显示更多」滚动补齐（宿主无可靠的
// 滚动到底回调，增量补齐走显式按钮，与既有翻页并存不冲突）。
// 已有翻页的列表（视频结果/源库/直播频道/选集）保持原翻页口径，不套窗口。
export const LIST_WINDOW_FIRST = 60
export const LIST_WINDOW_STEP = 60
export type ListWindow = { limit: number; hasMore: boolean; remaining: number; next: number }
export function listWindow(total: any, shown: any, first: any = LIST_WINDOW_FIRST, step: any = LIST_WINDOW_STEP): ListWindow {
const t = Math.max(0, Math.floor(Number(total) || 0))
const f = Math.max(1, Math.floor(Number(first) || LIST_WINDOW_FIRST))
const s = Math.max(1, Math.floor(Number(step) || LIST_WINDOW_STEP))
const cur = Math.floor(Number(shown) || 0)
const limit = Math.min(t, Math.max(f, cur))
return { limit, hasMore: limit < t, remaining: t - limit, next: Math.min(t, limit + s) }
}
// 封面降采样：只改写已知尺寸形态（QQ R宽x高、网易云 param=宽x高、
// 酷狗 {size} 占位、已有 w/width 查询参数），未知形态原样返回——
// 给不认识的地址擅自拼参数可能让带签名的直链失效，得不偿失。
// targetPx 是目标像素宽（显示 pt × 2 左右），只降不升：原图更小就不动。
// 同一原图在同一显示尺寸下恒定产出同一字符串，宿主图片缓存才能命中，
// 列表重渲染不反复重新下载同一张封面。
const COVER_BUCKETS = [90, 150, 300, 500, 800]
function coverBucket(targetPx: number): number {
for (const b of COVER_BUCKETS) if (b >= targetPx) return b
return COVER_BUCKETS[COVER_BUCKETS.length - 1]
}
// 降采样结果缓存：列表每行每渲染都跑正则改写，同一地址同尺寸恒定，
// 有界 Map 命中即返回，省掉重复正则（与负缓存同上限口径）。
const coverThumbCache = new Map()
export function coverThumbUrl(url: any, targetPx: any): string {
const cacheKey = String(url == null ? '' : url) + '|' + String(targetPx)
const hit = coverThumbCache.get(cacheKey)
if (hit !== undefined) return hit
const out = coverThumbUrlInner(url, targetPx)
if (coverThumbCache.size >= 300) coverThumbCache.clear()
coverThumbCache.set(cacheKey, out)
return out
}
function coverThumbUrlInner(url: any, targetPx: any): string {
const raw = String(url == null ? '' : url).trim()
// 协议相对地址补 https 再走降采样；data: 内嵌图原样返回（无网络重试成本）。
const u = raw.indexOf('//') === 0 ? 'https:' + raw : raw
if (!u || !/^https?:\/\//i.test(u)) return u
const target = Math.max(48, Math.floor(Number(targetPx) || 0))
const bucket = coverBucket(target)
// QQ 音乐专辑图：.../T002R800x800M000<mid>.jpg，尺寸段可直接换小档。
const qq = u.match(/R(\d+)x(\d+)(M\d+)/)
if (qq && Number(qq[1]) > bucket) return u.replace(qq[0], 'R' + bucket + 'x' + bucket + qq[3])
// 网易云图片：?param=800y800 或 param=800x800，换成目标档（保持分隔符）。
const param = u.match(/([?&]param=)(\d+)([xy])(\d+)/)
if (param && Number(param[2]) > bucket) return u.replace(param[0], param[1] + bucket + param[3] + bucket)
// 酷狗等 {size} 占位未替换干净时补上目标档，避免宿主拿占位串去请求。
if (u.indexOf('{size}') >= 0) return u.split('{size}').join(String(bucket))
// 已有 w=/width= 查询参数且明显大于目标时降到目标档，其余参数不动。
const wq = u.match(/([?&](?:w|width)=)(\d+)/)
if (wq && Number(wq[2]) > target) return u.replace(wq[0], wq[1] + String(target))
return u
}
// 封面失败负缓存：同一地址失败后一段时间内不再尝试加载，直接显示占位，
// 避免坏图在列表每次重渲染/滚动回来时反复重试拖慢首屏。
// 宿主 Image 目前没有失败回调（真机未验证过 onError 类属性，不敢乱挂），
// 因此当前只有形态判定在生效（非 http 地址、占位串不加载），尚无调用方
// 喂 markFailed；将来宿主若提供失败回调，直接接 markFailed 即可，口径不变。
// 条目有上限、过期可重试：网络恢复后坏图不会被永久判死。
export type CoverGate = {
shouldLoad: (url: any) => boolean
markFailed: (url: any) => void
markOk: (url: any) => void
size: () => number
}
export function createCoverGate(opts: { max?: number; ttlMs?: number; now?: () => number } = {}): CoverGate {
const max = Math.max(1, Math.floor(Number(opts.max) || 300))
const ttl = Math.max(0, Number(opts.ttlMs == null ? 10 * 60 * 1000 : opts.ttlMs) || 0)
const nowFn = opts.now || (() => Date.now())
const failedAt = new Map<string, number>()
const keyOf = (url: any) => String(url == null ? '' : url).trim()
return {
shouldLoad(url: any): boolean {
const k = keyOf(url)
if (/^data:image\//i.test(k)) return true
if (!k || !(/^(https?:)?\/\//i.test(k)) || k.indexOf('{size}') >= 0) return false
const at = failedAt.get(k)
if (at == null) return true
if (nowFn() - at >= ttl) { failedAt.delete(k); return true }
return false
},
markFailed(url: any): void {
const k = keyOf(url)
if (!k) return
failedAt.delete(k)
failedAt.set(k, nowFn())
while (failedAt.size > max) {
const oldest = failedAt.keys().next().value as string
failedAt.delete(oldest)
}
},
markOk(url: any): void { failedAt.delete(keyOf(url)) },
size(): number { return failedAt.size },
}
}

// 轻量耗时诊断节流（第 0 期基线，公共层）：同标签至少间隔 minIntervalMs 才记
// 一条，超过 slowMs 的慢操作不受节流（正是要抓的卡顿）；只记
// 标签+毫秒+计数类细节，不记标题/链接等内容，日志不拖性能。
export type DiagTimingGate = (label: string, startedAt: number,
detail?: string) => boolean;
export function createDiagTimingGate(opts: {
emit: (text: string) => void; minIntervalMs?: number; slowMs?: number;
now?: () => number }): DiagTimingGate {
const minInterval = Math.max(0, Number(opts.minIntervalMs) || 0);
const slow = Math.max(0, Number(opts.slowMs) || 0);
const nowFn = opts.now || (() => Date.now());
const lastAt = new Map<string, number>();
return (label, startedAt, detail) => {
const now = nowFn();
const ms = Math.max(0, Math.round(now - (Number(startedAt) || now)));
const last = lastAt.get(label);
if (ms < slow && last != null && now - last < minInterval) return false;
// 标签表封顶：标签本应是固定集合，万一调用方拼了动态标签，
// 也不许诊断本身无界增长拖性能；淘汰最旧标签即可。
lastAt.delete(label);
lastAt.set(label, now);
while (lastAt.size > 64) {
const oldest = lastAt.keys().next().value;
if (oldest == null) break;
lastAt.delete(oldest);
}
opts.emit("[耗时] " + label + " " + ms + "ms" +
(detail ? "（" + detail + "）" : ""));
return true;
};
}

// ============ 小窗保活循环视频素材（原 keepalive_asset.ts 合并减少文件数） ============
// 后台保活小窗的循环视频（480×270、8 秒、静音音轨），base64 内嵌。
// 为什么不直接放 .mp4 文件：仓库走文本快照推送，二进制文件进不去；
// 首次启用保活时由 runtime.py 的 materializeKeepalive 落盘到 App 根目录，之后复用。
// 素材为本项目自制：深色底 + 品牌色播放标记 +「后台运行中」呼吸点，不含任何第三方内容。
export const KEEPALIVE_MP4_SIZE=20100
export const KEEPALIVE_MP4_B64=[
'AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAABWubW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAH0AAAQAAAQAA',
'AAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAwAA',
'CCN0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAH0AAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAA',
'AAAAAAAAAAAAAABAAAAAAeAAAAEOAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAB9AAAAIAAABAAAAAAebbWRpYQAAACBtZGhk',
'AAAAAAAAAAAAAAAAAAAwAAABgABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAAHRm1p',
'bmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAABwZzdGJsAAAAqnN0c2QA',
'AAAAAAAAAQAAAJphdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAeABDgBIAAAASAAAAAAAAAABFUxhdmM2Mi4yOC4xMDIgbGli',
'eDI2NAAAAAAAAAAAAAAAGP//AAAAMGF2Y0MBTUAV/+EAGGdNQBXswPBH9QgAAAMACAAAAwDAeLFs0AEABWjpeyyAAAAAFGJ0cnQA',
'AAAAAAAwaAAAAAAAAAAYc3R0cwAAAAAAAAABAAAAYAAABAAAAAAUc3RzcwAAAAAAAAABAAAAAQAAAuBjdHRzAAAAAAAAAFoAAAAB',
'AAAIAAAAAAEAABQAAAAAAQAACAAAAAABAAAAAAAAAAEAAAQAAAAAAQAADAAAAAABAAAEAAAAAAEAABAAAAAAAgAABAAAAAABAAAU',
'AAAAAAEAAAgAAAAAAQAAAAAAAAABAAAEAAAAAAEAABQAAAAAAQAACAAAAAABAAAAAAAAAAEAAAQAAAAAAQAAFAAAAAABAAAIAAAA',
'AAEAAAAAAAAAAQAABAAAAAABAAAMAAAAAAEAAAQAAAAAAQAADAAAAAABAAAEAAAAAAEAABQAAAAAAQAACAAAAAABAAAAAAAAAAEA',
'AAQAAAAAAQAAFAAAAAABAAAIAAAAAAEAAAAAAAAAAQAABAAAAAABAAAUAAAAAAEAAAgAAAAAAQAAAAAAAAABAAAEAAAAAAEAABQA',
'AAAAAQAACAAAAAABAAAAAAAAAAEAAAQAAAAAAQAACAAAAAABAAAQAAAAAAIAAAQAAAAAAQAAFAAAAAABAAAIAAAAAAEAAAAAAAAA',
'AQAABAAAAAABAAAUAAAAAAEAAAgAAAAAAQAAAAAAAAABAAAEAAAAAAEAABQAAAAAAQAACAAAAAABAAAAAAAAAAEAAAQAAAAAAQAA',
'EAAAAAACAAAEAAAAAAEAAAgAAAAAAQAAEAAAAAACAAAEAAAAAAEAABAAAAAAAgAABAAAAAABAAAUAAAAAAEAAAgAAAAAAQAAAAAA',
'AAABAAAEAAAAAAEAABQAAAAAAQAACAAAAAABAAAAAAAAAAEAAAQAAAAAAQAAFAAAAAABAAAIAAAAAAEAAAAAAAAAAQAABAAAAAAB',
'AAAMAAAAAAEAAAQAAAAAAQAADAAAAAABAAAEAAAAAAEAABAAAAAAAgAABAAAAAABAAAUAAAAAAEAAAgAAAAAAQAAAAAAAAABAAAE',
'AAAAAAEAABQAAAAAAQAACAAAAAABAAAAAAAAAAEAAAQAAAAAAQAACAAAAAAoc3RzYwAAAAAAAAACAAAAAQAAAAIAAAABAAAAAgAA',
'AAEAAAABAAABlHN0c3oAAAAAAAAAAAAAAGAAABh0AAACJwAAAF8AAABjAAAAGwAAAIYAAAA9AAAAsQAAAFUAAAAaAAAASAAAADsA',
'AAAWAAAAIAAAAE0AAAA0AAAAFQAAABUAAABMAAAALwAAABUAAAAVAAAAewAAACwAAAClAAAAMQAAAJgAAABcAAAAFgAAABcAAABM',
'AAAAQwAAABUAAAAVAAAAIQAAADAAAAATAAAAEQAAAGoAAAAwAAAAEQAAABMAAABJAAAAvQAAADwAAAAXAAAApwAAADsAAAAWAAAA',
'GQAAAI4AAAAwAAAAFwAAAA8AAAAYAAAALQAAAA8AAAAPAAAAVgAAADAAAAAUAAAAUgAAAIoAAABCAAAAFgAAANIAAAA9AAAAIgAA',
'AIEAAAAzAAAAFQAAABUAAABZAAAALgAAABgAAAATAAAAVwAAAC4AAAATAAAAFQAAAH8AAAAqAAAAiAAAACsAAABuAAAAOQAAABkA',
'AABBAAAANwAAABYAAAAaAAAATwAAADIAAAAbAAAAFQAAABgAAAGMc3RjbwAAAAAAAABfAAAV3gAAMJAAADEHAAAxggAAMa8AADJN',
'AAAynAAAM2UAADPSAAAz/gAANF4AADSrAAA02QAANREAADVwAAA1vAAANeMAADYQAAA2dAAANrUAADbiAAA3CQAAN5wAADfaAAA4',
'lwAAOOAAADmKAAA5/gAAOiYAADpVAAA6uQAAOw4AADs7AAA7YgAAO5sAADvjAAA8CAAAPDEAADytAAA89QAAPRgAAD1DAAA9pAAA',
'PnMAAD7HAAA+8AAAP68AAEACAABAKgAAQFsAAED7AABBQwAAQXIAAEGTAABBwwAAQgIAAEIpAABCSgAAQrgAAEMAAABDJgAAQ5AA',
'AEQsAABEhgAARLQAAEWYAABF7QAARiEAAEa6AABHBQAARywAAEdZAABHxAAASBsAAEhFAABIcAAASN8AAEkfAABJSgAASXEAAEoI',
'AABKSgAASuQAAEsnAABLpwAAS/gAAEwpAABMfAAATMsAAEzzAABNJQAATYYAAE3QAABOAwAATioAAAy1dHJhawAAAFx0a2hkAAAA',
'AwAAAAAAAAAAAAAAAgAAAAAAAB9AAAAAAAAAAAAAAAABAQAAAAABAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAQAAAAAAA',
'AAAAAAAAAAAAJGVkdHMAAAAcZWxzdAAAAAAAAAABAAAfQAAABAAAAQAAAAAMLW1kaWEAAAAgbWRoZAAAAAAAAAAAAAAAAAAArEQA',
'BWYgVcQAAAAAAC1oZGxyAAAAAAAAAABzb3VuAAAAAAAAAAAAAAAAU291bmRIYW5kbGVyAAAAC9htaW5mAAAAEHNtaGQAAAAAAAAA',
'AAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAC5xzdGJsAAAAfnN0c2QAAAAAAAAAAQAAAG5tcDRhAAAAAAAA',
'AAEAAAAAAAAAAAACABAAAAAArEQAAAAAADZlc2RzAAAAAAOAgIAlAAIABICAgBdAFQAAAAAAfQAAAAg3BYCAgAUSEFblAAaAgIAB',
'AgAAABRidHJ0AAAAAAAAfQAAAAg3AAAAIHN0dHMAAAAAAAAAAgAAAVkAAAQAAAAAAQAAAiAAAAO4c3RzYwAAAAAAAABOAAAAAQAA',
'AAEAAAABAAAAAgAAAAQAAAABAAAABAAAAAMAAAABAAAABQAAAAQAAAABAAAABgAAAAMAAAABAAAABwAAAAQAAAABAAAACQAAAAMA',
'AAABAAAACgAAAAQAAAABAAAACwAAAAMAAAABAAAADAAAAAQAAAABAAAADgAAAAMAAAABAAAADwAAAAQAAAABAAAAEAAAAAMAAAAB',
'AAAAEQAAAAQAAAABAAAAEwAAAAMAAAABAAAAFAAAAAQAAAABAAAAFQAAAAMAAAABAAAAFgAAAAQAAAABAAAAFwAAAAMAAAABAAAA',
'GAAAAAQAAAABAAAAGgAAAAMAAAABAAAAGwAAAAQAAAABAAAAHAAAAAMAAAABAAAAHQAAAAQAAAABAAAAHwAAAAMAAAABAAAAIAAA',
'AAQAAAABAAAAIQAAAAMAAAABAAAAIgAAAAQAAAABAAAAJAAAAAMAAAABAAAAJQAAAAQAAAABAAAAJgAAAAMAAAABAAAAJwAAAAQA',
'AAABAAAAKAAAAAMAAAABAAAAKQAAAAQAAAABAAAAKwAAAAMAAAABAAAALAAAAAQAAAABAAAALQAAAAMAAAABAAAALgAAAAQAAAAB',
'AAAAMAAAAAMAAAABAAAAMQAAAAQAAAABAAAAMgAAAAMAAAABAAAAMwAAAAQAAAABAAAANQAAAAMAAAABAAAANgAAAAQAAAABAAAA',
'NwAAAAMAAAABAAAAOAAAAAQAAAABAAAAOQAAAAMAAAABAAAAOgAAAAQAAAABAAAAPAAAAAMAAAABAAAAPQAAAAQAAAABAAAAPgAA',
'AAMAAAABAAAAPwAAAAQAAAABAAAAQQAAAAMAAAABAAAAQgAAAAQAAAABAAAAQwAAAAMAAAABAAAARAAAAAQAAAABAAAARgAAAAMA',
'AAABAAAARwAAAAQAAAABAAAASAAAAAMAAAABAAAASQAAAAQAAAABAAAASgAAAAMAAAABAAAASwAAAAQAAAABAAAATQAAAAMAAAAB',
'AAAATgAAAAQAAAABAAAATwAAAAMAAAABAAAAUAAAAAQAAAABAAAAUgAAAAMAAAABAAAAUwAAAAQAAAABAAAAVAAAAAMAAAABAAAA',
'VQAAAAQAAAABAAAAVwAAAAMAAAABAAAAWAAAAAQAAAABAAAAWQAAAAMAAAABAAAAWgAAAAQAAAABAAAAWwAAAAMAAAABAAAAXAAA',
'AAQAAAABAAAAXgAAAAMAAAABAAAAXwAAAAsAAAABAAAFfHN0c3oAAAAAAAAAAAAAAVoAAAAXAAAABgAAAAYAAAAGAAAABgAAAAYA',
'AAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAG',
'AAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAA',
'BgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAA',
'AAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYA',
'AAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAG',
'AAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAA',
'BgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAA',
'AAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYA',
'AAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAG',
'AAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAA',
'BgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAA',
'AAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYA',
'AAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAG',
'AAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAAFwAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAA',
'BgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAA',
'AAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYA',
'AAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAG',
'AAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAABgAAAAYAAAAGAAAA',
'BgAAAAYAAAAGAAABjHN0Y28AAAAAAAAAXwAAMHkAADDvAAAxagAAMZ0AADI1AAAyigAAM00AADO6AAAz7AAANEYAADSZAAA0wQAA',
'NPkAADVeAAA1pAAANdEAADX4AAA2XAAANqMAADbKAAA29wAAN4QAADfIAAA4fwAAOMgAADl4AAA55gAAOhQAADo9AAA6oQAAOvwA',
'ADsjAAA7UAAAO4MAADvLAAA79gAAPBkAADybAAA83QAAPQYAAD0rAAA9jAAAPmEAAD6vAAA+3gAAP5cAAD/qAABAGAAAQEMAAEDp',
'AABBKwAAQVoAAEGBAABBqwAAQfAAAEIRAABCOAAAQqAAAELoAABDFAAAQ3gAAEQaAABEbgAARJwAAEWGAABF1QAARg8AAEaiAABG',
'7QAARxoAAEdBAABHsgAAR/IAAEgzAABIWAAASMcAAEkNAABJMgAASV8AAEnwAABKMgAAStIAAEsPAABLlQAAS+AAAEwRAABMagAA',
'TLMAAEzhAABNDQAATXQAAE24AABN6wAAThgAAE5CAAAAGnNncGQBAAAAcm9sbAAAAAIAAAAB//8AAAAcc2JncAAAAAByb2xsAAAA',
'AQAAAVoAAAABAAAAYnVkdGEAAABabWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAbWRpcmFwcGwAAAAAAAAAAAAAAAAtaWxzdAAAACWp',
'dG9vAAAAHWRhdGEAAAABAAAAAExhdmY2Mi4xMi4xMDIAAAAIZnJlZQAAOK5tZGF0AAACrgYF//+q3EXpvebZSLeWLNgg2SPu73gy',
'NjQgLSBjb3JlIDE2NCByMzEwOCAzMWUxOWY5IC0gSC4yNjQvTVBFRy00IEFWQyBjb2RlYyAtIENvcHlsZWZ0IDIwMDMtMjAyMyAt',
'IGh0dHA6Ly93d3cudmlkZW9sYW4ub3JnL3gyNjQuaHRtbCAtIG9wdGlvbnM6IGNhYmFjPTEgcmVmPTUgZGVibG9jaz0xOjA6MCBh',
'bmFseXNlPTB4MToweDExMSBtZT1oZXggc3VibWU9OCBwc3k9MSBwc3lfcmQ9MS4wMDowLjAwIG1peGVkX3JlZj0xIG1lX3Jhbmdl',
'PTE2IGNocm9tYV9tZT0xIHRyZWxsaXM9MiA4eDhkY3Q9MCBjcW09MCBkZWFkem9uZT0yMSwxMSBmYXN0X3Bza2lwPTEgY2hyb21h',
'X3FwX29mZnNldD0tMiB0aHJlYWRzPTYgbG9va2FoZWFkX3RocmVhZHM9MSBzbGljZWRfdGhyZWFkcz0wIG5yPTAgZGVjaW1hdGU9',
'MSBpbnRlcmxhY2VkPTAgYmx1cmF5X2NvbXBhdD0wIGNvbnN0cmFpbmVkX2ludHJhPTAgYmZyYW1lcz0zIGJfcHlyYW1pZD0yIGJf',
'YWRhcHQ9MSBiX2JpYXM9MCBkaXJlY3Q9MyB3ZWlnaHRiPTEgb3Blbl9nb3A9MCB3ZWlnaHRwPTIga2V5aW50PTI1MCBrZXlpbnRf',
'bWluPTEyIHNjZW5lY3V0PTQwIGludHJhX3JlZnJlc2g9MCByY19sb29rYWhlYWQ9NTAgcmM9Y3JmIG1idHJlZT0xIGNyZj0yNi4w',
'IHFjb21wPTAuNjAgcXBtaW49MCBxcG1heD02OSBxcHN0ZXA9NCBpcF9yYXRpbz0xLjQwIGFxPTE6MS4wMACAAAAVvmWIhAAQ//7h',
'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',
].join('')

// 诊断日志去敏（纯逻辑）：用户把日志发出来排查时不带链接/凭据/标识。
// 只保留链类型、字节、状态码、重试轨迹这类可行动信息；URL、token、
// 提取码、share/file id、长十六进制/令牌串、本地绝对路径一律抹掉。
export function sanitizeDiagText(text) {
let s = String(text == null ? '' : text)
// 快速路径：无链接/路径/邮箱/长标识特征的普通行跳过六条正则，
// 日志每行都过这里，播放/搜索期间是持续开销。
if (!/https?:|@|\/(?:Users|private|var|home)\/|token|pass_code|pwd|password|authorization|cookie|device_id|share_id|file_id|parent_id|[0-9a-f]{24,}|[A-Za-z0-9_-]{32,}/i.test(s)) return s
s = s.replace(/https?:\/\/[^\s，。；、）)]+/gi, '[链接]')
s = s.replace(/\b(token|pass_code_token|pass_code|pwd|password|authorization|cookie|device_id|share_id|file_id|parent_id)\s*[:=]\s*[^\s,，。；、&]+/gi, '$1=[已抹]')
s = s.replace(/\/(?:Users|private|var|home)\/[^\s，。；、）)]+/g, '[路径]')
s = s.replace(/\b[0-9a-f]{24,}\b/gi, '[标识]')
s = s.replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[标识]')
s = s.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[邮箱]')
return s
}
