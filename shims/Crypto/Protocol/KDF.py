"""Crypto.Protocol.KDF：PBKDF2。"""
import hashlib
import hmac


def _hash_name(hmac_hash_module):
    if hmac_hash_module is None:
        return 'sha1'
    name = getattr(hmac_hash_module, 'name', None)
    if name:
        return name
    mod_name = getattr(hmac_hash_module, '__name__', '') or ''
    tail = mod_name.rsplit('.', 1)[-1].lower()
    if tail in ('md5', 'sha1', 'sha256', 'sha384', 'sha512'):
        return tail
    return 'sha1'


def PBKDF2(password, salt, dkLen=16, count=1000, prf=None, hmac_hash_module=None):
    password = password if isinstance(password, bytes) else str(password).encode('utf-8')
    salt = salt if isinstance(salt, bytes) else str(salt).encode('utf-8')
    return hashlib.pbkdf2_hmac(_hash_name(hmac_hash_module), password, salt, int(count), int(dkLen))


def PBKDF1(password, salt, dkLen=16, count=1000, hashAlgo=None):
    password = password if isinstance(password, bytes) else str(password).encode('utf-8')
    salt = salt if isinstance(salt, bytes) else str(salt).encode('utf-8')
    name = _hash_name(hashAlgo)
    digest = hashlib.new(name, password + salt).digest()
    for _ in range(int(count) - 1):
        digest = hashlib.new(name, digest).digest()
    return digest[:dkLen]
