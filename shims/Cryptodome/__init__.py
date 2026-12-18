"""Cryptodome 兼容包：把 Cryptodome.* 指到 Crypto.*。"""
import sys

import Crypto
import Crypto.Cipher
import Crypto.Cipher.AES
import Crypto.Cipher.ARC4
import Crypto.Cipher.PKCS1_v1_5
import Crypto.Hash
import Crypto.Protocol.KDF
import Crypto.PublicKey
import Crypto.PublicKey.RSA
import Crypto.Signature
import Crypto.Signature.pkcs1_15
import Crypto.Util.Counter
import Crypto.Util.Padding
import Crypto.Util.strxor

_MAP = {
    'Cipher': Crypto.Cipher,
    'Cipher.AES': Crypto.Cipher.AES,
    'Cipher.ARC4': Crypto.Cipher.ARC4,
    'Cipher.PKCS1_v1_5': Crypto.Cipher.PKCS1_v1_5,
    'Hash': Crypto.Hash,
    'Protocol': Crypto.Protocol,
    'Protocol.KDF': Crypto.Protocol.KDF,
    'PublicKey': Crypto.PublicKey,
    'PublicKey.RSA': Crypto.PublicKey.RSA,
    'Signature': Crypto.Signature,
    'Signature.pkcs1_15': Crypto.Signature.pkcs1_15,
    'Util': Crypto.Util,
    'Util.Counter': Crypto.Util.Counter,
    'Util.Padding': Crypto.Util.Padding,
    'Util.strxor': Crypto.Util.strxor,
}
for _suffix, _mod in _MAP.items():
    sys.modules['Cryptodome.' + _suffix] = _mod
