"""纯 Python AES/ARC4 实现（仅覆盖源里出现的模式）。"""
import struct

MODE_ECB = 1
MODE_CBC = 2
MODE_CFB = 3
MODE_OFB = 5
MODE_CTR = 6
MODE_OPENPGP = 7
MODE_CCM = 8
MODE_EAX = 9
MODE_SIV = 10
MODE_GCM = 11

SBOX = [
    0x63, 0x7c, 0x77, 0x7b, 0xf2, 0x6b, 0x6f, 0xc5, 0x30, 0x01, 0x67, 0x2b, 0xfe, 0xd7, 0xab, 0x76,
    0xca, 0x82, 0xc9, 0x7d, 0xfa, 0x59, 0x47, 0xf0, 0xad, 0xd4, 0xa2, 0xaf, 0x9c, 0xa4, 0x72, 0xc0,
    0xb7, 0xfd, 0x93, 0x26, 0x36, 0x3f, 0xf7, 0xcc, 0x34, 0xa5, 0xe5, 0xf1, 0x71, 0xd8, 0x31, 0x15,
    0x04, 0xc7, 0x23, 0xc3, 0x18, 0x96, 0x05, 0x9a, 0x07, 0x12, 0x80, 0xe2, 0xeb, 0x27, 0xb2, 0x75,
    0x09, 0x83, 0x2c, 0x1a, 0x1b, 0x6e, 0x5a, 0xa0, 0x52, 0x3b, 0xd6, 0xb3, 0x29, 0xe3, 0x2f, 0x84,
    0x53, 0xd1, 0x00, 0xed, 0x20, 0xfc, 0xb1, 0x5b, 0x6a, 0xcb, 0xbe, 0x39, 0x4a, 0x4c, 0x58, 0xcf,
    0xd0, 0xef, 0xaa, 0xfb, 0x43, 0x4d, 0x33, 0x85, 0x45, 0xf9, 0x02, 0x7f, 0x50, 0x3c, 0x9f, 0xa8,
    0x51, 0xa3, 0x40, 0x8f, 0x92, 0x9d, 0x38, 0xf5, 0xbc, 0xb6, 0xda, 0x21, 0x10, 0xff, 0xf3, 0xd2,
    0xcd, 0x0c, 0x13, 0xec, 0x5f, 0x97, 0x44, 0x17, 0xc4, 0xa7, 0x7e, 0x3d, 0x64, 0x5d, 0x19, 0x73,
    0x60, 0x81, 0x4f, 0xdc, 0x22, 0x2a, 0x90, 0x88, 0x46, 0xee, 0xb8, 0x14, 0xde, 0x5e, 0x0b, 0xdb,
    0xe0, 0x32, 0x3a, 0x0a, 0x49, 0x06, 0x24, 0x5c, 0xc2, 0xd3, 0xac, 0x62, 0x91, 0x95, 0xe4, 0x79,
    0xe7, 0xc8, 0x37, 0x6d, 0x8d, 0xd5, 0x4e, 0xa9, 0x6c, 0x56, 0xf4, 0xea, 0x65, 0x7a, 0xae, 0x08,
    0xba, 0x78, 0x25, 0x2e, 0x1c, 0xa6, 0xb4, 0xc6, 0xe8, 0xdd, 0x74, 0x1f, 0x4b, 0xbd, 0x8b, 0x8a,
    0x70, 0x3e, 0xb5, 0x66, 0x48, 0x03, 0xf6, 0x0e, 0x61, 0x35, 0x57, 0xb9, 0x86, 0xc1, 0x1d, 0x9e,
    0xe1, 0xf8, 0x98, 0x11, 0x69, 0xd9, 0x8e, 0x94, 0x9b, 0x1e, 0x87, 0xe9, 0xce, 0x55, 0x28, 0xdf,
    0x8c, 0xa1, 0x89, 0x0d, 0xbf, 0xe6, 0x42, 0x68, 0x41, 0x99, 0x2d, 0x0f, 0xb0, 0x54, 0xbb, 0x16,
]
INV_SBOX = [0] * 256
for _i, _v in enumerate(SBOX):
    INV_SBOX[_v] = _i
