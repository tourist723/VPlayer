"""Crypto.Util.strxor。"""


def strxor(a, b):
    a = a if isinstance(a, bytes) else str(a).encode('latin-1')
    b = b if isinstance(b, bytes) else str(b).encode('latin-1')
    return bytes(x ^ y for x, y in zip(a, b))


def strxor_c(s, c):
    s = s if isinstance(s, bytes) else str(s).encode('latin-1')
    return bytes(x ^ c for x in s)
