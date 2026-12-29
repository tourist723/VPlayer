// 源库分享包离线校验：导出→导入往返不丢源。夹具全用 example 域名。
import {buildShareBundle, isShareBundle, shareBundleEntries, planShareFiles, buildBackup, parseBackup, backupCounts, mergeSiteList, mergeLivePlaylists, mergePikpakFavs, mergeByKey, mergeMusicData} from '../share.ts'
import {expandCmsSources} from '../cms.ts'
const checks=[]
const check=(name,fn)=>{try{fn();checks.push([name,true,''])}catch(e){checks.push([name,false,e.message])}}
const must=(ok,msg)=>{if(!ok)throw new Error(msg)}
check('分享包往返：CMS+v2+py 三类源不丢',()=>{
 const items=[
  {name:'示例CMS',ext:'json',body:JSON.stringify({sources:[{name:'示例CMS',type:'cms',url:'https://a.example.com/api.php/provide/vod'}]})},
  {name:'示例规则',ext:'json',body:JSON.stringify({schema:'any.website-source/v2',name:'示例规则',siteURL:'https://b.example.com'})},
  {name:'示例脚本',ext:'py',body:'class Spider:\n    pass\n'},
 ]
 const bundle=buildShareBundle(items,'2026-01-01')
 must(isShareBundle(bundle),'应识别为分享包')
 must(bundle.count===3,'count 应为 3，实际 '+bundle.count)
 const entries=shareBundleEntries(JSON.parse(JSON.stringify(bundle)))
 must(entries.length===3,'还原条目应为 3，实际 '+entries.length)
 must(entries.some(e=>e.ext==='py'&&e.body.includes('class Spider')),'py 正文丢失')
 must(entries.some(e=>e.body.includes('any.website-source/v2')),'v2 规则丢失')
 const cms=entries.find(e=>e.body.includes('"sources"'))
 must(expandCmsSources(JSON.parse(cms.body),'x').length===1,'CMS 条目应能被订阅展开识别')
})
check('空正文与无名条目被跳过',()=>{
 const bundle=buildShareBundle([{name:'',body:'x'},{name:'空',body:'  '},null],'')
 must(bundle.count===0,'count 应为 0')
})
check('非分享包返回 null',()=>{
 must(shareBundleEntries({sources:[]})===null,'普通订阅不应误判')
 must(!isShareBundle(null),'null 不应误判')
})
check('多类型源全量往返数量不变',()=>{
 const items=[]
 for(let i=0;i<8;i++)items.push({name:'CMS'+i,ext:'json',body:JSON.stringify({sources:[{name:'CMS'+i,type:'cms',url:'https://a.example.com/api.php/provide/vod'}]})})
 for(let i=0;i<4;i++)items.push({name:'规则'+i,ext:'json',body:JSON.stringify({schema:'any.website-source/v2',name:'规则'+i,siteURL:'https://b.example.com'})})
 for(let i=0;i<4;i++)items.push({name:'脚本'+i,ext:'py',body:'class Spider'+i+':\n    pass\n'})
 for(let i=0;i<4;i++)items.push({name:'脚本J'+i,ext:'js',body:'module.exports={id:'+i+'}'})
 const bundle=buildShareBundle(items,'2026-01-01')
 must(bundle.count===items.length,'打包数应为 '+items.length+'，实际 '+bundle.count)
 const entries=shareBundleEntries(JSON.parse(JSON.stringify(bundle)))
 must(entries.length===items.length,'还原数应为 '+items.length+'，实际 '+entries.length)
 must(entries.filter(e=>e.ext==='py').length===4&&entries.filter(e=>e.ext==='js').length===4,'py/js 扩展名丢失')
})
check('同名多份按源名合并计数，保留最后一份',()=>{
 const items=[
  {name:'示例站',ext:'json',body:JSON.stringify({sources:[{name:'示例站',type:'cms',url:'https://old.example.com/api.php/provide/vod'}]})},
  {name:'别的站',ext:'py',body:'class Spider:\n    pass\n'},
  {name:'示例站',ext:'json',body:JSON.stringify({sources:[{name:'示例站',type:'cms',url:'https://new.example.com/api.php/provide/vod'}]})},
  {name:'别的站 (1)',ext:'py',body:'class Spider:\n    x=1\n'},
 ]
 const bundle=buildShareBundle(items,'2026-01-01')
 must(bundle.count===2,'合并后应为 2 个源，实际 '+bundle.count)
 must(bundle.merged===2,'应注明合并 2 份，实际 '+bundle.merged)
 const entries=shareBundleEntries(JSON.parse(JSON.stringify(bundle)))
 must(entries.length===2,'还原条目应为 2，实际 '+entries.length)
 must(entries.some(e=>e.body.includes('new.example.com')),'应保留同名最后一份（导入覆盖后的那份）')
 must(!entries.some(e=>e.body.includes('old.example.com')),'旧的同名份不应再打包')
 must(entries.some(e=>e.body.includes('x=1')),'副本后缀同名应合并并保留最后一份')
})

