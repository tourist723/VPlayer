"""Crypto.PublicKey.RSA：DER/PEM 解析 + 基础运算（公/私钥）。"""
import base64
import re


def _read_tlv(data, pos=0):
    if pos + 2 > len(data):
        raise ValueError('DER 数据不完整')
    tag = data[pos]
    pos += 1
    length = data[pos]
    pos += 1
    if length & 0x80:
        n = length & 0x7f
        length = int.from_bytes(data[pos:pos + n], 'big')
        pos += n
    value = data[pos:pos + length]
    if len(value) != length:
        raise ValueError('DER 长度越界')
    return tag, value, pos + length


def _children(value):
    out = []
    pos = 0
    while pos < len(value):
        tag, val, pos = _read_tlv(value, pos)
        out.append((tag, val))
    return out


def _parse_der(data):
    tag, value, _ = _read_tlv(data)
    if tag != 0x30:
        raise ValueError('不是 RSA ASN.1 序列')
    items = _children(value)
    # PKCS#1 RSAPrivateKey
    if len(items) >= 9 and all(t == 0x02 for t, _ in items[:6]):
        ints = [int.from_bytes(v, 'big') for _, v in items[:9]]
        return {'n': ints[1], 'e': ints[2], 'd': ints[3], 'p': ints[4], 'q': ints[5],
                'dp': ints[6], 'dq': ints[7], 'qinv': ints[8]}
    if len(items) >= 3 and items[0][0] == 0x02 and items[1][0] == 0x30 and items[2][0] == 0x04:
        # PKCS#8 PrivateKeyInfo
        return _parse_der(items[2][1])
    if len(items) >= 2 and items[0][0] == 0x30 and items[1][0] == 0x03:
        # SubjectPublicKeyInfo
        bits = items[1][1]
        return _parse_der(bits[1:] if bits[:1] == b'\x00' else bits)
    if len(items) >= 2 and items[0][0] == 0x02 and items[1][0] == 0x02:
        return {'n': int.from_bytes(items[0][1], 'big'),
                'e': int.from_bytes(items[1][1], 'big')}
    raise ValueError('无法识别的 RSA 密钥格式')


def _to_der(raw):
    if isinstance(raw, str):
        text = raw.strip()
        m = re.search(r'-----BEGIN[^-]+-----(.*?)-----END[^-]+-----', text, re.S)
        if m:
            body = re.sub(r'\s+', '', m.group(1))
            return base64.b64decode(body)
        if text.startswith('MII') or text.startswith('MI'):
            return base64.b64decode(re.sub(r'\s+', '', text))
        return text.encode('latin-1')
    return bytes(raw)


class RsaKey:
    def __init__(self, n, e, d=None, p=None, q=None, dp=None, dq=None, qinv=None):
        self.n = int(n)
        self.e = int(e)
        self.d = int(d) if d else None
        self.p = int(p) if p else None
        self.q = int(q) if q else None
        self.dp = int(dp) if dp else None
        self.dq = int(dq) if dq else None
        self.qinv = int(qinv) if qinv else None

    def size_in_bits(self):
        return self.n.bit_length()

    def size_in_bytes(self):
        return (self.n.bit_length() + 7) // 8

    def has_private(self):
        return self.d is not None

    def publickey(self):
        return RsaKey(self.n, self.e)

    def _public_op(self, m):
        return pow(m, self.e, self.n)

    def _private_op(self, c):
        if self.d is None:
            raise ValueError('私钥缺失')
        if self.p and self.q and self.dp and self.dq and self.qinv is not None:
            m1 = pow(c, self.dp, self.p)
            m2 = pow(c, self.dq, self.q)
            h = (self.qinv * (m1 - m2)) % self.p
            return m2 + h * self.q
        return pow(c, self.d, self.n)

    def __repr__(self):
        return '<RsaKey %s bits>' % self.size_in_bits()


def import_key(extern_key, passphrase=None):
    return _key_from_dict(_parse_der(_to_der(extern_key)))


def _key_from_dict(info):
    return RsaKey(info.get('n'), info.get('e'), info.get('d'), info.get('p'), info.get('q'),
                  info.get('dp'), info.get('dq'), info.get('qinv'))


def construct(rsa_components, consistency_check=True):
    n, e = rsa_components[0], rsa_components[1]
    d = rsa_components[2] if len(rsa_components) > 2 else None
    return RsaKey(n, e, d)


def generate(bits, randfunc=None, e=65537):
    raise NotImplementedError('RSA.generate 未实现；请使用固定密钥源')
