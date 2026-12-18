# -*- coding: utf-8 -*-
"""Minimal hashes shim: Hash class + SHA1/SHA256/MD5/SHA512 algorithms."""
import hashlib as _hl

class HashAlgorithm(object):
    def __init__(self, name, digest_size):
        self.name = name
        self.digest_size = digest_size
        self.block_size = 64

class _Algo(HashAlgorithm):
    def __init__(self, name, digest_size):
        super().__init__(name, digest_size)

MD5 = lambda: _Algo("md5", 16)
SHA1 = lambda: _Algo("sha1", 20)
SHA256 = lambda: _Algo("sha256", 32)
SHA384 = lambda: _Algo("sha384", 48)
SHA512 = lambda: _Algo("sha512", 64)

class Hash(object):
    def __init__(self, algorithm):
        algo = algorithm() if callable(algorithm) else algorithm
        name = algo.name
        self._h = _hl.new(name)
        self.algorithm = algo

    def update(self, data):
        if isinstance(data, str):
            data = data.encode("utf-8")
        self._h.update(data)

    def finalize(self):
        return self._h.digest()

    def copy(self):
        h = Hash(self.algorithm)
        h._h = self._h.copy()
        return h
