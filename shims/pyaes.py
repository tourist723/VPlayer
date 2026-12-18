# -*- coding: utf-8 -*-
"""Tiny pyaes shim — only the CBC mode-of-operation API sources use:
    c = pyaes.AESModeOfOperationCBC(key, iv=iv)
    enc = c.encrypt(block) / dec = c.decrypt(block)
"""
from Crypto.Cipher import AES as _AES

class AESModeOfOperationCBC(object):
    def __init__(self, key, iv=None):
        if isinstance(key, str):
            key = key.encode("utf-8")
        if iv is None:
            iv = b"\x00" * 16
        elif isinstance(iv, str):
            iv = iv.encode("utf-8")
        self._c = _AES.new(key, _AES.MODE_CBC, iv=iv)

    def encrypt(self, block):
        if isinstance(block, str):
            block = block.encode("utf-8")
        return self._c.encrypt(block)

    def decrypt(self, block):
        if isinstance(block, str):
            block = block.encode("utf-8")
        return self._c.decrypt(block)
