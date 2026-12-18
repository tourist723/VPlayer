class Retry:
    """urllib3.util.retry.Retry 的最小占位实现（本层不做自动重试）。"""

    DEFAULT = None
    DEFAULT_ALLOWED_METHODS = frozenset(['HEAD', 'GET', 'PUT', 'DELETE', 'OPTIONS', 'TRACE'])

    def __init__(self, total=10, connect=None, read=None, redirect=None, status=None,
                 method_whitelist=None, allowed_methods=None, status_forcelist=None,
                 backoff_factor=0, backoff_max=120, raise_on_redirect=True,
                 raise_on_status=True, history=None, respect_retry_after_header=True,
                 remove_headers_on_redirect=None, **kwargs):
        self.total = total
        self.connect = connect
        self.read = read
        self.status = status
        self.redirect = redirect
        self.allowed_methods = allowed_methods if allowed_methods is not None else method_whitelist
        self.status_forcelist = status_forcelist or set()
        self.backoff_factor = backoff_factor
        self.backoff_max = backoff_max
        self.raise_on_redirect = raise_on_redirect
        self.raise_on_status = raise_on_status
        self.history = history or []

    @classmethod
    def from_int(cls, retries, redirect=True, default=None, **kwargs):
        if retries is None:
            retries = 3 if default is None else default
        if isinstance(retries, cls):
            return retries
        return cls(total=int(retries), redirect=int(retries), **kwargs)

    def new(self, **kw):
        params = dict(total=self.total, connect=self.connect, read=self.read,
                      status=self.status, redirect=self.redirect,
                      allowed_methods=self.allowed_methods,
                      status_forcelist=self.status_forcelist,
                      backoff_factor=self.backoff_factor)
        params.update(kw)
        return Retry(**params)

    def increment(self, method=None, url=None, response=None, error=None, **kwargs):
        return self

    def is_exhausted(self):
        return True

    def sleep(self, response=None):
        return None


Retry.DEFAULT = Retry()