check('分享以清单为准：目录多孤儿文件不打包',()=>{
 const index=[{file:'甲站.json',name:'甲站'},{file:'乙站.py',name:'乙站'}]
 const dir=['甲站.json','乙站.py','甲站-旧版.json','_index.json','demo.py']
 const plan=planShareFiles(index,dir,'demo.py')
 must(plan.fromIndex,'应以清单为准')
 must(plan.entries.length===2,'打包应为清单 2 源，实际 '+plan.entries.length)
 must(plan.orphans.length===1&&plan.orphans[0]==='甲站-旧版.json','孤儿应单独报出，实际 '+JSON.stringify(plan.orphans))
 const bodies={'甲站.json':JSON.stringify({sources:[{name:'甲站',type:'cms',url:'https://a.example.com/api.php/provide/vod'}]}),'乙站.py':'class Spider:\n    pass\n','甲站-旧版.json':JSON.stringify({sources:[{name:'甲站旧',type:'cms',url:'https://old.example.com/api.php/provide/vod'}]})}
 const bundle=buildShareBundle(plan.entries.map(e=>({name:e.name,ext:e.file.split('.').pop(),body:bodies[e.file]})),'2026-01-01')
 must(bundle.count===2,'分享计数应与源库一致为 2，实际 '+bundle.count)
 const fb=planShareFiles(null,dir,'demo.py')
 must(!fb.fromIndex&&fb.entries.length===3,'清单读不到应回退目录扫描 3 个，实际 '+fb.entries.length)
})

check('分享标记统一 vplayerShare，旧标记 videohubShare 仍可导入',()=>{
 const bundle=buildShareBundle([{name:'示例脚本',ext:'py',body:'class Spider:\n    pass\n'}],'2026-01-01')
 must(bundle.vplayerShare===1&&!('videohubShare' in bundle),'导出标记应为 vplayerShare')
 const legacy={videohubShare:1,sources:[],files:[{name:'旧分享源',ext:'py',body:'class Spider:\n    pass\n'}]}
 must(isShareBundle(legacy),'旧标记分享包应仍被识别')
 const entries=shareBundleEntries(legacy)
 must(entries&&entries.length===1&&entries[0].ext==='py','旧标记分享包条目还原失败')
})

check('一键备份往返：源/源链接/直播/网盘收藏不丢且剥直链',()=>{
 const b=buildBackup({sources:[{name:'甲源',ext:'py',body:'class Spider:\n    pass\n'}],
  siteFavs:[{site:'https://a.example.com',name:'甲站'}],siteImported:[{site:'https://b.example.com',name:'乙站'}],
  livePlaylists:[{name:'直播甲',source:'https://c.example.com/live.m3u',channels:[{name:'频道1',group:'央视',logo:'',lines:[{url:'https://c.example.com/1.m3u8',headers:{Cookie:'x'}}]}]}],
  liveFavs:['央视|频道1'],
  pikpakFavs:[{type:'share',title:'分享甲',shareId:'s1',parentId:'',passCode:'1234',url:'https://mypikpak.com/s/s1',web_content_link:'https://d.example.com/direct'}]},
  '2026-01-01','1.0.5')
 const back=parseBackup(JSON.parse(JSON.stringify(b)))
 must(back&&back.sources.length===1&&back.sources[0].body.includes('class Spider'),'源文件丢失')
 const c=backupCounts(back)
 must(c.siteFavs===1&&c.siteImported===1&&c.live===1&&c.liveChannels===1&&c.pikpakFavs===1,'计数不对 '+JSON.stringify(c))
 must(!JSON.stringify(back).includes('web_content_link')&&!JSON.stringify(back).includes('Cookie'),'直链/请求头不应进备份')
 must(parseBackup({sources:[]})===null,'非备份不应误判')
})
check('还原合并去重：清单/直播/网盘收藏',()=>{
 const sm=mergeSiteList([{site:'https://a.example.com',name:'甲'}],[{site:'https://a.example.com',name:'甲2'},{site:'https://b.example.com',name:'乙'}])
 must(sm.added===1&&sm.list.length===2,'源链接合并应新增 1')
 const lm=mergeLivePlaylists([{id:'x',name:'直播甲',source:'https://c.example.com/live.m3u',channels:[]}],
  [{name:'直播甲',source:'https://c.example.com/live.m3u',channels:[{name:'频道1',group:'g',logo:'',lines:[{url:'https://c.example.com/1.m3u8'}]}]},
   {name:'直播乙',source:'',channels:[]}],1000)
 must(lm.updated===1&&lm.added===1&&lm.list[0].id==='x','直播合并应更新同源并新增')
 const pm=mergePikpakFavs([{key:'share:s1/'}],[{key:'share:s1/'},{key:'video:s1/f1'}])
 must(pm.added===1&&pm.list.length===2,'网盘收藏合并应新增 1')
})



