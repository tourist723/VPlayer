"""Crypto.Cipher.PKCS1_v1_5：RSA PKCS#1 v1.5 加解密。"""
import os
import random

from Crypto.PublicKey import RSA


class PKCS115_Cipher:
    def __init__(self, key):
        if isinstance(key, dict):
            key = RSA._key_from_dict(key)
        self._key = key
        self._k = key.size_in_bytes()

    def can_encrypt(self):
        return True

    def can_decrypt(self):
        return self._key.has_private()

    def encrypt(self, message, randfunc=None):
        message = message if isinstance(message, bytes) else str(message).encode()
        k = self._k
        if len(message) > k - 11:
            raise ValueError('Message too long')
        ps_len = k - len(message) - 3
        rand = randfunc or os.urandom
        try:
            padding = rand(ps_len)
        except Exception:
            padding = bytes(random.randrange(1, 256) for _ in range(ps_len))
            rand = None
        if rand is not None and isinstance(padding, (bytes, bytearray)):
            padding = bytes(b if b else 1 for b in padding)
        block = b'\x00\x02' + bytes(padding) + b'\x00' + message
        m = int.from_bytes(block, 'big')
        c = self._key._public_op(m)
        return c.to_bytes(k, 'big')

    def decrypt(self, ciphertext, sentinel=None):
        ciphertext = ciphertext if isinstance(ciphertext, bytes) else bytes(ciphertext)
        k = self._k
        if len(ciphertext) != k:
            return sentinel
        c = int.from_bytes(ciphertext, 'big')
        try:
            m = self._key._private_op(c)
        except Exception:
            return sentinel
        block = m.to_bytes(k, 'big')
        if not block.startswith(b'\x00\x02'):
            return sentinel
        sep = block.find(b'\x00', 2)
        if sep < 10:
            return sentinel
        return block[sep + 1:]


def new(key, *args, **kwargs):
    return PKCS115_Cipher(key)
