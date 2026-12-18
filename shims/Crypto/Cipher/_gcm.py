"""AES-GCM（NIST SP 800-38D）最小实现，供 Crypto.Cipher.AES 使用。"""
_R = 0xe1000000000000000000000000000000
_MASK = (1 << 128) - 1


def _gf_mul(x, y):
    z = 0
    v = y
    for i in range(128):
        if (x >> (127 - i)) & 1:
            z ^= v
        if v & 1:
            v = (v >> 1) ^ _R
        else:
            v >>= 1
    return z & _MASK


def _ghash(h, aad, ciphertext):
    y = 0
    for data in (aad, ciphertext):
        for i in range(0, len(data), 16):
            block = data[i:i + 16]
            if len(block) < 16:
                block = block + b'\x00' * (16 - len(block))
            y = _gf_mul(y ^ int.from_bytes(block, 'big'), h)
    lengths = (len(aad) * 8).to_bytes(8, 'big') + (len(ciphertext) * 8).to_bytes(8, 'big')
    y = _gf_mul(y ^ int.from_bytes(lengths, 'big'), h)
    return y


def _inc32(block):
    prefix, counter = block[:12], int.from_bytes(block[12:], 'big')
    return prefix + ((counter + 1) & 0xffffffff).to_bytes(4, 'big')


class GCM:
    def __init__(self, aes_core, nonce):
        self._aes = aes_core
        self.nonce = nonce
        self._aad = b''
        self._h = int.from_bytes(aes_core.encrypt_block(b'\x00' * 16), 'big')
        if len(nonce) == 12:
            self._j0 = nonce + b'\x00\x00\x00\x01'
        else:
            self._j0 = _ghash(self._h, b'', nonce).to_bytes(16, 'big')

    def update(self, aad):
        self._aad += aad or b''

    def _crypt(self, data):
        out = bytearray()
        counter = _inc32(self._j0)
        for i in range(0, len(data), 16):
            stream = self._aes.encrypt_block(counter)
            chunk = data[i:i + 16]
            out.extend(bytes(a ^ b for a, b in zip(chunk, stream)))
            counter = _inc32(counter)
        return bytes(out)

    def _tag(self, ciphertext):
        s = _ghash(self._h, self._aad, ciphertext)
        ek = int.from_bytes(self._aes.encrypt_block(self._j0), 'big')
        return (s ^ ek).to_bytes(16, 'big')

    def encrypt(self, data):
        return self._crypt(data)

    def decrypt(self, data):
        return self._crypt(data)

    def encrypt_and_digest(self, data):
        ct = self._crypt(data)
        return ct, self._tag(ct)

    def decrypt_and_verify(self, data, tag):
        expected = self._tag(data)
        if not _compare(expected, tag):
            raise ValueError('MAC check failed')
        return self._crypt(data)

    def digest(self):
        return self._tag(b'')

    def verify(self, tag):
        if not _compare(self._tag(b''), tag):
            raise ValueError('MAC check failed')
        return None


def _compare(a, b):
    if len(a) != len(b):
        return False
    result = 0
    for x, y in zip(a, b):
        result |= x ^ y
    return result == 0