RCON = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36,
        0x6c, 0xd8, 0xab, 0x4d, 0x9a]


def _xtime(a):
    a <<= 1
    return (a ^ 0x1b) & 0xff if a & 0x100 else a


def _mul(a, b):
    result = 0
    for _ in range(8):
        if b & 1:
            result ^= a
        hi = a & 0x80
        a = (a << 1) & 0xff
        if hi:
            a ^= 0x1b
        b >>= 1
    return result


class _AESCore:
    def __init__(self, key):
        if isinstance(key, str):
            key = key.encode('latin-1')
        key = bytes(key)
        if len(key) not in (16, 24, 32):
            raise ValueError('AES key must be 16/24/32 bytes')
        self.nk = len(key) // 4
        self.nr = self.nk + 6
        words = [list(key[4 * i:4 * i + 4]) for i in range(self.nk)]
        for i in range(self.nk, 4 * (self.nr + 1)):
            temp = list(words[i - 1])
            if i % self.nk == 0:
                temp = temp[1:] + temp[:1]
                temp = [SBOX[b] for b in temp]
                temp[0] ^= RCON[i // self.nk - 1]
            elif self.nk > 6 and i % self.nk == 4:
                temp = [SBOX[b] for b in temp]
            words.append([words[i - self.nk][j] ^ temp[j] for j in range(4)])
        self._w = words

    def encrypt_block(self, block):
        s = [[block[r + 4 * c] for c in range(4)] for r in range(4)]
        self._add_round_key(s, 0)
        for rnd in range(1, self.nr):
            self._sub_bytes(s)
            self._shift_rows(s)
            self._mix_columns(s)
            self._add_round_key(s, rnd)
        self._sub_bytes(s)
        self._shift_rows(s)
        self._add_round_key(s, self.nr)
        return bytes(s[r][c] for c in range(4) for r in range(4))

    def decrypt_block(self, block):
        s = [[block[r + 4 * c] for c in range(4)] for r in range(4)]
        self._add_round_key(s, self.nr)
        for rnd in range(self.nr - 1, 0, -1):
            self._inv_shift_rows(s)
            self._inv_sub_bytes(s)
            self._add_round_key(s, rnd)
            self._inv_mix_columns(s)
        self._inv_shift_rows(s)
        self._inv_sub_bytes(s)
        self._add_round_key(s, 0)
        return bytes(s[r][c] for c in range(4) for r in range(4))

    def _add_round_key(self, s, rnd):
        for c in range(4):
            word = self._w[rnd * 4 + c]
            for r in range(4):
                s[r][c] ^= word[r]

    @staticmethod
    def _sub_bytes(s):
        for r in range(4):
            for c in range(4):
                s[r][c] = SBOX[s[r][c]]

    @staticmethod
    def _inv_sub_bytes(s):
        for r in range(4):
            for c in range(4):
                s[r][c] = INV_SBOX[s[r][c]]

    @staticmethod
    def _shift_rows(s):
        for r in range(1, 4):
            s[r] = s[r][r:] + s[r][:r]

    @staticmethod
    def _inv_shift_rows(s):
        for r in range(1, 4):
            s[r] = s[r][-r:] + s[r][:-r]

    @staticmethod
    def _mix_columns(s):
        for c in range(4):
            a = [s[r][c] for r in range(4)]
            s[0][c] = _mul(a[0], 2) ^ _mul(a[1], 3) ^ a[2] ^ a[3]
            s[1][c] = a[0] ^ _mul(a[1], 2) ^ _mul(a[2], 3) ^ a[3]
            s[2][c] = a[0] ^ a[1] ^ _mul(a[2], 2) ^ _mul(a[3], 3)
            s[3][c] = _mul(a[0], 3) ^ a[1] ^ a[2] ^ _mul(a[3], 2)

    @staticmethod
    def _inv_mix_columns(s):
        for c in range(4):
            a = [s[r][c] for r in range(4)]
            s[0][c] = _mul(a[0], 14) ^ _mul(a[1], 11) ^ _mul(a[2], 13) ^ _mul(a[3], 9)
            s[1][c] = _mul(a[0], 9) ^ _mul(a[1], 14) ^ _mul(a[2], 11) ^ _mul(a[3], 13)
            s[2][c] = _mul(a[0], 13) ^ _mul(a[1], 9) ^ _mul(a[2], 14) ^ _mul(a[3], 11)
            s[3][c] = _mul(a[0], 11) ^ _mul(a[1], 13) ^ _mul(a[2], 9) ^ _mul(a[3], 14)


def _xor(a, b):
    return bytes(x ^ y for x, y in zip(a, b))


def _as_bytes(data):
    if isinstance(data, str):
        return data.encode('utf-8')
    return bytes(data)


class AESCipher:
    block_size = 16
    key_size = (16, 24, 32)

    def __init__(self, key, mode, *args, **kwargs):
        self._core = _AESCore(key)
        self.mode = mode
        self.iv = kwargs.get('iv') or (args[0] if args else None)
        if self.iv is not None:
            self.iv = _as_bytes(self.iv)
        self.nonce = kwargs.get('nonce')
        self.segment_size = kwargs.get('segment_size', 8)
        self._counter = kwargs.get('counter')
        self._counter_value = kwargs.get('initial_value', 0)
        self._keystream = b''
        self._gcm = None
        if mode == MODE_GCM:
            from ._gcm import GCM
            self._gcm = GCM(self._core, _as_bytes(self.nonce or b''))
        if mode in (MODE_CBC, MODE_CFB, MODE_OFB, MODE_CTR) and self.iv is None and \
                self.nonce is None and self._counter is None:
            raise ValueError('IV/nonce required for this mode')

    # ---- ECB/CBC ----
    def encrypt(self, data):
        data = _as_bytes(data)
        if self.mode == MODE_GCM:
            return self._gcm.encrypt(data)
        if self.mode == MODE_ECB:
            return self._ecb(data, True)
        if self.mode == MODE_CBC:
            return self._cbc(data, True)
        if self.mode == MODE_CFB:
            return self._cfb(data, True)
        if self.mode == MODE_OFB:
            return self._ofb(data)
        if self.mode == MODE_CTR:
            return self._ctr(data)
        raise NotImplementedError('AES mode %s not supported' % self.mode)

    def decrypt(self, data):
        data = _as_bytes(data)
        if self.mode == MODE_GCM:
            return self._gcm.decrypt(data)
        if self.mode == MODE_ECB:
            return self._ecb(data, False)
        if self.mode == MODE_CBC:
            return self._cbc(data, False)
        if self.mode == MODE_CFB:
            return self._cfb(data, False)
        if self.mode == MODE_OFB:
            return self._ofb(data)
        if self.mode == MODE_CTR:
            return self._ctr(data)
        raise NotImplementedError('AES mode %s not supported' % self.mode)

    def _ecb(self, data, encrypt):
        if len(data) % 16:
            raise ValueError('Data must be aligned to 16-byte boundary')
        out = []
        for i in range(0, len(data), 16):
            block = data[i:i + 16]
            out.append(self._core.encrypt_block(block) if encrypt else self._core.decrypt_block(block))
        return b''.join(out)

    def _cbc(self, data, encrypt):
        if len(data) % 16:
            raise ValueError('Data must be aligned to 16-byte boundary')
        iv = self.iv
        out = []
        if encrypt:
            prev = iv
            for i in range(0, len(data), 16):
                block = _xor(data[i:i + 16], prev)
                prev = self._core.encrypt_block(block)
                out.append(prev)
        else:
            prev = iv
            for i in range(0, len(data), 16):
                block = data[i:i + 16]
                out.append(_xor(self._core.decrypt_block(block), prev))
                prev = block
        return b''.join(out)

    def _cfb(self, data, encrypt):
        seg = max(1, int(self.segment_size) // 8)
        iv = self.iv
        out = bytearray()
        for i in range(0, len(data), seg):
            chunk = data[i:i + seg]
            keystream = self._core.encrypt_block(iv)[:len(chunk)]
            enc = _xor(chunk, keystream)
            out.extend(enc)
            iv = enc if encrypt else chunk
        return bytes(out)

    def _ofb(self, data):
        iv = self.iv
        out = bytearray()
        for i in range(0, len(data), 16):
            iv = self._core.encrypt_block(iv)
            out.extend(_xor(data[i:i + 16], iv))
        return bytes(out)

    def _ctr_block(self, counter):
        if self._counter is not None:
            prefix = getattr(self._counter, 'prefix', b'')
            length = 16 - len(prefix)
            return prefix + counter.to_bytes(length, 'big')
        nonce = _as_bytes(self.nonce or self.iv or b'')
        length = 16 - len(nonce)
        return nonce + counter.to_bytes(max(1, length), 'big')

    def _ctr(self, data):
        out = bytearray()
        counter = self._counter_value
        for i in range(0, len(data), 16):
            stream = self._core.encrypt_block(self._ctr_block(counter))
            out.extend(_xor(data[i:i + 16], stream))
            counter += 1
        return bytes(out)

    # ---- GCM 便捷接口 ----
    def update(self, aad):
        if self._gcm is None:
            raise ValueError('update 仅用于 AEAD 模式')
        self._gcm.update(_as_bytes(aad))

    def digest(self):
        if self._gcm is None:
            raise ValueError('digest 仅用于 AEAD 模式')
        return self._gcm.digest()

    def verify(self, tag):
        if self._gcm is None:
            raise ValueError('verify 仅用于 AEAD 模式')
        return self._gcm.verify(_as_bytes(tag))

    def encrypt_and_digest(self, data):
        if self._gcm is None:
            raise ValueError('encrypt_and_digest 仅用于 AEAD 模式')
        return self._gcm.encrypt_and_digest(_as_bytes(data))

    def decrypt_and_verify(self, data, tag):
        if self._gcm is None:
            raise ValueError('decrypt_and_verify 仅用于 AEAD 模式')
        return self._gcm.decrypt_and_verify(_as_bytes(data), _as_bytes(tag))


def new(key, mode, *args, **kwargs):
    return AESCipher(key, mode, *args, **kwargs)


def _rc4(key, data):
    key = _as_bytes(key)
    s = list(range(256))
    j = 0
    for i in range(256):
        j = (j + s[i] + key[i % len(key)]) & 0xff
        s[i], s[j] = s[j], s[i]
    i = j = 0
    out = bytearray()
    for byte in _as_bytes(data):
        i = (i + 1) & 0xff
        j = (j + s[i]) & 0xff
        s[i], s[j] = s[j], s[i]
        out.append(byte ^ s[(s[i] + s[j]) & 0xff])
    return bytes(out)


class ARC4Cipher:
    block_size = 1
    key_size = (5, 256)

    def __init__(self, key, *args, **kwargs):
        self._key = _as_bytes(key)

    def encrypt(self, data):
        return _rc4(self._key, data)

    def decrypt(self, data):
        return _rc4(self._key, data)


def ARC4_new(key, *args, **kwargs):
    return ARC4Cipher(key)


__all__ = [
    'AES', 'ARC4', 'MODE_ECB', 'MODE_CBC', 'MODE_CFB', 'MODE_OFB', 'MODE_CTR',
    'MODE_GCM', 'MODE_CCM', 'MODE_EAX', 'MODE_SIV', 'MODE_OPENPGP',
]


class _Module:
    def __init__(self, factory):
        self.new = factory
        self.block_size = 16


AES = _Module(new)
ARC4 = _Module(ARC4_new)
# 让 `AES.MODE_CBC` 之类常量可直接访问
for _name in ('MODE_ECB', 'MODE_CBC', 'MODE_CFB', 'MODE_OFB', 'MODE_CTR', 'MODE_OPENPGP',
              'MODE_CCM', 'MODE_EAX', 'MODE_SIV', 'MODE_GCM'):
    setattr(AES, _name, globals()[_name])
