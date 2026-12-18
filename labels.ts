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
 if(!(width>=700))return {cols:EP_COLS,w:EP_W,page:EP_PAGE}
 const w=Math.max(EP_W,Math.floor((width-32-(EP_COLS_WIDE-1)*8)/EP_COLS_WIDE))
 return {cols:EP_COLS_WIDE,w,page:EP_PAGE_WIDE}
}

function epNum(text:string):number{
 // 纯集号：第12集 / 12集 / 12 / EP12 / 第12话 / 更新至12集
 const m=text.match(/^第?(\d{1,4})\s*[集话期回]?$/)
  ||text.match(/^(?:EP|E)(\d{1,4})$/i)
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
 const uniq=raw.filter((x,i,list)=>list.indexOf(x)===i)
 if(uniq.length<Math.ceil(raw.length*0.7)){
  return names.map((_,i)=>'第'+String(i+1)+'集')
 }
 return raw
}