check('一键备份全模块：直播订阅/EPG/频道/收藏/追剧/历史/音乐数据往返，凭据头剥离',()=>{
 const b=buildBackup({
  livePlaylists:[{name:'直播甲',source:'https://c.example.com/live.m3u',epgUrl:'https://c.example.com/epg.xml',channels:[{id:'CCTV1',name:'频道1',group:'央视',logo:'https://c.example.com/l.png',lines:[{url:'https://c.example.com/1.m3u8',headers:{'User-Agent':'UA1',Referer:'https://c.example.com/',Cookie:'secret',Authorization:'Bearer x'}}]}]}],
  liveFavs:['央视|频道1'],
  follow:[{vodId:'v1',title:'剧甲',sourceName:'甲源',sourceFile:'甲源.py',pic:'',addedAt:1,epIndex:2,epName:'第3集',flag:'line1',seconds:30}],
  watchHistory:[{vodId:'v2',title:'剧乙',sourceName:'乙源',sourceFile:'乙源.py',epIndex:0,epName:'第1集',seconds:10,updatedAt:2}],
  searchHistory:['关键词甲'],pinnedSources:['甲源.py'],deletedSources:['旧源.py'],demoGone:true,searchScope:'all',http:{ua:'UA2',referer:'https://a.example.com/'},
  musicData:{favorites:[{source:'wy',id:'1',name:'歌甲',singer:'歌手',url:'https://d.example.com/direct.mp3'}],history:[{source:'tx',id:'2',name:'歌乙'}],playlists:[{id:'p1',name:'我的歌单',songs:[{source:'wy',id:'1',name:'歌甲'}]}],searchHistory:['歌'],quality:'flac',playMode:'random'}},
  '2026-01-01','1.1.1')
 const back=parseBackup(JSON.parse(JSON.stringify(b)))
 must(back.livePlaylists[0].source.includes('live.m3u')&&back.livePlaylists[0].epgUrl.includes('epg.xml'),'直播订阅/EPG 地址丢失')
 must(back.livePlaylists[0].channels[0].id==='CCTV1'&&back.liveFavs.length===1,'频道 id/直播收藏丢失')
 const hd=back.livePlaylists[0].channels[0].lines[0].headers
 must(hd['User-Agent']==='UA1'&&hd.Referer&&!('Cookie' in hd)&&!('Authorization' in hd),'非凭据头保留、凭据头剥离')
 must(back.follow.length===1&&back.watchHistory.length===1&&back.searchHistory[0]==='关键词甲','追剧/历史丢失')
 must(back.pinnedSources[0]==='甲源.py'&&back.demoGone===true&&back.searchScope==='all'&&back.http.ua==='UA2','置顶/偏好丢失')
 must(back.musicData.favorites.length===1&&back.musicData.playlists[0].songs.length===1&&back.musicData.quality==='flac','音乐数据丢失')
 must(!JSON.stringify(back).includes('direct.mp3')&&!JSON.stringify(back).includes('secret'),'直链/凭据不应进备份')
 const c=backupCounts(back)
 must(c.follow===1&&c.watchHistory===1&&c.musicFavs===1&&c.musicPlaylists===1,'扩展计数不对')
 const fm=mergeByKey(back.follow,back.follow,f=>f.sourceFile+'|'+f.vodId)
 must(fm.added===0&&fm.list.length===1,'追剧合并去重')
 const mm=mergeMusicData(back.musicData,back.musicData)
 must(mm.data.favorites.length===1&&mm.data.playlists.length===1&&mm.data.playlists[0].songs.length===1,'音乐数据合并去重')
 // 旧版备份（无扩展字段）仍可解析，扩展字段给空默认值
 const old=parseBackup({vplayerBackup:1,sources:[],livePlaylists:[],liveFavs:[]})
 must(old&&Array.isArray(old.follow)&&old.musicData.favorites.length===0,'旧备份兼容')
})

