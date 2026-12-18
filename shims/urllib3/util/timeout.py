class Timeout:
    def __init__(self, total=None, connect=None, read=None):
        self.total = total
        self.connect = connect
        self.read = read

    @classmethod
    def from_float(cls, timeout):
        if isinstance(timeout, cls):
            return timeout
        return cls(total=timeout)

    def clone(self):
        return Timeout(self.total, self.connect, self.read)

    @property
    def read_timeout(self):
        return self.read if self.read is not None else self.total

    @property
    def connect_timeout(self):
        return self.connect if self.connect is not None else self.total

    def __float__(self):
        return float(self.total or 0)
