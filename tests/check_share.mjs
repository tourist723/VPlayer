// 视频备份离线校验：导出→导入往返不丢源。夹具全用 example 域名。
import {buildVideoBackup, isVideoBackup, videoBackupEntries, planVideoBackupFiles, buildBackup, buildModuleBackup, parseBackup, backupCounts, mergeSiteList, mergeLivePlaylists, mergePikpakFavs, mergeByKey, mergeMusicData, remapBackupSourceRefs, BACKUP_VERSION, fingerprint, livePlaylistIdentity, liveFavKey, parseLiveFavKey, isLiveFav, migrateLiveFavs, mergeLiveFavs, toggleLiveFav, validateRestoreBackup, planRestore, snapshotRestoreState, rollbackRestorePlan, registerVpShutdown, runVpShutdown, sanitizeDiagText} from '../share.ts'
import {expandCmsSources} from '../cms.ts'
const checks=[]
const check=(name,fn)=>{try{fn();checks.push([name,true,''])}catch(e){checks.push([name,false,e.message])}}
const must=(ok,msg)=>{if(!ok)throw new Error(msg)}
check('视频备份往返：CMS+v2+py 三类源不丢',()=>{
 const items=[
  {name:'示例CMS',ext:'json',body:JSON.stringify({sources:[{name:'示例CMS',type:'cms',url:'https://a.example.com/api.php/provide/vod'}]})},
  {name:'示例规则',ext:'json',body:JSON.stringify({schema:'any.website-source/v2',name:'示例规则',siteURL:'https://b.example.com'})},
  {name:'示例脚本',ext:'py',body:'class Spider:\n    pass\n'},
 ]
 const bundle=buildVideoBackup(items,'2026-01-01')
 must(isVideoBackup(bundle),'应识别为视频备份')
 must(bundle.count===3,'count 应为 3，实际 '+bundle.count)
 const entries=videoBackupEntries(JSON.parse(JSON.stringify(bundle)))
 must(entries.length===3,'还原条目应为 3，实际 '+entries.length)
 must(entries.some(e=>e.ext==='py'&&e.body.includes('class Spider')),'py 正文丢失')
 must(entries.some(e=>e.body.includes('any.website-source/v2')),'v2 规则丢失')
 const cms=entries.find(e=>e.body.includes('"sources"'))
 must(expandCmsSources(JSON.parse(cms.body),'x').length===1,'CMS 条目应能被订阅展开识别')
})
check('空正文与无名条目被跳过',()=>{
 const bundle=buildVideoBackup([{name:'',body:'x'},{name:'空',body:'  '},null],'')
 must(bundle.count===0,'count 应为 0')
})
check('非视频备份返回 null',()=>{
 must(videoBackupEntries({sources:[]})===null,'普通订阅不应误判')
 must(!isVideoBackup(null),'null 不应误判')
})
check('多类型源全量往返数量不变',()=>{
 const items=[]
 for(let i=0;i<8;i++)items.push({name:'CMS'+i,ext:'json',body:JSON.stringify({sources:[{name:'CMS'+i,type:'cms',url:'https://a.example.com/api.php/provide/vod'}]})})
 for(let i=0;i<4;i++)items.push({name:'规则'+i,ext:'json',body:JSON.stringify({schema:'any.website-source/v2',name:'规则'+i,siteURL:'https://b.example.com'})})
 for(let i=0;i<4;i++)items.push({name:'脚本'+i,ext:'py',body:'class Spider'+i+':\n    pass\n'})
 for(let i=0;i<4;i++)items.push({name:'脚本J'+i,ext:'js',body:'module.exports={id:'+i+'}'})
 const bundle=buildVideoBackup(items,'2026-01-01')
 must(bundle.count===items.length,'打包数应为 '+items.length+'，实际 '+bundle.count)
 const entries=videoBackupEntries(JSON.parse(JSON.stringify(bundle)))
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
 const bundle=buildVideoBackup(items,'2026-01-01')
 must(bundle.count===2,'合并后应为 2 个源，实际 '+bundle.count)
 must(bundle.merged===2,'应注明合并 2 份，实际 '+bundle.merged)
 const entries=videoBackupEntries(JSON.parse(JSON.stringify(bundle)))
 must(entries.length===2,'还原条目应为 2，实际 '+entries.length)
 must(entries.some(e=>e.body.includes('new.example.com')),'应保留同名最后一份（导入覆盖后的那份）')
 must(!entries.some(e=>e.body.includes('old.example.com')),'旧的同名份不应再打包')
 must(entries.some(e=>e.body.includes('x=1')),'副本后缀同名应合并并保留最后一份')
})

