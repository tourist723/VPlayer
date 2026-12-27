# -*- coding: utf-8 -*-
"""cachetools 兼容层（子集）：TTLCache / LRUCache / cached 等。

插件生态预装清单里有 cachetools，个别源用它缓存 token/列表。
这里用 dict + 时间戳实现插件实际用到的口径：容量上限淘汰最旧、
TTL 过期视为未命中。线程安全只做最基本的锁，够单源使用。
"""
import functools
import threading
import time

__all__ = ['Cache', 'LRUCache', 'TTLCache', 'cached', 'cachedmethod']


class Cache(dict):
    """dict 形态缓存，maxsize 超限时淘汰最旧插入项。"""

    def __init__(self, maxsize=128, *args, **kwargs):
        super(Cache, self).__init__()
        self.maxsize = maxsize
        self._lock = threading.RLock()
        if args or kwargs:
            self.update(*args, **kwargs)

    def __setitem__(self, key, value):
        with self._lock:
            if key in self:
                del self[key]
            super(Cache, self).__setitem__(key, value)
            while self.maxsize is not None and len(self) > self.maxsize:
                oldest = next(iter(self))
                del self[oldest]


class LRUCache(Cache):
    def __getitem__(self, key):
        with self._lock:
            value = super(LRUCache, self).__getitem__(key)
            # 命中后挪到队尾，淘汰时先走没人用的。
            del self[key]
            super(LRUCache, self).__setitem__(key, value)
            return value


class TTLCache(Cache):
    def __init__(self, maxsize=128, ttl=600, timer=time.monotonic, *args, **kwargs):
        self.ttl = ttl
        self._timer = timer
        self._expire = {}
        super(TTLCache, self).__init__(maxsize, *args, **kwargs)

    def __setitem__(self, key, value):
        with self._lock:
            super(TTLCache, self).__setitem__(key, value)
            self._expire[key] = self._timer() + self.ttl

    def __getitem__(self, key):
        with self._lock:
            if key in self._expire and self._expire[key] <= self._timer():
                self.pop(key, None)
                raise KeyError(key)
            return super(TTLCache, self).__getitem__(key)

    def __contains__(self, key):
        try:
            self[key]
            return True
        except KeyError:
            return False

    def get(self, key, default=None):
        try:
            return self[key]
        except KeyError:
            return default

    def pop(self, key, *args):
        self._expire.pop(key, None)
        return super(TTLCache, self).pop(key, *args)

    def expire(self):
        now = self._timer()
        dead = [k for k, t in list(self._expire.items()) if t <= now]
        for k in dead:
            self.pop(k, None)
        return dead


def _make_key(args, kwargs):
    return (args, tuple(sorted(kwargs.items())))


def cached(cache=None, key=None):
    def decorator(func):
        store = cache if cache is not None else LRUCache(maxsize=128)

        @functools.wraps(func)
        def wrapper(*args, **kwargs):
            k = key(*args, **kwargs) if key else _make_key(args, kwargs)
            try:
                return store[k]
            except KeyError:
                pass
            value = func(*args, **kwargs)
            try:
                store[k] = value
            except Exception:
                pass
            return value

        wrapper.cache = store
        return wrapper

    return decorator


def cachedmethod(cache, key=None):
    # 方法版：缓存挂在实例属性上（cache 是属性名或可调用取缓存的函数）。
    def decorator(func):
        @functools.wraps(func)
        def wrapper(self, *args, **kwargs):
            store = cache(self) if callable(cache) else getattr(self, cache)
            k = key(*args, **kwargs) if key else _make_key(args, kwargs)
            try:
                return store[k]
            except KeyError:
                pass
            value = func(self, *args, **kwargs)
            try:
                store[k] = value
            except Exception:
                pass
            return value

        return wrapper

    return decorator
