// 源库分享包离线校验：导出→导入往返不丢源。夹具全用 example 域名。
import {buildShareBundle, isShareBundle, shareBundleEntries, planShareFiles} from '../share.ts'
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

let failed=0
for(const [name,ok,err] of checks){if(ok)console.log(`PASS ${name}`);else{failed++;console.log(`FAIL ${name}  -> ${err}`)}}
console.log(`\n${checks.length-failed}/${checks.length} 通过`)
process.exit(failed?1:0)