check('视频备份以清单为准：目录多孤儿文件不打包',()=>{
 const index=[{file:'甲站.json',name:'甲站'},{file:'乙站.py',name:'乙站'}]
 const dir=['甲站.json','乙站.py','甲站-旧版.json','_index.json','demo.py']
 const plan=planVideoBackupFiles(index,dir,'demo.py')
 must(plan.fromIndex,'应以清单为准')
 must(plan.entries.length===2,'打包应为清单 2 源，实际 '+plan.entries.length)
 must(plan.orphans.length===1&&plan.orphans[0]==='甲站-旧版.json','孤儿应单独报出，实际 '+JSON.stringify(plan.orphans))
 const bodies={'甲站.json':JSON.stringify({sources:[{name:'甲站',type:'cms',url:'https://a.example.com/api.php/provide/vod'}]}),'乙站.py':'class Spider:\n    pass\n','甲站-旧版.json':JSON.stringify({sources:[{name:'甲站旧',type:'cms',url:'https://old.example.com/api.php/provide/vod'}]})}
 const bundle=buildVideoBackup(plan.entries.map(e=>({name:e.name,ext:e.file.split('.').pop(),body:bodies[e.file]})),'2026-01-01')
 must(bundle.count===2,'备份计数应与源库一致为 2，实际 '+bundle.count)
 const fb=planVideoBackupFiles(null,dir,'demo.py')
 must(!fb.fromIndex&&fb.entries.length===3,'清单读不到应回退目录扫描 3 个，实际 '+fb.entries.length)
})

check('视频备份标记 vplayerVideoBackup 并带旧标记，旧标记仍可导入',()=>{
 const bundle=buildVideoBackup([{name:'示例脚本',ext:'py',body:'class Spider:\n    pass\n'}],'2026-01-01')
 must(bundle.vplayerVideoBackup===1&&bundle.vplayerShare===1&&!('videohubShare' in bundle),'导出应带新旧标记（旧版本可导入）')
 must(isVideoBackup({vplayerShare:1,sources:[],files:[]}),'旧文件名时期的 vplayerShare 备份应仍被识别')
 const legacy={videohubShare:1,sources:[],files:[{name:'旧视频源',ext:'py',body:'class Spider:\n    pass\n'}]}
 must(isVideoBackup(legacy),'旧标记视频备份应仍被识别')
 const entries=videoBackupEntries(legacy)
 must(entries&&entries.length===1&&entries[0].ext==='py','旧标记视频备份条目还原失败')
})

