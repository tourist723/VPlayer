# -*- coding: utf-8 -*-
"""jsonpath 兼容层（子集）：供 .py 插件 `import jsonpath` / `from jsonpath import jsonpath`。

iOS 嵌入式 Python 没有第三方包，插件生态里 jsonpath 是常见预装依赖之一
（与 requests / pyquery / Crypto 并列）。这里只实现插件实际用到的子集：
  $  .key  ['key']  [0]  [-1]  [*]  ..key  ..*  [?( @.key == 'v' )]  [start:end]
返回值口径与上游 jsonpath 包一致：命中返回 list，未命中返回 False。
不支持的表达式返回 False，不抛错 —— 插件拿到 False 会走自己的兜底分支，
抛错则整个源直接挂掉。
"""
import re

__all__ = ['jsonpath', 'parse']


def _children(node):
    if isinstance(node, dict):
        return list(node.values())
    if isinstance(node, (list, tuple)):
        return list(node)
    return []


def _descendants(node):
    out = []
    for child in _children(node):
        out.append(child)
        out.extend(_descendants(child))
    return out


def _filter(nodes, expr):
    # [?( @.key == 'v' )] / [?( @.key )] / [?( @.key > 1 )] 的保守子集。
    m = re.match(r"@\.([\w\-]+)\s*(==|!=|>=|<=|>|<)?\s*(.*)$", expr.strip())
    if not m:
        return []
    key, op, raw = m.group(1), m.group(2), (m.group(3) or '').strip()
    want = raw.strip('\'"')
    out = []
    for node in nodes:
        if not isinstance(node, dict) or key not in node:
            continue
        val = node[key]
        if not op:
            out.append(node)
            continue
        try:
            left = float(val)
            right = float(want)
            numeric = True
        except (TypeError, ValueError):
            left, right, numeric = str(val), want, False
        ok = {
            '==': left == right, '!=': left != right,
            '>': left > right, '<': left < right,
            '>=': left >= right, '<=': left <= right,
        }[op]
        if ok:
            out.append(node)
    return out


def _tokenize(expr):
    """把表达式切成 (op, arg) 序列；解析不了返回 None。"""
    expr = str(expr or '').strip()
    if not expr.startswith('$'):
        return None
    rest = expr[1:]
    tokens = []
    while rest:
        if rest.startswith('..'):
            rest = rest[2:]
            if rest.startswith('*'):
                tokens.append(('desc_all', None))
                rest = rest[1:]
                continue
            m = re.match(r'([\w\-]+)', rest)
            if not m:
                return None
            tokens.append(('desc_key', m.group(1)))
            rest = rest[m.end():]
        elif rest.startswith('.'):
            rest = rest[1:]
            if rest.startswith('*'):
                tokens.append(('all', None))
                rest = rest[1:]
                continue
            m = re.match(r'([\w\-]+)', rest)
            if not m:
                return None
            tokens.append(('key', m.group(1)))
            rest = rest[m.end():]
        elif rest.startswith('['):
            end = rest.find(']')
            if end < 0:
                return None
            inner = rest[1:end].strip()
            rest = rest[end + 1:]
            if inner == '*':
                tokens.append(('all', None))
            elif re.fullmatch(r'-?\d+', inner):
                tokens.append(('index', int(inner)))
            elif re.fullmatch(r'-?\d*:-?\d*', inner):
                a, _, b = inner.partition(':')
                tokens.append(('slice', (int(a) if a else None,
                                          int(b) if b else None)))
            elif inner.startswith('?(') and inner.endswith(')'):
                tokens.append(('filter', inner[2:-1]))
            elif (inner.startswith("'") and inner.endswith("'")) or \
                    (inner.startswith('"') and inner.endswith('"')):
                tokens.append(('key', inner[1:-1]))
            else:
                return None
        else:
            return None
    return tokens


def jsonpath(obj, expr, result_type='VALUE'):
    """上游同名函数：命中返回 list，未命中/表达式不支持返回 False。"""
    tokens = _tokenize(expr)
    if tokens is None:
        return False
    nodes = [obj]
    for op, arg in tokens:
        nxt = []
        for node in nodes:
            if op == 'key':
                if isinstance(node, dict) and arg in node:
                    nxt.append(node[arg])
            elif op == 'index':
                if isinstance(node, (list, tuple)) and -len(node) <= arg < len(node):
                    nxt.append(node[arg])
            elif op == 'slice':
                if isinstance(node, (list, tuple)):
                    nxt.extend(node[arg[0]:arg[1]])
            elif op == 'all':
                nxt.extend(_children(node))
            elif op == 'desc_key':
                # ..key：自身与所有后代里同名的键都算命中（上游口径）。
                for cand in [node] + _descendants(node):
                    if isinstance(cand, dict) and arg in cand:
                        nxt.append(cand[arg])
            elif op == 'desc_all':
                nxt.extend(_descendants(node))
            elif op == 'filter':
                nxt.extend(_filter(_children(node), arg))
        nodes = nxt
        if not nodes:
            return False
    return nodes if nodes else False


def parse(expr):
    """jsonpath_ng 风格的 parse() 极简替身：find 返回带 .value 的对象列表。"""
    class _Expr(object):
        def find(self, obj):
            found = jsonpath(obj, expr)
            if not found:
                return []

            class _Match(object):
                def __init__(self, value):
                    self.value = value

            return [_Match(v) for v in found]

    return _Expr()
