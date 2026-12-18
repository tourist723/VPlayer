import hashlib


class _Hash:
    def __init__(self, name, data=b''):
        self._name = name
        self._h = hashlib.new(name)
        if data:
            self._h.update(data if isinstance(data, bytes) else str(data).encode('utf-8'))

    @property
    def name(self):
        return self._name

    @property
    def oid(self):
        return ''

    @property
    def digest_size(self):
        return self._h.digest_size

    @property
    def block_size(self):
        return self._h.block_size

    def update(self, data):
        self._h.update(data if isinstance(data, bytes) else str(data).encode('utf-8'))
        return self

    def digest(self):
        return self._h.digest()

    def hexdigest(self):
        return self._h.hexdigest()

    def copy(self):
        clone = _Hash(self._name)
        clone._h = self._h.copy()
        return clone


def new_hash(name):
    def _new(data=b'', *args, **kwargs):
        return _Hash(name, data)
    return _new
