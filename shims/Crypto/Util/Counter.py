"""Crypto.Util.Counter：CTR 计数器描述对象。"""


class Counter:
    def __init__(self, bits, prefix=b'', initial_value=0, little_endian=False,
                 allow_wraparound=False):
        self.bits = bits
        self.prefix = prefix if isinstance(prefix, bytes) else str(prefix).encode()
        self.initial_value = initial_value
        self.little_endian = little_endian
        self.allow_wraparound = allow_wraparound


def new(bits, prefix=b'', initial_value=0, little_endian=False, allow_wraparound=False):
    return Counter(bits, prefix, initial_value, little_endian, allow_wraparound)
