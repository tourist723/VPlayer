# -*- coding: utf-8 -*-
"""jinja2 兼容层（极小子集）：Template 变量替换 + for/if 块。

插件生态预装清单里有 jinja2，但源里实际用量很低，基本是拼请求体/URL
模板。这里只支持 {{ dotted.name }}、{{ name|default('x') }}、
{% for x in items %}...{% endfor %}、{% if cond %}...{% else %}...{% endif %}；
更复杂的过滤器/宏/继承不在子集内，渲染时尽量降级为空串而不是抛错，
避免整个源因为模板细节挂掉。
"""
import re

__all__ = ['Template', 'Environment', 'StrictUndefined', 'Undefined']


class Undefined(object):
    def __str__(self):
        return ''

    __repr__ = __str__

    def __bool__(self):
        return False


StrictUndefined = Undefined


def _lookup(expr, ctx):
    expr = expr.strip()
    if not expr:
        return ''
    # 字面量
    if (expr.startswith("'") and expr.endswith("'")) or \
            (expr.startswith('"') and expr.endswith('"')):
        return expr[1:-1]
    if re.fullmatch(r'-?\d+', expr):
        return int(expr)
    if re.fullmatch(r'-?\d+\.\d+', expr):
        return float(expr)
    parts = expr.split('.')
    cur = ctx.get(parts[0], '')
    for part in parts[1:]:
        if isinstance(cur, dict):
            cur = cur.get(part, '')
        else:
            cur = getattr(cur, part, '')
        if cur is None:
            return ''
    return cur


def _eval_expr(expr, ctx):
    # 支持 a|default('x') 与 a or b 两种最常见写法，其余按变量查找。
    expr = expr.strip()
    m = re.match(r'^(.+?)\|\s*default\((.*)\)$', expr)
    if m:
        value = _eval_expr(m.group(1), ctx)
        return value if value not in ('', None) else _lookup(m.group(2), ctx)
    if ' or ' in expr:
        for piece in expr.split(' or '):
            value = _eval_expr(piece, ctx)
            if value not in ('', None, False):
                return value
        return ''
    if '|' in expr:
        # 未知过滤器：只取变量部分，宁可少一层加工也不要整段消失。
        return _eval_expr(expr.split('|')[0], ctx)
    return _lookup(expr, ctx)


def _eval_cond(cond, ctx):
    cond = cond.strip()
    m = re.match(r'^(.+?)\s*(==|!=|>=|<=|>|<)\s*(.+)$', cond)
    if m:
        left = _eval_expr(m.group(1), ctx)
        right = _eval_expr(m.group(3), ctx)
        try:
            return {'==': left == right, '!=': left != right,
                    '>': left > right, '<': left < right,
                    '>=': left >= right, '<=': left <= right}[m.group(2)]
        except Exception:
            return False
    if cond.startswith('not '):
        return not _eval_cond(cond[4:], ctx)
    return bool(_eval_expr(cond, ctx))


_TOKEN_RE = re.compile(r'(\{\{.*?\}\}|\{%.*?%\})', re.S)


def _render(text, ctx):
    tokens = _TOKEN_RE.split(text)
    out = []
    i = 0
    while i < len(tokens):
        tok = tokens[i]
        if tok.startswith('{{'):
            value = _eval_expr(tok[2:-2], ctx)
            out.append('' if value is None else str(value))
            i += 1
        elif tok.startswith('{%'):
            stmt = tok[2:-2].strip()
            if stmt.startswith('for '):
                m = re.match(r'for\s+(\w+)\s+in\s+(.+)$', stmt)
                # 找到配对的 endfor（支持嵌套计数）。
                depth, j = 1, i + 1
                while j < len(tokens):
                    inner = tokens[j]
                    if inner.startswith('{%'):
                        s = inner[2:-2].strip()
                        if s.startswith('for '):
                            depth += 1
                        elif s == 'endfor':
                            depth -= 1
                            if depth == 0:
                                break
                    j += 1
                body = ''.join(tokens[i + 1:j])
                if m:
                    items = _eval_expr(m.group(2), ctx)
                    if isinstance(items, dict):
                        items = list(items.keys())
                    for idx, item in enumerate(items or []):
                        sub = dict(ctx)
                        sub[m.group(1)] = item
                        sub['loop'] = {'index': idx + 1, 'index0': idx}
                        out.append(_render(body, sub))
                i = j + 1
            elif stmt.startswith('if '):
                depth, j, else_at = 1, i + 1, None
                while j < len(tokens):
                    inner = tokens[j]
                    if inner.startswith('{%'):
                        s = inner[2:-2].strip()
                        if s.startswith('if '):
                            depth += 1
                        elif s == 'endif':
                            depth -= 1
                            if depth == 0:
                                break
                        elif s == 'else' and depth == 1:
                            else_at = j
                    j += 1
                if _eval_cond(stmt[3:], ctx):
                    body = ''.join(tokens[i + 1:(else_at if else_at is not None else j)])
                elif else_at is not None:
                    body = ''.join(tokens[else_at + 1:j])
                else:
                    body = ''
                out.append(_render(body, ctx))
                i = j + 1
            else:
                # set/extends/block 等不在子集内：跳过语句本身。
                i += 1
        else:
            out.append(tok)
            i += 1
    return ''.join(out)


class Template(object):
    def __init__(self, source, *args, **kwargs):
        self.source = source or ''

    def render(self, *args, **kwargs):
        ctx = {}
        for arg in args:
            if isinstance(arg, dict):
                ctx.update(arg)
        ctx.update(kwargs)
        return _render(self.source, ctx)


class Environment(object):
    def __init__(self, *args, **kwargs):
        pass

    def from_string(self, source):
        return Template(source)

    def get_template(self, name):
        # 本工作台没有模板文件目录；按空模板降级，避免源在加载期崩掉。
        return Template('')