check('一键备份往返：源/源链接/直播/网盘收藏不丢且剥直链',()=>{
 const b=buildBackup({sources:[{name:'甲源',ext:'py',body:'class Spider:\n    pass\n'}],
  siteFavs:[{site:'https://a.example.com',name:'甲站'}],siteImported:[{site:'https://b.example.com',name:'乙站'}],
  livePlaylists:[{name:'直播甲',source:'https://c.example.com/live.m3u',channels:[{name:'频道1',group:'央视',logo:'',lines:[{url:'https://c.example.com/1.m3u8',headers:{Cookie:'x'}}]}]}],
  liveFavs:['央视|频道1'],
  pikpakFavs:[{type:'share',title:'分享甲',shareId:'s1',parentId:'',passCode:'1234',pinned:true,pinnedAt:7,url:'https://mypikpak.com/s/s1',web_content_link:'https://d.example.com/direct'}]},
  '2026-01-01','1.0.5')
 const back=parseBackup(JSON.parse(JSON.stringify(b)))
 must(back&&back.sources.length===1&&back.sources[0].body.includes('class Spider'),'源文件丢失')
 const c=backupCounts(back)
 must(c.siteFavs===1&&c.siteImported===1&&c.live===1&&c.liveChannels===1&&c.pikpakFavs===1,'计数不对 '+JSON.stringify(c))
 must(back.pikpakFavs[0].pinned===true&&back.pikpakFavs[0].pinnedAt===7,'网盘收藏置顶应进备份')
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

check('备份源引用重映射：跨设备文件名变化按源名/指纹对回',()=>{
 const b=buildBackup({
  sources:[{name:'甲源',file:'import_111_0.py',ext:'py',body:'class A:\n    pass\n'},
           {name:'乙源',file:'import_222_1.py',ext:'py',body:'class B:\n    pass\n'}],
  follow:[{vodId:'v1',title:'剧甲',sourceName:'甲源',sourceFile:'import_111_0.py'}],
  watchHistory:[{vodId:'v2',title:'剧乙',sourceName:'乙源',sourceFile:'import_222_1.py'}],
  pinnedSources:['import_111_0.py'],deletedSources:['import_222_1.py','gone.py']},
  '2026-01-01','1.2.1')
 must(b.sources[0].file==='import_111_0.py'&&b.sources[0].fp===fingerprint(b.sources[0].body),'备份源条目须带 file+指纹')
 const back=parseBackup(JSON.parse(JSON.stringify(b)))
 // 本机：甲源换了文件名（同名唯一），乙源同指纹但改了名
 const refs=remapBackupSourceRefs(back,[
  {file:'import_999_0.py',name:'甲源'},
  {file:'import_888_1.py',name:'乙源改名',fp:back.sources[1].fp}])
 must(refs.follow[0].sourceFile==='import_999_0.py','追剧应按源名重映射，实际 '+refs.follow[0].sourceFile)
 must(refs.watchHistory[0].sourceFile==='import_888_1.py','历史应按指纹重映射，实际 '+refs.watchHistory[0].sourceFile)
 must(refs.pinnedSources[0]==='import_999_0.py'&&refs.deletedSources[0]==='import_888_1.py','置顶/删除标记应重映射')
 must(refs.deletedSources[1]==='gone.py'&&refs.unmapped===1,'对不上的保留原值不乱指')
 // 同机还原：文件名未变不重映射
 const same=remapBackupSourceRefs(back,[{file:'import_111_0.py',name:'甲源'},{file:'import_222_1.py',name:'乙源'}])
 must(same.remapped===0&&same.follow[0].sourceFile==='import_111_0.py','同机还原不应改引用')
 // 同名多源无法唯一判定时不乱指
 const dup=remapBackupSourceRefs(back,[{file:'x1.py',name:'甲源'},{file:'x2.py',name:'甲源'}])
 must(dup.follow[0].sourceFile==='import_111_0.py','同名多源不唯一时保留原值')
})
check('备份版本守卫：未来版本拒绝、旧版标记保留',()=>{
 must(parseBackup({vplayerBackup:BACKUP_VERSION+1,sources:[]})===null,'未来版本备份应拒绝')
 const old=parseBackup({vplayerBackup:1,sources:[],livePlaylists:[],liveFavs:[]})
 must(old&&old.vplayerBackup===1,'旧版备份须保留版本标记供覆盖提示')
 const cur=buildBackup({sources:[]},'2026-01-01','1.2.1')
 must(cur.vplayerBackup===BACKUP_VERSION,'新备份写当前版本')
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
check('直播收藏键含 playlist 身份：同名频道跨列表不串扰',()=>{
 const ch={name:'频道一',group:'央视',lines:[{url:'https://cdn.example.com/1.m3u8'}]}
 const a={id:'liveA',name:'直播甲',source:'https://a.example.com/live.m3u',channels:[ch]}
 const b={id:'liveB',name:'直播乙',source:'https://b.example.com/live.m3u',channels:[ch]}
 const ka=liveFavKey(a,ch),kb=liveFavKey(b,ch)
 must(ka!==kb&&ka.startsWith('lf2:'),'同名频道在不同列表的收藏键必须不同')
 must(!ka.includes('a.example.com'),'收藏键不应带订阅地址原文')
 // 身份按订阅地址算：改名/本机 id 不同不影响，备份丢 id 也能对上。
 must(liveFavKey({...a,id:'别的id',name:'改名后'},ch)===ka,'改名/id 变化不应改变收藏键')
 // 无订阅地址（文件导入）按名称算身份；同名无地址与导入合并同口径。
 const fileA={name:'文件列表',source:'',channels:[ch]}
 must(livePlaylistIdentity(fileA)!==livePlaylistIdentity(a),'文件列表与订阅列表身份应不同')
 must(livePlaylistIdentity(fileA)===livePlaylistIdentity({name:'文件列表',source:'',channels:[]}),'同名文件列表身份一致')
 // 分组/频道名含分隔符不撞键，解析往返还原。
 const tricky={name:'c',group:'a|b'}
 const tricky2={name:'b|c',group:'a'}
 must(liveFavKey(a,tricky)!==liveFavKey(a,tricky2),'含 | 的分组/频道名不应撞键')
 const parsed=parseLiveFavKey(liveFavKey(a,tricky))
 must(parsed.version===2&&parsed.playlist===livePlaylistIdentity(a)&&parsed.group==='a|b'&&parsed.name==='c','新键解析往返')
 const legacy=parseLiveFavKey('央视|频道一')
 must(legacy.version===1&&legacy.group==='央视'&&legacy.name==='频道一','旧键解析')
 must(parseLiveFavKey('认不出')===null&&parseLiveFavKey('lf2:缺段')===null,'坏键返回 null')
 // 点星只动目标列表：收藏甲后乙不亮，取消甲不连带乙（乙本就没收藏）。
 let favs=toggleLiveFav([],[a,b],a,ch)
 must(isLiveFav(favs,a,ch)&&!isLiveFav(favs,b,ch),'收藏甲不应串到乙')
 favs=toggleLiveFav(favs,[a,b],b,ch)
 must(isLiveFav(favs,a,ch)&&isLiveFav(favs,b,ch),'两份可各自收藏')
 favs=toggleLiveFav(favs,[a,b],a,ch)
 must(!isLiveFav(favs,a,ch)&&isLiveFav(favs,b,ch),'取消甲不应连带取消乙')
})
check('直播收藏旧键迁移：唯一归属/同名展开/孤儿与坏键保留',()=>{
 const ch={name:'频道一',group:'央视',lines:[{url:'https://cdn.example.com/1.m3u8'}]}
 const a={name:'直播甲',source:'https://a.example.com/live.m3u',channels:[ch,{name:'频道二',group:'卫视',lines:ch.lines}]}
 const b={name:'直播乙',source:'https://b.example.com/live.m3u',channels:[ch]}
 // 唯一命中：旧键迁到该列表。
 const one=migrateLiveFavs(['卫视|频道二'],[a,b])
 must(one.favs.length===1&&one.favs[0]===liveFavKey(a,a.channels[1])&&one.migrated===1&&one.ambiguous===0,'唯一命中应迁移到所属列表')
 // 多份命中：展开保住旧语义下全部已收藏的可见状态，之后可逐份取消。
 const both=migrateLiveFavs(['央视|频道一'],[a,b])
 must(both.favs.length===2&&both.ambiguous===1&&both.expanded===2,'同名旧键应展开到每份列表')
 must(isLiveFav(both.favs,a,ch)&&isLiveFav(both.favs,b,ch),'展开后两份仍显示已收藏')
 const afterOff=toggleLiveFav(both.favs,[a,b],a,ch)
 must(!isLiveFav(afterOff,a,ch)&&isLiveFav(afterOff,b,ch),'展开后取消一份不连带另一份')
 // 孤儿旧键与认不出的键原样保留不丢；新键不动；重复去重。
 const scoped=liveFavKey(b,ch)
 const mixed=migrateLiveFavs(['央视|已下架','认不出',scoped,scoped,'央视|已下架'],[a,b])
 must(mixed.favs.length===3&&mixed.orphans===1&&mixed.invalid===1,'孤儿/坏键保留且去重，实际 '+JSON.stringify(mixed))
 must(mixed.favs.includes(scoped)&&mixed.favs.includes('央视|已下架'),'孤儿旧键与新键原样保留')
 // 合并还原：当前旧键 + 备份新键同一收藏不并存两份。
 const merged=mergeLiveFavs(['央视|频道一'],[liveFavKey(a,ch)],[a])
 must(merged.list.length===1&&merged.added===0,'旧键与新键合并应去重为一份')
 const mergedNew=mergeLiveFavs([liveFavKey(a,ch)],[liveFavKey(b,ch)],[a,b])
 must(mergedNew.list.length===2&&mergedNew.added===1,'不同列表同名收藏合并应各一份')
})
check('直播收藏备份兼容：导出/旧备份解析即迁移，往返键稳定不截断',()=>{
 const ch={name:'频道一',group:'央视',lines:[{url:'https://cdn.example.com/1.m3u8'}]}
 const a={name:'直播甲',source:'https://a.example.com/live.m3u',channels:[ch]}
 const b={name:'直播乙',source:'https://b.example.com/live.m3u',channels:[ch]}
 // 本地仍是旧键时导出备份即展开成带身份的新键，不把串扰带给对方。
 const bk=buildBackup({livePlaylists:[a,b],liveFavs:['央视|频道一','央视|已下架']},'2026-01-01','1.2.1')
 must(bk.liveFavs.length===3&&bk.liveFavs.filter(k=>k.startsWith('lf2:')).length===2,'导出应迁移旧键并保留孤儿')
 must(bk.liveFavs.includes('央视|已下架'),'孤儿旧键进备份不丢')
 const back=parseBackup(JSON.parse(JSON.stringify(bk)))
 must(JSON.stringify(back.liveFavs)===JSON.stringify(bk.liveFavs),'备份往返收藏键应稳定')
 const again=buildBackup(back,'2026-01-02','1.2.1')
 must(JSON.stringify(again.liveFavs)===JSON.stringify(bk.liveFavs),'再导出收藏键不应漂移')
 // 旧版备份（旧键+无 id 播放列表）解析时按备份内列表迁移。
 const old=parseBackup({vplayerBackup:1,sources:[],livePlaylists:[{name:'直播甲',source:'https://a.example.com/live.m3u',channels:[ch]}],liveFavs:['央视|频道一']})
 must(old.liveFavs.length===1&&old.liveFavs[0]===liveFavKey(a,ch),'旧备份旧键应迁移到带身份新键')
 // 长分组/频道名编码后超 300 字符也不能被备份清洗截断。
 const longCh={name:'频'.repeat(60),group:'组'.repeat(40),lines:ch.lines}
 const longPl={name:'直播甲',source:'https://a.example.com/live.m3u',channels:[longCh]}
 const longBk=buildBackup({livePlaylists:[longPl],liveFavs:[liveFavKey(longPl,longCh)]},'2026-01-01','1.2.1')
 must(longBk.liveFavs[0].length>300&&longBk.liveFavs[0]===liveFavKey(longPl,longCh),'长收藏键不应被截断')
 must(parseBackup(JSON.parse(JSON.stringify(longBk))).liveFavs[0]===longBk.liveFavs[0],'长收藏键往返完整')
})
check('还原事务计划：先全量校验再提交，结构错误不给计划',()=>{
 // 字段类型写坏（livePlaylists 成对象）：旧路径会静默清洗成空列表、
 // 覆盖还原清空直播；事务计划必须报错且不给 backup/steps。
 const bad=planRestore({vplayerBackup:2,sources:[],livePlaylists:{name:'坏了'}},'overwrite')
 must(!bad.ok&&bad.backup===null&&bad.steps.length===0&&bad.rollback.length===0,'结构错误不得给出可提交计划')
 must(bad.errors.some(e=>e.field==='livePlaylists'),'应指出坏字段')
 const future=planRestore({vplayerBackup:BACKUP_VERSION+1,sources:[]},'merge')
 must(!future.ok&&future.errors.length===1,'未来版本备份应拒绝')
 const noMode=planRestore({vplayerBackup:2,sources:[]},'')
 must(!noMode.ok&&noMode.errors.some(e=>e.field==='mode'),'还原模式必须显式给出')
 must(!validateRestoreBackup(null).ok&&!validateRestoreBackup({sources:[]}).ok,'非备份对象/缺版本标记应报错')
 // 单条坏条目只警告不拦截，逐条列出供提交前明说。
 const warnPlan=planRestore({vplayerBackup:2,
  sources:[{name:'甲源',ext:'py',body:'class A:\n    pass\n'},{name:'坏源',ext:'py',body:''}],
  livePlaylists:[{name:'直播甲',source:'https://a.example.com/live.m3u',channels:[{name:'频道一',group:'央视',lines:[{url:'https://cdn.example.com/1.m3u8'}]}]}],
  liveFavs:['央视|频道一','央视|不存在','认不出'],
  musicSources:[{name:'空音源',url:'',code:''}]},'merge')
 must(warnPlan.ok&&warnPlan.backup.sources.length===1,'坏条目跳过但计划可提交')
 must(warnPlan.warnings.some(w=>w.field==='sources'&&w.index===1),'坏源条目应逐条警告')
 must(warnPlan.warnings.some(w=>w.field==='liveFavs'),'孤儿/坏收藏键应警告')
 must(warnPlan.warnings.some(w=>w.field==='musicSources'),'空音乐源应警告')
 const warn2=planRestore({vplayerBackup:2,sources:[],siteFavs:[{site:'bad'}],pikpakFavs:[{type:'video',shareId:'s1'}]},'merge')
 must(warn2.warnings.some(w=>w.field==='siteFavs')&&warn2.warnings.some(w=>w.field==='pikpakFavs'),'源链接坏条目/无 fileId 视频收藏应警告')
 must(buildBackup({pikpakFavs:[{type:'video',shareId:'s1',title:'x'}]}).pikpakFavs.length===0,'无 fileId 视频收藏不进备份')
 must(warnPlan.backup.liveFavs.some(k=>k.startsWith('lf2:')),'计划内备份收藏已迁移为新键')
})
check('还原事务计划：步骤/覆盖清空提示/回滚清单与快照',()=>{
 const raw={vplayerBackup:2,sources:[{name:'甲源',ext:'py',body:'class A:\n    pass\n'}],
  livePlaylists:[{name:'直播甲',source:'https://a.example.com/live.m3u',channels:[{name:'频道一',group:'央视',lines:[{url:'https://cdn.example.com/1.m3u8'}]}]}],
  liveFavs:['央视|频道一']}
 const merge=planRestore(raw,'merge')
 must(merge.ok&&merge.counts.sources===1&&merge.counts.live===1,'合并计划计数')
 must(merge.steps.map(s=>s.id).join(',')==='sources,siteFavs,live,pikpakFavs,follow,prefs,musicData,musicSources','步骤顺序与现有还原阶段一致')
 must(merge.steps.find(s=>s.id==='live').action==='merge'&&!merge.steps.find(s=>s.id==='live').destructive,'合并步骤不破坏现有数据')
 must(merge.steps.find(s=>s.id==='siteFavs').action==='skip','合并模式整段缺失应跳过不写')
 must(merge.steps.every(s=>s.snapshotRequired),'每步提交前都必须有快照')
 must(merge.rollback.map(s=>s.id).join(',')==='live,sources','回滚清单逆序且不含跳过步')
 must(merge.rollback.find(s=>s.id==='sources').needsFileBodies===true,'源回滚快照须含文件正文')
 // 覆盖模式：缺失字段会清空现有数据，逐字段列出并警告。
 const over=planRestore({vplayerBackup:1,sources:[]},'overwrite')
 must(over.ok&&over.steps.every(s=>s.action==='replace'&&s.destructive),'覆盖模式每步 replace 且破坏性明示')
 must(over.steps.find(s=>s.id==='live').missingFields.join(',')==='livePlaylists,liveFavs','旧备份覆盖将清空直播须列明')
 must(over.warnings.some(w=>w.field==='livePlaylists'),'覆盖清空须警告')
 must(over.rollback.length===over.steps.length,'覆盖模式回滚清单含全部步骤')
 // 快照深拷贝：提交过程改动当前值不污染快照。
 const current={sources:[{file:'甲源.py',body:'旧正文'}],livePlaylists:[{name:'旧直播'}],liveFavs:['央视|频道一']}
 const snap=snapshotRestoreState(current)
 current.livePlaylists[0].name='被改了'
 must(snap.fields.livePlaylists[0].name==='旧直播','快照应深拷贝')
 must(snap.missingFields.includes('musicData'),'快照缺失字段应列明')
 // 失败回滚：只退已完成步骤、逆序、带快照值；未完成步不退。
 const rb=rollbackRestorePlan(merge,['sources','live'],snap)
 must(rb.complete&&rb.steps.map(s=>s.id).join(',')==='live,sources','只回滚已完成步骤且逆序')
 must(rb.steps[0].values.liveFavs[0]==='央视|频道一'&&rb.steps[1].values.sources[0].body==='旧正文','回滚清单带快照值')
 must(rb.skipped.length===0,'合并计划无其它待提交步时 skipped 为空')
 const partial=rollbackRestorePlan(over,['sources'],snap)
 must(partial.steps.length===1&&partial.skipped.includes('live'),'未完成步骤不回滚')
 const incomplete=rollbackRestorePlan(over,['sources','musicData'],snap)
 must(!incomplete.complete&&incomplete.steps.some(s=>s.id==='musicData'&&!s.snapshotComplete),'快照缺字段时回滚不完整须明示')
 const unknown=rollbackRestorePlan(merge,['不存在的步'],snap)
 must(!unknown.complete&&unknown.unknown.length===1,'未知步骤 id 应报出')
 must(rollbackRestorePlan(badPlan(),['sources'],snap).steps.length===0,'无效计划无回滚清单')
 function badPlan(){return planRestore(null,'merge')}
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
check('单模块备份：同格式只含该模块字段，可还原且不碰其他模块',()=>{
 const full=buildBackup({sources:[{name:'甲源',ext:'py',body:'class Spider:\n    pass\n'}],livePlaylists:[{name:'直播甲',source:'https://example.com/a.m3u',channels:[{name:'频道一',group:'综合',lines:['https://example.com/1.m3u8']}]}],pikpakFavs:[{kind:'share',url:'https://example.com/s/1'}],searchScope:'all',http:{ua:'UA'}},'2026-01-01','1.2.1')
 for(const scope of ['music','live','pikpak','settings']){
  const m=buildModuleBackup(full,scope)
  if(m.scope!==scope||!m.vplayerBackup)throw new Error(scope+' scope')
  if('sources' in m)throw new Error(scope+' 不应含视频源')
  const back=parseBackup(JSON.parse(JSON.stringify(m)))
  if(!back)throw new Error(scope+' 应可还原解析')
 }
 const live=buildModuleBackup(full,'live')
 if(!live.livePlaylists.length||'pikpakFavs' in live||'musicData' in live)throw new Error('直播备份字段隔离')
 const set=buildModuleBackup(full,'settings')
 if(set.searchScope!=='all'||set.http.ua!=='UA')throw new Error('设置备份内容')
})
check('关闭清理注册表：全部执行、异常隔离、只跑一次',()=>{
 let n=0
 const off=registerVpShutdown(()=>{n+=1})
 registerVpShutdown(()=>{throw new Error('boom')})
 registerVpShutdown(()=>{n+=10})
 off()
 must(runVpShutdown()===2&&n===10,'注册表应注销、隔离异常并执行其余清理')
 must(runVpShutdown()===2&&n===20,'注册表不清空：同上下文重开 handler 须可再跑（幂等）')
})
check('小窗还原路线已撤除：share 无句柄导出',()=>{
 must(!registerVpShutdown.toString().includes('Restore'),'不得残留还原句柄')
})
{
 const order=[]
 registerVpShutdown(()=>{order.push('slow')})
 registerVpShutdown(()=>{order.push('fast')})
 runVpShutdown()
 checks.push(['runVpShutdown 同步清理不等待',order.join(',')==='slow,fast',order.join(',')])
}
check('诊断日志去敏：链接/凭据/标识抹掉，字节状态保留',()=>{
 const out=sanitizeDiagText('[缓存] 链=转码 852p 字节=364066439/576000000 状态=416 https://x.example.com/a?token=abc123 pass_code=zz share_id=S12345678901234567890')
 must(!out.includes('example.com')&&!out.includes('abc123')&&!out.includes('zz'),'链接凭据应抹掉: '+out)
 must(out.includes('364066439')&&out.includes('416')&&out.includes('852p'),'字节状态链应保留: '+out)
})
let failed=0
for(const [name,ok,err] of checks){if(ok)console.log(`PASS ${name}`);else{failed++;console.log(`FAIL ${name}  -> ${err}`)}}
console.log(`\n${checks.length-failed}/${checks.length} 通过`)
process.exit(failed?1:0)
