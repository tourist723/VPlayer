"""demjson 兼容垫片：宽容 JSON 解码（源常用 demjson.decode）。"""
import json,re
def decode(s,*a,**k):
    if isinstance(s,bytes): s=s.decode('utf-8','replace')
    try: return json.loads(s)
    except Exception:
        t=re.sub(r'([{,]\s*)([A-Za-z_][\w]*)\s*:',r'\1"\2":',s)
        t=t.replace("'",'"')
        return json.loads(t)
def encode(o,*a,**k): return json.dumps(o,ensure_ascii=False)
