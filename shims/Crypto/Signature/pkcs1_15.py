"""Crypto.Signature.pkcs1_15：RSASSA-PKCS1-v1_5 签名/验签。"""

DIGEST_INFO = {
    'md5': '3020300c06082a864886f70d020505000410',
    'sha1': '3021300906052b0e03021a05000414',
    'sha256': '3031300d060960864801650304020105000420',
    'sha384': '3041300d060960864801650304020205000430',
    'sha512': '3051300d060960864801650304020305000440',
}


def _hash_name(message_hash):
    name = getattr(message_hash, 'name', None) or getattr(message_hash, '_name', None)
    if name:
        return name.replace('-', '').lower()
    try:
        size = len(message_hash.digest())
    except Exception:
        size = 0
    return {16: 'md5', 20: 'sha1', 32: 'sha256', 48: 'sha384', 64: 'sha512'}.get(size, 'sha256')


def _digest(message_hash):
    if hasattr(message_hash, 'digest'):
        return message_hash.digest()
    return bytes(message_hash)


class PKCS115_SigScheme:
    def __init__(self, key):
        self._key = key
        self._k = key.size_in_bytes()

    def sign(self, msg_hash):
        name = _hash_name(msg_hash)
        prefix = bytes.fromhex(DIGEST_INFO.get(name, DIGEST_INFO['sha256']))
        t = prefix + _digest(msg_hash)
        if self._k < len(t) + 11:
            raise ValueError('密钥长度不足')
        em = b'\x00\x01' + b'\xff' * (self._k - len(t) - 3) + b'\x00' + t
        m = int.from_bytes(em, 'big')
        return self._key._private_op(m).to_bytes(self._k, 'big')

    def verify(self, msg_hash, signature):
        name = _hash_name(msg_hash)
        prefix = bytes.fromhex(DIGEST_INFO.get(name, DIGEST_INFO['sha256']))
        t = prefix + _digest(msg_hash)
        try:
            sig = int.from_bytes(signature, 'big')
            m = self._key._public_op(sig)
            em = m.to_bytes(self._k, 'big')
        except Exception:
            raise ValueError('Invalid signature')
        expected = b'\x00\x01' + b'\xff' * (self._k - len(t) - 3) + b'\x00' + t
        if em != expected:
            raise ValueError('Invalid signature')
        return None


def new(key):
    return PKCS115_SigScheme(key)