check('音乐源备份往返：地址+正文+去重',()=>{
 const b=buildBackup({musicSources:[
  {name:'音源甲',url:'https://example.com/a.js',enabled:true,code:'// lx'},
  {name:'音源甲副本',url:'https://example.com/a.js',code:'// dup'},
  {name:'粘贴音源',url:'',enabled:false,code:'// pasted'},
  {name:'空',url:'',code:''}]},'2026-01-01','1.0.5')
 const back=parseBackup(JSON.parse(JSON.stringify(b)))
 must(back.musicSources.length===2,'音乐源应去重留 2，实际 '+back.musicSources.length)
 must(back.musicSources[1].enabled===false&&back.musicSources[1].code==='// pasted','粘贴音源正文/停用保留')
 must(backupCounts(back).musicSources===2,'音乐源计数')
})
// 音乐源合并还原不重复：mock 宿主 Storage/FileManager 后真实走 importMusicSources，
// 同一份备份还原两次，第二次应全部跳过（此前无地址的粘贴源只比地址、次次重复）。
await (async()=>{
 const name='音乐源合并还原两次不重复（同地址/同指纹跳过，覆盖不变）'
 try{
  const files=new Map(),storage=new Map()
  globalThis.Storage={get:k=>storage.get(k),set:(k,v)=>storage.set(k,v)}
  globalThis.FileManager={documentsDirectory:'/docs',
   exists:async p=>files.has(p),createDirectory:async()=>{},
   readDirectory:async dir=>[...files.keys()].filter(p=>p.startsWith(dir+'/')).map(p=>p.slice(dir.length+1)),
   readAsString:async p=>{if(!files.has(p))throw new Error('missing '+p);return files.get(p)},
   writeAsString:async(p,c)=>{files.set(p,String(c))},
   remove:async p=>{files.delete(p)}}
  const lxCode=tag=>'// @name 音源'+tag+'\n/*'+tag+'*/ lx.on(\'request\',function(){});lx.send(\'inited\',{sources:{wy:{qualitys:[\'128k\']}}});'
  const codeA=lxCode('甲'),codeB=lxCode('乙'),codeC=lxCode('丙')
  globalThis.fetch=async()=>({ok:true,status:200,text:async()=>codeC})
  const {importMusicSources,loadMetas}=await import('../music.ts')
  const backup=[
   {name:'音源甲',url:'https://example.com/a.js',enabled:true,code:codeA},
   {name:'音源乙',url:'',enabled:false,code:codeB},
   {name:'音源丙',url:'https://example.com/c.js',enabled:true,code:''},
  ]
  const first=await importMusicSources(backup,false)
  must(first.added===3&&first.skipped===0&&first.failed===0,'首次合并应新增 3，实际 '+JSON.stringify(first))
  must(loadMetas().length===3,'首次合并后应有 3 个音源')
  must(loadMetas().some(m=>m.enabled===false),'粘贴源停用状态应保留')
  const second=await importMusicSources(backup,false)
  must(second.added===0&&second.skipped===3&&second.failed===0,'第二次合并应全跳过，实际 '+JSON.stringify(second))
  must(loadMetas().length===3,'还原两次后仍应只有 3 个音源，实际 '+loadMetas().length)
  // 同内容换地址/换空白靠指纹跳过；同地址换内容靠地址跳过。
  const variant=await importMusicSources([
   {name:'音源甲副本',url:'https://example.com/other.js',code:codeA.replace(/;/g,';\n  ')},
   {name:'音源甲新版',url:'https://example.com/a.js',code:lxCode('丁')},
  ],false)
  must(variant.added===0&&variant.skipped===2,'同指纹/同地址应跳过，实际 '+JSON.stringify(variant))
  must(loadMetas().length===3,'变体还原后仍应只有 3 个音源')
  // 只有地址的条目下载到与已有源相同正文（mock fetch 返回音源丙正文）也跳过。
  const fetched=await importMusicSources([{name:'音源丙镜像',url:'https://example.com/mirror.js',code:''}],false)
  must(fetched.added===0&&fetched.skipped===1&&loadMetas().length===3,'下载后同指纹应跳过，实际 '+JSON.stringify(fetched))
  // 覆盖还原不变：先清空再写入同一份备份，数量不翻倍；之后合并仍全跳过。
  const over=await importMusicSources(backup,true)
  must(over.added===3&&over.skipped===0&&over.failed===0,'覆盖还原应新增 3，实际 '+JSON.stringify(over))
  must(loadMetas().length===3,'覆盖还原后应有 3 个音源')
  const again=await importMusicSources(backup,false)
  must(again.added===0&&again.skipped===3&&loadMetas().length===3,'覆盖后再合并应全跳过')
  // 备份内部重复（同一粘贴源出现两次）只进一份。
  const batch=await importMusicSources([...backup,backup[1]],true)
  must(batch.added===3&&batch.skipped===1&&loadMetas().length===3,'备份内部重复应只进一份，实际 '+JSON.stringify(batch))
  checks.push([name,true,''])
 }catch(e){checks.push([name,false,e.message])}
})()
let failed=0
for(const [name,ok,err] of checks){if(ok)console.log(`PASS ${name}`);else{failed++;console.log(`FAIL ${name}  -> ${err}`)}}
console.log(`\n${checks.length-failed}/${checks.length} 通过`)
process.exit(failed?1:0)
