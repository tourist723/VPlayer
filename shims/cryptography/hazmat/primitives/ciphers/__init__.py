# -*- coding: utf-8 -*-
"""Cipher/algorithms/modes shim backed by our Crypto shim (AES pure-python)."""
from Crypto.Cipher import AES as _AES

class algorithms:
    """Algorithm factories: algorithms.AES(key) -> bytes."""
    class AES(bytes):
        def __new__(cls, key):
            if isinstance(key, str):
                key = key.encode("utf-8")
            return super().__new__(cls, key)

    class ARC4(bytes):
        def __new__(cls, key):
            if isinstance(key, str):
                key = key.encode("utf-8")
            return super().__new__(cls, key)

class modes:
    """Mode factories."""
    class ECB(object):
        pass

    class CBC(object):
        def __init__(self, iv):
            if isinstance(iv, str):
                iv = iv.encode("utf-8")
            self.iv = iv

    class CFB(object):
        def __init__(self, iv, segment_size=128):
            if isinstance(iv, str):
                iv = iv.encode("utf-8")
            self.iv = iv
            self.segment_size = segment_size

    class OFB(object):
        def __init__(self, iv):
            if isinstance(iv, str):
                iv = iv.encode("utf-8")
            self.iv = iv

    class CTR(object):
        def __init__(self, nonce=None):
            self.nonce = nonce if not isinstance(nonce, str) else nonce.encode("utf-8")

class _CipherContext(object):
    def __init__(self, obj, mode, direction):
        self._obj = obj
        self._mode = mode
        self._dir = direction  # 1 encrypt, 2 decrypt

    def update(self, data):
        if isinstance(data, str):
            data = data.encode("utf-8")
        return self._obj.decrypt(data) if self._dir == 2 else self._obj.encrypt(data)

    def finalize(self):
        return b""

    # cryptography >= 3.2 API
    def cipher_context(self):
        return self

class Cipher(object):
    def __init__(self, algorithm, mode, backend=None):
        key = bytes(algorithm)
        mode_name = type(mode).__name__
        if mode_name == "ECB":
            self._impl = _AES.new(key, _AES.MODE_ECB)
        elif mode_name == "CBC":
            self._impl = _AES.new(key, _AES.MODE_CBC, iv=mode.iv)
        elif mode_name == "CFB":
            seg = getattr(mode, "segment_size", 128)
            self._impl = _AES.new(key, _AES.MODE_CFB, iv=mode.iv, segment_size=seg)
        elif mode_name == "OFB":
            self._impl = _AES.new(key, _AES.MODE_OFB, iv=mode.iv)
        elif mode_name == "CTR":
            nonce = getattr(mode, "nonce", None) or b"\x00" * 8
            from Crypto.Util import Counter as _C
            ctr = _C.new(128, initial_value=int.from_bytes(nonce, "big"))
            self._impl = _AES.new(key, _AES.MODE_CTR, counter=ctr)
        else:
            raise ValueError("vh shim: unsupported cipher mode " + mode_name)

    def encryptor(self):
        return _CipherContext(self._impl, None, 1)

    def decryptor(self):
        return _CipherContext(self._impl, None, 2)
