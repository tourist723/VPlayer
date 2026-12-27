// PikPak 缓存校验短调用：Python stat + MP4 盒子走查（下载走宿主，不占 Python；
// 这里只在下载完成后短暂调用一次，node:fs 可用时前端不会走这条）。
import { Script, Path, fetch as scriptingFetch, AbortController as ScriptingAbortController } from 'scripting'
export type Source={file:string,name:string}
export const builtIn:Source={file:'demo.py',name:'示例源'}
// 源文件根目录。默认是随包的 sources/，但 Scripting「覆盖安装」会整体替换脚本容器，
// 导入的源会连文件一起消失。所以 index.tsx 启动时会把根目录指到 App 级 Documents
// （脚本容器之外，覆盖安装不动），这里只负责按根目录拼路径。
let SRC_ROOT=''
export function setSourceDir(dir:string){SRC_ROOT=dir||''}
export function srcDir(){return SRC_ROOT||Path.join(Script.directory,'sources')}
export function sourcePath(file:string){return Path.join(srcDir(),file)}
export type ErrKind='net'|'capability'|'source'|'protocol'|'timeout'
const LABEL:Record<ErrKind,string>={net:'网络请求失败',capability:'源能力不足',source:'源执行出错',protocol:'桥协议异常',timeout:'执行超时'}
const NET_NAMES=['URLError','HTTPError','TimeoutError','ConnectionError','ConnectionResetError','SSLError','gaierror','socket']
const CAP_NAMES=['ModuleNotFoundError','ImportError']
// 首次调用源（编译 .py + 首次网络请求）给 40 秒；后续复用 Spider 实例只需 15 秒。
const TIMEOUT_FIRST=40000
const TIMEOUT_REUSE=15000
export class SourceError extends Error{
kind:ErrKind
constructor(kind:ErrKind,detail:string){super(LABEL[kind]+'：'+detail);this.kind=kind}
}
// Python 侧报错形如「异常类名: 说明」，据此把失败归到可行动的五类。
export function classify(raw:string):ErrKind{
 // 本地预算到点不是网络失败：它是「这批没跑完」，换出口/重跑都改变不了预算本身。
if(/单源预算/.test(String(raw??'')))return 'timeout'
const name=String(raw??'').split(':')[0].trim()
if(NET_NAMES.indexOf(name)>=0)return 'net'
if(CAP_NAMES.indexOf(name)>=0)return 'capability'
if(raw)return 'source'
return 'protocol'
}
export type CallResult={data:any,logs:string}
// 记录每个源是否已被调用过（首次需编译 .py，给更长超时）。
const calledSources=new Set<string>()
// 统一的网络配置：请求头 + 代理（三态：auto/direct/proxy）。
type HttpCfg={ua?:string,referer?:string,proxyUrl?:string,proxyMode?:string,proxyPerSource?:Record<string,any>}
function httpCfg():{ua:string,referer:string,proxyUrl:string,proxyMode:string,proxyPerSource:Record<string,any>,policyPath:string}{
const c=Storage.get<HttpCfg>('http')??{}
 // 按站点记忆直连/代理的策略文件：放 App 根目录持久存档旁，不进 iCloud。
let policyPath=''
 // Set-Cookie 不能合并成一行，单独拆行，保留每条 cookie 的原样。
try{
const docs=String((FileManager as any).documentsDirectory??'')
if(docs)policyPath=Path.join(docs,'VPlayer','net_policy.json')
}catch(e){}
return {ua:c.ua??'',referer:c.referer??'',proxyUrl:c.proxyUrl??'',proxyMode:c.proxyMode??'auto',proxyPerSource:c.proxyPerSource??{},policyPath}
}
export function httpHeaders():{ua:string,referer:string}{
const c=httpCfg()
return {ua:c.ua,referer:c.referer}
}
// 宿主原生 fetch：优先 scripting 导出的 fetch/AbortController（URLSession
// 浏览器级 TLS 指纹）；宿主没有时回退 globalThis.fetch（离线 Node 测试靠
// 这条）。不可用返回 null，失败抛错。
const DEFAULT_UA='Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
function hostFetch():any{
try{if(typeof scriptingFetch==='function')return scriptingFetch}catch(e){}
const f=(globalThis as any).fetch
return typeof f==='function'?f:null
}
function hostAbortController():any{
try{if(typeof ScriptingAbortController==='function')return ScriptingAbortController}catch(e){}
const AC=(globalThis as any).AbortController
return typeof AC==='function'?AC:null
}
function collectHeaders(resp:any):Record<string,string[]>{
const hdrs:Record<string,string[]>={}
 // 我们自己发的抓取（订阅/合集等）优先原生 fetch；失败或 HTTP 错误
 // 回退 Python 通道（那边有重试/部分内容抢救/出口策略）。
try{
resp.headers?.forEach?.((v:string,k:string)=>{const key=String(k).toLowerCase();(hdrs[key]=hdrs[key]||[]).push(String(v))})
}catch(e){}
try{
const cookies=resp.headers?.getSetCookie?.()
if(Array.isArray(cookies)&&cookies.length)hdrs['set-cookie']=cookies.map(String)
}catch(e){}
return hdrs
}
// 原生 fetch 的请求/响应形态与小工具：CMS 单源通道与自有抓取
// （fetchUrl/fetchMany/播放预热）共用。
export type RawResponse={status:number,url:string,headers:Record<string,string[]>,bodyText:string,bodyBytes:Uint8Array,durationMs?:number}
export type RawRequest={url:string,method:string,headers:Record<string,string>,body:Uint8Array|null,timeoutMs:number}
// 宿主没有 TextDecoder 的保证，手写 UTF-8 解码；非法序列以 � 占位不抛错。
function utf8Decode(bytes:Uint8Array):string{
let out='',i=0
while(i<bytes.length){
const b=bytes[i]
let c=0,n=0
if(b<0x80){c=b;n=1}
else if((b&0xe0)===0xc0){c=b&0x1f;n=2}
else if((b&0xf0)===0xe0){c=b&0x0f;n=3}
else if((b&0xf8)===0xf0){c=b&0x07;n=4}
else{out+='�';i++;continue}
if(i+n>bytes.length){out+='�';break}
let ok=true
for(let k=1;k<n;k++){
const cb=bytes[i+k]
if((cb&0xc0)!==0x80){ok=false;break}
c=(c<<6)|(cb&0x3f)
}
if(!ok){out+='�';i++;continue}
out+=(c>0x10ffff||(c>=0xd800&&c<=0xdfff))?'�':String.fromCodePoint(c)
i+=n
}
return out
}
// 宿主没有 URL 类，手写拆解（只取重定向需要的 scheme/host/port/path）。
function parseUrl(raw:string):{scheme:string,hostname:string,port:string,path:string,query:string,host:string}{
const m=String(raw??'').trim().match(/^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/([^/?#]*)([^?#]*)(?:\?([^#]*))?/)
if(!m)return {scheme:'',hostname:'',port:'',path:'/',query:'',host:''}
let authority=m[2]
const at=authority.lastIndexOf('@')
if(at>=0)authority=authority.slice(at+1)
let hostname=authority,port=''
const colon=authority.lastIndexOf(':')
if(colon>0&&/^\d+$/.test(authority.slice(colon+1))){hostname=authority.slice(0,colon);port=authority.slice(colon+1)}
const host=hostname.toLowerCase()
return {scheme:m[1].toLowerCase(),hostname:host,port,path:m[3]||'/',query:m[4]||'',host:host+(port?':'+port:'')}
}
// 重定向 Location 可能是相对地址：按当前 URL 补全（含 . / .. 段归一）。
function resolveUrl(base:string,rel:string):string{
const r=String(rel??'').trim()
if(!r)return base
if(/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(r))return r
const b=parseUrl(base)
if(!b.scheme||!b.hostname)return r
const origin=b.scheme+'://'+b.hostname+(b.port?':'+b.port:'')
if(r.startsWith('//'))return b.scheme+':'+r
if(r.startsWith('/'))return origin+r
if(r.startsWith('?'))return origin+b.path+r
if(r.startsWith('#'))return origin+b.path+(b.query?'?'+b.query:'')+r
const dir=b.path.slice(0,b.path.lastIndexOf('/')+1)
const out:string[]=[]
for(const p of (dir+r).split('/')){
if(p==='.')continue
if(p==='..'){out.pop();continue}
out.push(p)
}
return origin+out.join('/')
}
export async function nativeFetchRaw(req:RawRequest):Promise<RawResponse|null>{
const nativeFetch=hostFetch()
if(!nativeFetch)return null
const timeoutMs=Math.min(Math.max(req.timeoutMs||20000,1000),60000)
const t0=Date.now()
let url=req.url
let method=(req.method||'GET').toUpperCase()
let body:any=req.body??undefined
const headers:Record<string,string>={...(req.headers||{})}
if(!Object.keys(headers).some(k=>k.toLowerCase()==='user-agent'))headers['User-Agent']=DEFAULT_UA
 // 手动逐跳重定向：跨站剥 Authorization/Cookie、301/302/303 非 GET
 // 降级 GET、最多 5 跳。
for(let hop=0;;hop++){
let timer:any=null;let signal:any=undefined
try{
const AC=hostAbortController()
if(AC){const ac=new AC();signal=ac.signal;timer=setTimeout(()=>{try{ac.abort()}catch(e){}},timeoutMs)}
}catch(e){}
let resp:any
try{
resp=await nativeFetch(url,{method,headers,body,signal,redirect:'manual'})
}finally{if(timer!==null)clearTimeout(timer)}
const status=Number(resp.status)||0
const location=(()=>{try{return resp.headers?.get?.('location')||resp.headers?.get?.('Location')||''}catch(e){return ''}})()
const isRedirect=[301,302,303,307,308].includes(status)&&!!location
if(!isRedirect){
const bodyBytes=new Uint8Array(await resp.arrayBuffer())
return {status,url:String(resp.url??url),headers:collectHeaders(resp),
bodyText:utf8Decode(bodyBytes),bodyBytes,durationMs:Date.now()-t0}
}
if(hop>=5)throw new Error('重定向次数过多（超过 5 跳）')
const next=resolveUrl(url,String(location))
const crossSite=parseUrl(next).host!==parseUrl(url).host
if(crossSite){
for(const k of Object.keys(headers)){
if(k.toLowerCase()==='authorization'||k.toLowerCase()==='cookie')delete headers[k]
}
}
if(status===303||((status===301||status===302)&&method!=='GET'&&method!=='HEAD')){
method='GET';body=undefined
for(const k of Object.keys(headers)){
if(k.toLowerCase()==='content-type'||k.toLowerCase()==='content-length')delete headers[k]
}
}
url=next
}
}
export function nativeFetchAvailable():boolean{
return !!hostFetch()
}
// 独立的 URL 抓取（不加载源文件，用于订阅列表抓取）。
// timeoutMs 默认 20s；展开阶段传小超时（5s），避免某个坏 URL 拖死整个抓取。
export async function fetchUrl(url:string,timeoutMs=20000):Promise<string>{
try{
const native=await nativeFetchRaw({url,method:'GET',headers:{},body:null,timeoutMs})
if(native&&native.status>=200&&native.status<400)return native.bodyText
}catch(e){}
const payload=JSON.stringify({allowDirs:[srcDir()],sourcePath:'',operation:'fetchUrl',args:[url],timeout:Math.round(timeoutMs/1000),http:httpCfg()})
 // 双保险：Shell 自己的 timeout 负责杀；这里再压一层 Promise 竞速，
 // 万一宿主没兑现 timeout（或命令卡在队列里），界面也不会一直转圈。
let timer:any=null
const guard=new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new SourceError('timeout','URL 抓取超过 '+String(Math.round(timeoutMs/1000))+' 秒')),timeoutMs)})
let r:any
try{r=await Promise.race([Python.runFile(Path.join(Script.directory,'runtime.py'),{queryParameters:{payload}}),guard])}finally{if(timer!==null)clearTimeout(timer)}
const line=(r.output as string).split('\n').find(l=>l.indexOf('VH_RESULT=')>=0)
if(!line)throw new SourceError('protocol','URL 抓取无返回：'+r.output.slice(-500))
let out:any
try{out=JSON.parse(line.slice(line.indexOf('VH_RESULT=')+10))}catch(e){throw new SourceError('protocol','结果行无法解析：'+String(e))}
if(!out||out.ok!==true)throw new SourceError(classify(String(out?.error??'')),String(out?.error??'未知错误'))
return out.data?.text??''
}
// 批量抓取：一次 Python 进程内并发拉多个 URL（展开几百个订阅时逐个起进程会慢到分钟级）。
// 返回与 urls 等长的数组，失败位置为 null（不抛错，调用方自行跳过）。
export async function fetchMany(urls:string[],timeoutMs=12000,concurrency=12):Promise<Array<string|null>>{
 // 原生并发抓取优先（并发数/单条超时与 Python 批量同口径）；失败项再走
 // Python 批量回退，结果按原序号合并。整体截止与 Python 通道一致。
if(nativeFetchAvailable()&&urls.length){
const out:Array<string|null>=urls.map(()=>null)
const deadline=Date.now()+Math.max(30000,urls.length*300)
let next=0
const worker=async()=>{
while(next<urls.length){
const i=next++
if(Date.now()>deadline)return
try{
const native=await nativeFetchRaw({url:urls[i],method:'GET',headers:{},body:null,timeoutMs})
if(native&&native.status>=200&&native.status<400)out[i]=native.bodyText
}catch(e){}
}
}
await Promise.all(Array.from({length:Math.min(Math.max(1,concurrency),urls.length)},()=>worker()))
const failed=urls.map((u,i)=>out[i]===null?i:-1).filter(i=>i>=0)
if(!failed.length)return out
try{
const rest=await fetchManyPython(failed.map(i=>urls[i]),timeoutMs,concurrency)
failed.forEach((idx,k)=>{out[idx]=rest[k]??null})
}catch(e){}
return out
}
return fetchManyPython(urls,timeoutMs,concurrency)
}
async function fetchManyPython(urls:string[],timeoutMs=12000,concurrency=12):Promise<Array<string|null>>{
const payload=JSON.stringify({allowDirs:[srcDir()],sourcePath:'',operation:'fetchMany',args:[urls],timeout:Math.round(timeoutMs/1000),concurrency,http:httpCfg()})
const TIMEOUT=Math.max(30000,urls.length*300)
let timer:any=null
const guard=new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new SourceError('timeout','批量抓取超过 '+String(Math.round(TIMEOUT/1000))+' 秒')),TIMEOUT)})
let r:any
try{r=await Promise.race([Python.runFile(Path.join(Script.directory,'runtime.py'),{queryParameters:{payload}}),guard])}finally{if(timer!==null)clearTimeout(timer)}
const line=(r.output as string).split('\n').find(l=>l.indexOf('VH_RESULT=')>=0)
if(!line)throw new SourceError('protocol','批量抓取无返回：'+r.output.slice(-500))
let out:any
try{out=JSON.parse(line.slice(line.indexOf('VH_RESULT=')+10))}catch(e){throw new SourceError('protocol','结果行无法解析：'+String(e))}
if(!out||out.ok!==true)throw new SourceError(classify(String(out?.error??'')),String(out?.error??'未知错误'))
const texts=out.data?.texts
return Array.isArray(texts)?texts:[]
}
// 批量搜索：一次 Python 进程内加载多源并并发 search，避免每源各起一次进程冷启动。
// 返回与 sourcePaths 等长的结果数组；单项失败以 {ok:false} 表示，不影响其它源。
// ===== 执行通道 =====
// 内嵌解释器（Python.runFile）是**跨调用存活**的：预算到点只是让主线程不再等，
// 卡在 socket / DNS 上的守护线程还活着。真机实测：第 3 批结束后仍有 18 个
// 线程没退出，随后几批建线程抢不到 iOS 的名额，整批顶到预算只通个位数。
// 而 Shell.run 的 timeout 是**真的杀进程**，ios_system 又自带 python 命令 ——
// 所以全源搜索改走「每批一个 python 子进程」：线程、内存、超时全随进程回收。
export type Channel='shell'|'host'
let _chan:Channel|null=null   // null = 还没试过；shell 失败一次就固定用 host
let _lastChan:Channel='host'
export function lastSearchChannel():Channel{return _lastChan}
// 上一批的耗时构成：{ n, threads:{want,got,fail}, startMs, loadS, spanMs, slow[], bad[], ok }
let _lastStats:any=null
export function lastBatchStats():any{return _lastStats}
function shellApi():any{
try{return (globalThis as any).Shell??null}catch(e){return null}
}
function fileApi():any{
try{return (globalThis as any).FileManager??null}catch(e){return null}
}
// Shell.run 的 queryParameters 会通过 env 传给子进程，而宿主会把**上一次** Python
// 调用留下的 SCRIPTING_QUERY_PARAMETERS 也带进来：真机上搜索子进程因此读到自检
// （checked,bad,roots）或抓取（text）的 payload，整批 0 通。参数改走独立文件。
let _reqSeq=0
async function runViaShell(payload:string,budgetSec:number,nonce:string):Promise<{out:string}|{killed:true}|null>{
const shell=shellApi()
if(!shell||typeof shell.run!=='function')return null
const script=Path.join(Script.directory,'runtime.py')
 // 把这次的请求写成独立文件，命令行 --req= 传入；Python 读完就删。
 // 即使宿主把旧 payload 塞进环境变量，子进程也只认这个文件。
const fm=fileApi()
let reqFile=''
let command='python "'+script+'"'
if(fm&&typeof fm.writeAsString==='function'){
  // 请求文件也别写进脚本容器（iCloud 项下）：写在存档目录的上一级
  // （App 根目录 Documents/VPlayer），避免往 iCloud 里 churn 临时文件。
const reqDir=SRC_ROOT?SRC_ROOT.replace(/\/[^/]+$/,''):Script.directory
reqFile=Path.join(reqDir,'.vh_req_'+nonce+'.json')
try{await fm.writeAsString(reqFile,payload);command='python "'+script+'" --req="'+reqFile+'"'}
catch(e){reqFile=''}
}
 // 比 Python 侧自己的截止再宽 10 秒：正常情况下进程会自己按预算返回，
 // 这里的 timeout 只是「真卡死了」的兜底 —— 到点由 Shell 直接杀掉。
const sec=Math.max(20,Math.round(budgetSec)+10)
let timer:any=null
const guard=new Promise<{killed:true}>((resolve)=>{timer=setTimeout(()=>resolve({killed:true}),(sec+6)*1000)})
try{
const r:any=await Promise.race([
shell.run(command,{cwd:Script.directory,queryParameters:{payload},timeout:sec}),
guard,
])
if(r&&r.timedOut)return {killed:true}
if(r&&(r as any).killed)return {killed:true}
const out=String(r?.output??'')
  // 只有真的吐出 VH_RESULT 才算这条通道可用；否则（没装 python / 导入失败）
  // 交给内嵌解释器，绝不让一次通道切换把整次搜索变成 0 条。
return out.indexOf('VH_RESULT=')>=0?{out}:null
}catch(e){return null}finally{
if(timer!==null)clearTimeout(timer)
if(reqFile){try{await fm.remove(reqFile)}catch(e){}}
}
}
async function runViaHost(payload:string,budgetSec:number):Promise<string>{
const TIMEOUT=budgetSec?Math.max(30000,Math.round(budgetSec*1000)+12000):60000
let timer:any=null
const guard=new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new SourceError('timeout','批量搜索超过 '+String(Math.round(TIMEOUT/1000))+' 秒')),TIMEOUT)})
try{
const r:any=await Promise.race([Python.runFile(Path.join(Script.directory,'runtime.py'),{queryParameters:{payload}}),guard])
return String(r?.output??'')
}finally{if(timer!==null)clearTimeout(timer)}
}
// http 可选：全源搜索第一轮直连失败后，用 {proxyMode:'proxy'} 覆盖再搜一轮。
// live 可选：流式通道的短名。给了就让 Python 每完成一个源就把结果追加到
// .vh_live_<live>.jsonl，前端在等待期间轮询它，先把已完成的源画出来。
export async function searchMany(sourcePaths:string[],key:string,concurrency=6,http?:HttpCfg,budgetSec?:number,live?:string):Promise<Array<{ok:boolean;data?:any;error?:string}>>{
 // budgetSec：这一批在 Python 侧的硬截止（秒）。给了就按它设桥超时，
 // 免得「Python 已经按预算返回了，桥还在这儿多等几十秒」。
 // nonce：每一批唯一。Python 原样带回，只有「nonce 对得上 + 有 results」才算这批的结果。
const nonce=String(Date.now())+'_'+(++_reqSeq)
const payload=JSON.stringify({allowDirs:[srcDir()],sourcePath:'',operation:'searchMany',args:[sourcePaths,key],concurrency,budget:budgetSec??0,live:live??'',http:{...httpCfg(),...(http??{})},nonce})
const parse=(text:string):any=>{
const line=text.split('\n').find(l=>l.indexOf('VH_RESULT=')>=0)
if(!line)throw new SourceError('protocol','批量搜索未返回结果：'+text.slice(-500))
let o:any
try{o=JSON.parse(line.slice(line.indexOf('VH_RESULT=')+10))}catch(e){throw new SourceError('protocol','批量搜索结果无法解析：'+String(e))}
if(!o||o.ok!==true)throw new SourceError(classify(String(o?.error??'')),String(o?.error??'批量搜索失败'))
return o
}
const trustworthy=(o:any)=>!!o&&o.nonce===nonce&&Array.isArray(o.data?.results)
let output=''
if(_chan!=='host'){
const viaShell=await runViaShell(payload,budgetSec??30,nonce)
if(viaShell&&'killed' in viaShell){
   // 子进程被 Shell 杀掉：这条通道本身是通的（它跑起来了），只是这批真卡死了。
   // 不再回退内嵌解释器 —— 那等于让用户白等两倍时间。
_chan='shell';_lastChan='shell'
throw new SourceError('timeout','子进程超过 '+String(budgetSec??30)+' 秒被结束')
}
if(viaShell&&'out' in viaShell){_chan='shell';output=viaShell.out;_lastChan='shell'}
else{_chan='host';_lastChan='host'}
}
if(_chan==='host'&&!output){output=await runViaHost(payload,budgetSec??30);_lastChan='host'}
let out=parse(output)
 // 拿回来的如果不是这批搜索的结果，**绝不能**把它摊成「每个源都失败」：
 // 本轮都栽在这里 —— 子进程读到上一次调用的 payload（自检的
 // checked,bad,roots、抓取的 text），整批被记成失败，两轮后整个源库不可搜。
 // 先就地把这一批改走内嵌解释器重跑；仍对不上才抛协议错误，源标记一个都不动。
if(!trustworthy(out)){
output=await runViaHost(payload,budgetSec??30)
_lastChan='host'
out=parse(output)
}
if(!trustworthy(out)){
const keys=out.data&&typeof out.data==='object'?Object.keys(out.data).join(','):'无 data'
throw new SourceError('protocol','批量搜索返回里没有 results（通道 '+(lastSearchChannel()||'未知')+'，返回字段 '+keys+'）')
}
 // 这一批的耗时构成（起线程 / 加载合计 / 最慢几个源）：真机上一批固定 10s、
 // 并发翻倍也不变，靠这几个数才能分清是加载慢、起线程慢，还是网络尾延迟。
_lastStats=out.data?.stats??null
return out.data.results
}
// 源文件自检：让 Python 侧逐个确认「路径在白名单里 + 文件存在 + 能打开」。
// 覆盖安装、换目录后最容易被忽略的就是这一层，报错却只显示「全部源失败」。
export async function checkSources(paths:string[]):Promise<{checked:number,bad:Array<{path:string,reason:string}>,roots:string[]}>{
const payload=JSON.stringify({allowDirs:[srcDir()],sourcePath:'',operation:'checkSources',args:[paths],http:httpCfg()})
let r:any
try{r=await Python.runFile(Path.join(Script.directory,'runtime.py'),{queryParameters:{payload}})}catch(e){throw new SourceError('protocol','自检失败：'+String(e))}
const line=(r.output as string).split('\n').find(l=>l.indexOf('VH_RESULT=')>=0)
if(!line)throw new SourceError('protocol','自检未返回结果：'+r.output.slice(-300))
const out=JSON.parse(line.slice(line.indexOf('VH_RESULT=')+10))
if(!out||out.ok!==true)throw new SourceError(classify(String(out?.error??'')),String(out?.error??'自检失败'))
return out.data
}
// 线程盘点：解释器跨 runFile 存活，上一批的守护线程可能还卡在 socket 上。
// 下一批建线程前先问一下还剩几个，前端据此决定等多久（iOS 的线程名额是硬上限）。
export async function threadStats():Promise<{active:number,search:number,names:string[]}>{
const payload=JSON.stringify({allowDirs:[srcDir()],sourcePath:'',operation:'threadStats',args:[],http:httpCfg()})
const TIMEOUT=10000
let timer:any=null
const guard=new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new SourceError('timeout','线程盘点超过 10 秒')),TIMEOUT)})
let r:any
try{r=await Promise.race([Python.runFile(Path.join(Script.directory,'runtime.py'),{queryParameters:{payload}}),guard])}finally{if(timer!==null)clearTimeout(timer)}
const line=(r.output as string).split('\n').find(l=>l.indexOf('VH_RESULT=')>=0)
if(!line)throw new SourceError('protocol','线程盘点无返回：'+String(r.output??'').slice(-200))
const out=JSON.parse(line.slice(line.indexOf('VH_RESULT=')+10))
if(!out||out.ok!==true)throw new SourceError(classify(String(out?.error??'')),String(out?.error??'线程盘点失败'))
return out.data
}
// 流式通道自检：让 Python 往指定文件写两条阶段标记就返回，不做任何搜索。
// 用来在真机上区分两件事：① 文件通道（Python 写 / 前端读）到底通不通；
// ② 通了的话，之前「整批 40s 通 0」就不是写盘引起的。
export async function liveProbe(path:string):Promise<{path?:string,written?:boolean,error?:string}>{
const payload=JSON.stringify({allowDirs:[srcDir()],sourcePath:'',operation:'liveProbe',args:[],live:path,http:httpCfg()})
const TIMEOUT=12000
let timer:any=null
const guard=new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new SourceError('timeout','流式自检超过 12 秒')),TIMEOUT)})
let r:any
try{r=await Promise.race([Python.runFile(Path.join(Script.directory,'runtime.py'),{queryParameters:{payload}}),guard])}finally{if(timer!==null)clearTimeout(timer)}
const line=(r.output as string).split('\n').find(l=>l.indexOf('VH_RESULT=')>=0)
if(!line)throw new SourceError('protocol','流式自检无返回：'+String(r.output??'').slice(-300))
const out=JSON.parse(line.slice(line.indexOf('VH_RESULT=')+10))
if(!out||out.ok!==true)throw new SourceError(classify(String(out?.error??'')),String(out?.error??'流式自检失败'))
return out.data
}
export async function verifyCacheFile(path:string,allowDir:string):Promise<{size:number,headHex:string,hasMoov:boolean,hasFtyp:boolean,duration?:number,codecs?:string[],tracks?:any[],container?:string}>{
const payload=JSON.stringify({allowDirs:[srcDir(),allowDir],sourcePath:'',operation:'verifyCacheFile',args:[path],http:httpCfg()})
const TIMEOUT=15000
let timer:any=null
const guard=new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new SourceError('timeout','缓存校验超时')),TIMEOUT)})
let r:any
try{r=await Promise.race([Python.runFile(Path.join(Script.directory,'runtime.py'),{queryParameters:{payload}}),guard])}finally{if(timer!==null)clearTimeout(timer)}
const line=(r?.output??'').split('\n').find((l:string)=>l.indexOf('VH_RESULT=')>=0)
if(!line)throw new SourceError('protocol','缓存校验无返回')
const out=JSON.parse(line.slice(line.indexOf('VH_RESULT=')+10))
if(!out||out.ok!==true)throw new SourceError(classify(String(out?.error??'')),String(out?.error??'缓存校验失败'))
return out.data
}
export async function remuxTsCache(path:string,allowDir:string):Promise<{ok:boolean,path?:string,size?:number,duration?:number,codecs?:string[],width?:number,height?:number,videoFrames?:number,videoDuration?:number,audioDuration?:number,error?:string}>{
const payload=JSON.stringify({allowDirs:[srcDir(),allowDir],sourcePath:'',operation:'remuxTsCache',args:[path],http:httpCfg()})
const TIMEOUT=180000
let timer:any=null
const guard=new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new SourceError('timeout','TS 换封装超时')),TIMEOUT)})
let r:any
try{r=await Promise.race([Python.runFile(Path.join(Script.directory,'runtime.py'),{queryParameters:{payload}}),guard])}finally{if(timer!==null)clearTimeout(timer)}
const line=(r?.output??'').split('\n').find((l:string)=>l.indexOf('VH_RESULT=')>=0)
if(!line)throw new SourceError('protocol','TS 换封装无返回')
const out=JSON.parse(line.slice(line.indexOf('VH_RESULT=')+10))
if(!out||out.ok!==true)throw new SourceError(classify(String(out?.error??'')),String(out?.error??'TS 换封装失败'))
return out.data
}
export async function repairMp4Seek(path:string,allowDir:string):Promise<{ok:boolean,size?:number,error?:string}>{
const payload=JSON.stringify({allowDirs:[srcDir(),allowDir],sourcePath:'',operation:'repairMp4Seek',args:[path],http:httpCfg()})
const TIMEOUT=180000
let timer:any=null
const guard=new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new SourceError('timeout','seek 修复超时')),TIMEOUT)})
let r:any
try{r=await Promise.race([Python.runFile(Path.join(Script.directory,'runtime.py'),{queryParameters:{payload}}),guard])}finally{if(timer!==null)clearTimeout(timer)}
const line=(r?.output??'').split('\n').find((l:string)=>l.indexOf('VH_RESULT=')>=0)
if(!line)throw new SourceError('protocol','seek 修复无返回')
const out=JSON.parse(line.slice(line.indexOf('VH_RESULT=')+10))
if(!out||out.ok!==true)throw new SourceError(classify(String(out?.error??'')),String(out?.error??'seek 修复失败'))
return out.data
}
export async function call(source:Source,operation:string,args:any[]=[]):Promise<CallResult>{
const payload=JSON.stringify({allowDirs:[srcDir()],sourcePath:sourcePath(source.file),operation,args,http:httpCfg()})
const isFirst=!calledSources.has(source.file)
const TIMEOUT=isFirst?TIMEOUT_FIRST:TIMEOUT_REUSE
 // 拿回来没有 VH_RESULT 行时（真机日志里见过：输出里只剩播放器的
 // 「duration changed: 1433.799」这类控制台噪声），说明这次 run 没能正常跑完。
 // 这类失败通常**瞬间**返回，不是真超时，所以立刻重跑一次；已经等满预算的不重试。
let line:string|undefined
let r:any
const t0=Date.now()
for(let attempt=0;attempt<2;attempt++){
const left=TIMEOUT-(Date.now()-t0)
if(left<=1000)break
let timer:any=null
  // Python 侧已有 socket 超时；这里再兜一层，避免某个源把主线程拖死。
const guard=new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new SourceError('timeout','Python 超过 '+String(Math.round(left/1000))+' 秒未返回')),left)})
try{r=await Promise.race([Python.runFile(Path.join(Script.directory,'runtime.py'),{queryParameters:{payload}}),guard])}finally{if(timer!==null)clearTimeout(timer)}
line=(r?.output??'').split('\n').find((l:string)=>l.indexOf('VH_RESULT=')>=0)
if(line)break
if(Date.now()-t0>3000)break
await new Promise(res=>setTimeout(res,200))
}
if(!line){
const raw=String(r?.output??'')
throw new SourceError('protocol','Python 未返回结果（'+String((raw??'').length)+' 字节输出）：'+String(raw??'').slice(-300))
}
let out:any
try{out=JSON.parse(line.slice(line.indexOf('VH_RESULT=')+10))}catch(e){throw new SourceError('protocol','结果行无法解析：'+String(e))}
if(!out||out.ok!==true)throw new SourceError(classify(String(out?.error??'')),String(out?.error??'未知错误'))
calledSources.add(source.file)
 // Scripting 的 Python 桥返回的对象可能被运行时冻结（readonly），
 // JS 层对嵌套结构赋值会抛「Attempted to assign to readonly property」。
 // 在 bridge 层就深拷贝成普通 JS 对象。
