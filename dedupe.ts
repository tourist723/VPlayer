// 源库去重：导入几百个订阅时，同一份源会被反复导入（同一部剧常挂着好几个
// 一模一样的条目、或者用户把同一个订阅点了几次「抓取」）。重复条目会让源库列表
// 变长、全源搜索把同一个源搜 N 遍（时间成倍增加），结果里也会出现重复卡片。
//
// 判定规则（从强到弱）：
//   1. 内容指纹相同 → 一定是同一份源，跳过（或覆盖，内容相同没有区别）。
//   2. 名称归一后相同、内容不同 → 同一个源的新版本，覆盖原文件而不是新增一条。
//   3. 名称不同、内容也不同 → 新源。
// 名称归一：去扩展名、去空白、去「(xxx)」「【xxx】」这类后缀、小写，这样
// 「示例影院」「示例影院.json」「示例影院 (1)」都会归一到同一个键。
export type ExistingSource={file:string,name:string}
export type IncomingSource={name:string,body:string}
export type DedupeAction='add'|'replace'|'skip'
export type DedupePlan={action:DedupeAction;name:string;body:string;file?:string}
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
 const seenFp=new Set<string>()
 const seenName=new Set<string>()
 const plans:DedupePlan[]=[]
 for(const s of incoming){
  const body=String(s.body??'')
  if(!body)continue
  const name=String(s.name??'').trim()
  const key=normName(name)
  const fp=fingerprint(body)
  // 同一次导入里出现两遍（比如两个订阅都列举了同一个源）：只写一次。
  if(seenFp.has(fp)||(key&&seenName.has(key))){
   plans.push({action:'skip',name,body})
   continue
  }
  seenFp.add(fp)
  if(key)seenName.add(key)
  const hit=key?byName.get(key):undefined
  if(!hit){
   plans.push({action:'add',name,body})
   continue
  }
  let oldFp=''
  if(fpOf){
   try{oldFp=fingerprint(await fpOf(hit.file))}catch(e){oldFp=''}
  }
  // 读不到旧文件（文件被删/损坏）时当作「要更新」，覆盖到同名条目上，
  // 这样不会因为一次读失败又新增一条重复。
  if(oldFp&&oldFp===fp)plans.push({action:'skip',name,body,file:hit.file})
  else plans.push({action:'replace',name,body,file:hit.file})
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

export function emptyStats():DedupeStats{return {added:0,updated:0,skipped:0}}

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
