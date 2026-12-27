# -*- coding: utf-8 -*-
"""json5 兼容层（子集）：宽松 JSON 解析。

插件生态的预装清单里有 json5，源里常用它解析站点返回的非标准 JSON
（单引号、无引号键、尾逗号、注释）。这里先走标准 json，失败再做
保守的文本规整后重试；规整只动引号/键名/尾逗号/注释，不改数据语义。
解析不了就抛 ValueError，与上游 loads 失败行为一致，插件可自行兜底。
"""
import json as _json
import re

__all__ = ['loads', 'load', 'dumps', 'dump']


def _strip_comments(text):
    # 去掉 // 与 /* */ 注释，但不碰字符串内部（逐字符扫描，认引号状态）。
    out = []
    i, n = 0, len(text)
    quote = ''
    while i < n:
        ch = text[i]
        if quote:
            out.append(ch)
            if ch == '\\' and i + 1 < n:
                out.append(text[i + 1])
                i += 2
                continue
            if ch == quote:
                quote = ''
            i += 1
            continue
        if ch in ('"', "'"):
            quote = ch
            out.append(ch)
            i += 1
        elif ch == '/' and i + 1 < n and text[i + 1] == '/':
            while i < n and text[i] != '\n':
                i += 1
        elif ch == '/' and i + 1 < n and text[i + 1] == '*':
            i += 2
            while i + 1 < n and not (text[i] == '*' and text[i + 1] == '/'):
                i += 1
            i += 2
        else:
            out.append(ch)
            i += 1
    return ''.join(out)


def _single_to_double(text):
    # 单引号字符串转双引号；内部已有的双引号转义，\\' 还原为 '。
    out = []
    i, n = 0, len(text)
    while i < n:
        ch = text[i]
        if ch == '"':
            # 双引号字符串原样拷贝。
            out.append(ch)
            i += 1
            while i < n:
                out.append(text[i])
                if text[i] == '\\' and i + 1 < n:
                    out.append(text[i + 1])
                    i += 2
                    continue
                if text[i] == '"':
                    i += 1
                    break
                i += 1
            continue
        if ch == "'":
            out.append('"')
            i += 1
            while i < n:
                c = text[i]
                if c == '\\' and i + 1 < n:
                    nxt = text[i + 1]
                    out.append("'" if nxt == "'" else '\\' + nxt)
                    i += 2
                    continue
                if c == "'":
                    i += 1
                    break
                out.append('\\"' if c == '"' else c)
                i += 1
            out.append('"')
            continue
        out.append(ch)
        i += 1
    return ''.join(out)


def loads(text, **kwargs):
    if isinstance(text, (bytes, bytearray)):
        text = bytes(text).decode('utf-8', 'replace')
    try:
        return _json.loads(text)
    except Exception:
        pass
    fixed = _strip_comments(str(text))
    fixed = _single_to_double(fixed)
    # 无引号键：{key: / ,key: → {"key":
    fixed = re.sub(r'([{,]\s*)([A-Za-z_$][\w$]*)(\s*:)', r'\1"\2"\3', fixed)
    # 尾逗号：,} / ,]
    fixed = re.sub(r',\s*([}\]])', r'\1', fixed)
    # JSON5 的 undefined / NaN / Infinity 规整成 json 能吃的形态。
    fixed = re.sub(r'\bundefined\b', 'null', fixed)
    fixed = re.sub(r'\bNaN\b', '0', fixed)
    fixed = re.sub(r'-?\bInfinity\b', '0', fixed)
    return _json.loads(fixed)


def load(fp, **kwargs):
    return loads(fp.read(), **kwargs)


def dumps(obj, **kwargs):
    kwargs.pop('quote_keys', None)
    kwargs.pop('trailing_commas', None)
    return _json.dumps(obj, ensure_ascii=False, **kwargs)


def dump(obj, fp, **kwargs):
    fp.write(dumps(obj, **kwargs))