let data:any
try{data=JSON.parse(JSON.stringify(out.data))}catch(e){data=out.data}
return {data,logs:typeof out.logs==='string'?out.logs:''}
}
export async function importSource():Promise<Source|null>{
const s=await importSources()
return s[0]??null
}
// 批量导入：允许多选 .py / .js / .json 源与 .m3u / .m3u8 / .txt 直播源，
// 只读取文件内容，不写盘也不改源列表；直播文件由调用方分流到直播库。
// 落盘与去重统一交给调用方（index.tsx 的 saveSources），这样同一个源重复导入
// 时能识别出「已存在」并覆盖原条目，而不是每次都往源库里再塞一条。
export type ImportedFile={name:string,body:string}
export async function importSources(onProgress?:(done:number,total:number,name:string)=>void):Promise<ImportedFile[]>{
const paths=await DocumentPicker.pickFiles({allowsMultipleSelection:true})
const valid=paths.filter(p=>{
const lower=p.toLowerCase()
// 无扩展名也放行：转发文件常丢扩展名，内容形态由调用方 textShape 分类。
return /\.(py|js|json|m3u8?|txt)$/.test(lower)||!/\.[a-z0-9]{1,8}$/.test(lower.split('/').pop()??'')
})
if(!valid.length)return []
const out:ImportedFile[]=[]
for(let i=0;i<valid.length;i++){
const p=valid[i]
const origName=p.split('/').pop()??''
try{
const code=await FileManager.readAsString(p)
if(code&&code.trim())out.push({name:origName||p,body:code})
}catch(e){}
onProgress?.(i+1,valid.length,origName||p)
}
return out
}
