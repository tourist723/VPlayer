"""离线校验第三方源兼容层：不依赖 iOS、不访问外网。

用法：python tests/check_shims.py
覆盖：requests/urllib3/curl_cffi 语义（本地 HTTP 服务）、base.spider 基类、
bs4 选择器、lxml XPath 子集、pyquery 链式 API、Crypto AES/ARC4/Hash/RSA。
"""
import gzip
import json
import os
import random
import sys
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'shims'))
sys.path.insert(0, ROOT)


class _Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def _send(self, code, body=b'', headers=None):
        self.send_response(code)
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.startswith('/json'):
            body = json.dumps({'ok': 1, 'ua': self.headers.get('User-Agent', '')}).encode()
            self._send(200, body, {'Content-Type': 'application/json; charset=utf-8'})
        elif self.path.startswith('/gbk'):
            self._send(200, '中文页面'.encode('gbk'), {'Content-Type': 'text/html'})
        elif self.path.startswith('/gzip'):
            raw = gzip.compress('压缩内容'.encode('utf-8'))
            self._send(200, raw, {'Content-Type': 'text/html; charset=utf-8', 'Content-Encoding': 'gzip'})
        elif self.path.startswith('/setcookie'):
            self._send(200, b'ok', {'Set-Cookie': 'sid=abc123; Path=/', 'Content-Type': 'text/plain'})
        elif self.path.startswith('/needcookie'):
            self._send(200, ('cookie=' + str(self.headers.get('Cookie'))).encode(),
                       {'Content-Type': 'text/plain'})
        elif self.path.startswith('/redir'):
            self._send(302, b'', {'Location': '/final'})
        elif self.path.startswith('/final'):
            self._send(200, b'final', {'Content-Type': 'text/plain'})
        else:
            self._send(404, b'miss')

    def do_POST(self):
        size = int(self.headers.get('Content-Length') or 0)
        raw = self.rfile.read(size)
        body = ('ctype=%s;body=%s' % (self.headers.get('Content-Type', ''),
                                      raw.decode('utf-8', 'replace'))).encode()
        self._send(200, body, {'Content-Type': 'text/plain'})


def _start_server():
    server = HTTPServer(('127.0.0.1', 0), _Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, 'http://127.0.0.1:%d' % server.server_address[1]


def _is_prime(n):
    if n < 2:
        return False
    for p in (2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37):
        if n % p == 0:
            return n == p
    d, s = n - 1, 0
    while d % 2 == 0:
        d //= 2
        s += 1
    for _ in range(16):
        a = random.randrange(2, n - 1)
        x = pow(a, d, n)
        if x in (1, n - 1):
            continue
        for _ in range(s - 1):
            x = pow(x, 2, n)
            if x == n - 1:
                break
        else:
            return False
    return True


def _prime(bits):
    while True:
        n = random.getrandbits(bits) | (1 << (bits - 1)) | 1
        if _is_prime(n):
            return n


def main():
    server, base = _start_server()
    checks = []

    def check(name, fn):
        try:
            fn()
            checks.append((name, True, ''))
        except Exception as e:  # noqa: BLE001
            checks.append((name, False, str(e)))

    # ---------- requests ----------
    def requests_json():
        import requests
        r = requests.get(base + '/json', headers={'User-Agent': 'UA/1'})
        assert r.status_code == 200 and r.ok, r.status_code
        assert r.json() == {'ok': 1, 'ua': 'UA/1'}, r.json()

    def requests_params():
        from requests import Request
        url = Request(url=base + '/json', params={'a': 1, 'b': 'x'}).prepare().url
        assert url.endswith('/json?a=1&b=x'), url
        assert requests_get_json(base)['ok'] == 1
    def requests_encoding():
        from requests import get
        r = get(base + '/gbk')
        assert '中文页面' in r.text, r.text
        assert r.apparent_encoding in ('gb18030', 'gbk'), r.apparent_encoding

    def requests_gzip():
        from requests import get
        assert get(base + '/gzip').text == '压缩内容'

    def requests_cookie():
        from requests import Session, get
        s = Session()
        s.get(base + '/setcookie')
        assert s.cookies.get('sid') == 'abc123', s.cookies.get_dict()
        assert 'sid=abc123' in s.get(base + '/needcookie').text
        assert 'sid=abc123' not in get(base + '/needcookie').text

    def requests_redirect():
        from requests import get
        r = get(base + '/redir', allow_redirects=False)
        assert r.status_code == 302 and r.headers['Location'] == '/final', r.status_code
        r2 = get(base + '/redir', allow_redirects=True)
        assert r2.status_code == 200 and r2.text == 'final'

    def requests_post():
        from requests import post
        r = post(base + '/post', data={'a': 1})
        assert 'application/x-www-form-urlencoded' in r.text and 'a=1' in r.text, r.text
        r2 = post(base + '/post', json={'b': 2})
        assert 'application/json' in r2.text and '"b": 2' in r2.text, r2.text

    def requests_iter():
        from requests import get
        r = get(base + '/json')
        data = b''.join(r.iter_content(4))
        assert json.loads(data.decode())['ok'] == 1

    def urllib3_api():
        import urllib3
        from requests.adapters import HTTPAdapter
        from requests.packages.urllib3.util.retry import Retry
        r = urllib3.PoolManager().request('GET', base + '/json')
        assert r.status == 200 and json.loads(r.data.decode())['ok'] == 1
        assert issubclass(urllib3.exceptions.InsecureRequestWarning, Warning)
        urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)
        retry = Retry(total=3, status_forcelist=[500])
        assert HTTPAdapter(max_retries=retry).max_retries.total == 3

    def curl_cffi_api():
        from curl_cffi import requests as crequests
        import cloudscraper
        assert crequests.Session(impersonate='chrome').get(base + '/json').json()['ok'] == 1
        assert cloudscraper.create_scraper(browser={'browser': 'chrome'}).get(base + '/json').json()['ok'] == 1

    # ---------- base.spider ----------
    def spider_http():
        from base.spider import Spider
        sp = Spider()
        sp.http = {'User-Agent': 'Bench/2'}
        sp.headers = {'X-From-Source': '1'}
        r = sp.fetch(base + '/json')
        assert r.json()['ua'] == 'Bench/2', r.json()
        assert '"z": 9' in sp.post(base + '/post', json={'z': 9}).text
        # TVBox 源常用 fetch(method='POST', data=...) 与毫秒超时
        r = sp.fetch(base + '/post', method='POST', data={'q': 1}, timeout=30000)
        assert 'q=1' in r.text, r.text
        empty = sp.fetch('http://127.0.0.1:1/none')
        assert not empty and empty.status_code == 0 and empty.json() == {}

    def spider_cache():
        from base.spider import Spider
        sp = Spider()
        assert sp.getCache('k') is None
        sp.setCache('k', 1)
        assert sp.getCache('k') == 1
        sp.delCache('k')
        assert sp.getCache('k') is None
        assert sp.getProxyUrl() == '' and sp.getDependence() == []
        assert sp.getName() == 'Spider'

    # ---------- bs4 ----------
    def bs4_selectors():
        from bs4 import BeautifulSoup
        html = ('<html><head><title>T</title></head><body><div class="list">'
                '<a href="/a" class="item x" data-id="1">A<span>1</span></a>'
                '<a href="/b" class="item">B</a></div><img data-src="pic.jpg"></body></html>')
        soup = BeautifulSoup(html, 'html.parser')
        assert soup.title.get_text() == 'T'
        links = soup.select('div.list a.item')
        assert len(links) == 2, len(links)
        assert links[0]['href'] == '/a' and links[0].get('class') == ['item', 'x']
        assert soup.select_one('a[href^="/b"]').text == 'B'
        assert links[0].text == 'A1'
        assert soup.select('a[href*="/a"]')[0]['data-id'] == '1'
        assert soup.find_all('a', class_='item')[1].text == 'B'
        assert soup.find('div', attrs={'class': 'list'}) is not None
        assert len(soup.select('.list > a')) == 2
        assert len(soup.select('div.list a:last-child')) == 1

    # ---------- lxml ----------
    def lxml_xpath():
        from lxml import etree
        html = ('<html><head><title>T</title></head><body><div class="list">'
                '<a href="/a" title="A"><img src="1.jpg" data-original="o1.jpg"></a>'
                '<a href="/b" title="B"><img src="2.jpg"></a></div>'
                '<div class="module-item-note">note</div></body></html>')
        root = etree.HTML(html)
        assert root.xpath('//title/text()')[0] == 'T'
        assert root.xpath('//div[@class="list"]/a/@href') == ['/a', '/b']
        assert root.xpath('//a/img/@src') == ['1.jpg', '2.jpg']
        assert root.xpath('//a/img/@data-original') == ['o1.jpg']
        assert root.xpath('//div[contains(@class,"module-item-note")]/text()')[0] == 'note'
        first = root.xpath('//a')[0]
        assert first.xpath('./@href')[0] == '/a'
        assert first.xpath('.//img/@src')[0] == '1.jpg'
        assert 'href="/a"' in etree.tostring(first, encoding='unicode')

    # ---------- pyquery ----------
    def pyquery_chain():
        from pyquery import PyQuery as pq
        d = pq('<html><body><div class="list"><a href="/a">A</a>'
               '<a href="/b">B</a></div></body></html>')
        assert len(d('a')) == 2
        assert d('a').eq(0).attr('href') == '/a'
        assert [x.text() for x in d('a').items()] == ['A', 'B']
        assert d('div.list').find('a').length == 2
        assert d('a').parent().attr('class') == 'list'
        assert d('a').eq(1).html() == 'B'

    # ---------- Crypto ----------
    def crypto_aes():
        from Crypto.Cipher import AES
        key = bytes.fromhex('000102030405060708090a0b0c0d0e0f')
        pt = bytes.fromhex('00112233445566778899aabbccddeeff')
        ct = AES.new(key, AES.MODE_ECB).encrypt(pt)
        assert ct.hex() == '69c4e0d86a7b0430d8cdb78070b4c55a', ct.hex()
        assert AES.new(key, AES.MODE_ECB).decrypt(ct) == pt
        iv = bytes.fromhex('000102030405060708090a0b0c0d0e0f')
        cbc_key = bytes.fromhex('2b7e151628aed2a6abf7158809cf4f3c')
        cbc_pt = bytes.fromhex('6bc1bee22e409f96e93d7e117393172a')
        cbc_ct = AES.new(cbc_key, AES.MODE_CBC, iv).encrypt(cbc_pt)
        assert cbc_ct.hex() == '7649abac8119b246cee98e9b12e9197d', cbc_ct.hex()
        assert AES.new(cbc_key, AES.MODE_CBC, iv).decrypt(cbc_ct) == cbc_pt

    def crypto_gcm():
        from Crypto.Cipher import AES
        key, nonce = b'\x00' * 16, b'\x00' * 12
        ct, tag = AES.new(key, AES.MODE_GCM, nonce=nonce).encrypt_and_digest(b'')
        assert ct == b'' and tag.hex() == '58e2fccefa7e3061367f1d57a4e7455a', tag.hex()
        assert AES.new(key, AES.MODE_GCM, nonce=nonce).decrypt_and_verify(ct, tag) == b''

    def crypto_misc():
        from Crypto.Cipher import ARC4
        from Crypto.Util.Padding import pad, unpad
        from Crypto.Hash import MD5
        assert ARC4.new(b'Key').encrypt(b'Plaintext').hex().upper() == 'BBF316E8D940AF0AD3'
        assert unpad(pad(b'abc', 16), 16) == b'abc'
        assert MD5.new(b'abc').hexdigest() == '900150983cd24fb0d6963f7d28e17f72'

    def crypto_rsa_sign():
        from Crypto.Hash import SHA256
        from Crypto.PublicKey import RSA
        from Crypto.Signature import pkcs1_15
        p, q = _prime(256), _prime(256)
        n = p * q
        e = 65537
        d = pow(e, -1, (p - 1) * (q - 1))
        key = RSA.construct((n, e, d))
        digest = SHA256.new(b'message')
        sig = pkcs1_15.new(key).sign(digest)
        assert pkcs1_15.new(key.publickey()).verify(digest, sig) is None
        try:
            pkcs1_15.new(key.publickey()).verify(SHA256.new(b'other'), sig)
            raise AssertionError('验签应失败')
        except ValueError:
            pass

    # ---------- cryptography hazmat ----------
    def cryptography_hazmat():
        from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
        from cryptography.hazmat.backends import default_backend
        from cryptography.hazmat.primitives import hashes
        key = bytes.fromhex('2b7e151628aed2a6abf7158809cf4f3c')
        iv = bytes.fromhex('000102030405060708090a0b0c0d0e0f')
        pt = bytes.fromhex('6bc1bee22e409f96e93d7e117393172a')
        enc = Cipher(algorithms.AES(key), modes.CBC(iv), backend=default_backend()).encryptor()
        ct = enc.update(pt) + enc.finalize()
        assert ct.hex() == '7649abac8119b246cee98e9b12e9197d', ct.hex()
        dec = Cipher(algorithms.AES(key), modes.CBC(iv), backend=default_backend()).decryptor()
        assert dec.update(ct) + dec.finalize() == pt
        h = hashes.Hash(hashes.SHA256())
        h.update(b'abc')
        assert h.finalize().hex() == 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'

    # ---------- pyaes ----------
    def pyaes_cbc():
        import pyaes
        key = bytes.fromhex('2b7e151628aed2a6abf7158809cf4f3c')
        iv = bytes.fromhex('000102030405060708090a0b0c0d0e0f')
        pt = bytes.fromhex('6bc1bee22e409f96e93d7e117393172a')
        c = pyaes.AESModeOfOperationCBC(key, iv=iv)
        assert c.encrypt(pt).hex() == '7649abac8119b246cee98e9b12e9197d'
        d = pyaes.AESModeOfOperationCBC(key, iv=iv)
        assert d.decrypt(bytes.fromhex('7649abac8119b246cee98e9b12e9197d')) == pt

    # ---------- python2 shims ----------
    def py2_shims():
        from urllib2 import Request, build_opener, HTTPCookieProcessor, urlopen
        r = urlopen(base + '/json', timeout=5)
        assert r.status == 200
        import json as _j
        assert _j.loads(r.read().decode())['ok'] == 1
        from HTMLParser import HTMLParser
        assert HTMLParser().unescape('&lt;a&gt;&amp;b;') == '<a>&b;'
        from urlparse import urlparse, urljoin, parse_qs
        assert urlparse('http://x.example/y?a=1').path == '/y'
        assert urljoin('http://x.example/y', 'z') == 'http://x.example/z'
        assert parse_qs('a=1&a=2&b=3')['a'] == ['1', '2']

    check('requests 基础 JSON/UA', requests_json)
    check('requests params 合并', requests_params)
    check('requests 编码猜测与覆写', requests_encoding)
    check('requests gzip 解压', requests_gzip)
    check('requests Session Cookie', requests_cookie)
    check('requests 重定向开关', requests_redirect)
    check('requests POST 表单/JSON', requests_post)
    check('requests iter_content', requests_iter)
    check('urllib3/adapters/Retry', urllib3_api)
    check('curl_cffi/cloudscraper 别名', curl_cffi_api)
    check('base.spider fetch/post/空响应桩', spider_http)
    check('base.spider 缓存/辅助方法', spider_cache)
    check('bs4 选择器与文本', bs4_selectors)
    check('lxml XPath 子集', lxml_xpath)
    check('pyquery 链式 API', pyquery_chain)
    check('Crypto AES ECB/CBC', crypto_aes)
    check('Crypto AES-GCM', crypto_gcm)
    check('Crypto ARC4/Padding/MD5', crypto_misc)
    check('Crypto RSA 签名验签', crypto_rsa_sign)
    check('cryptography hazmat AES-CBC/Hash', cryptography_hazmat)
    check('pyaes CBC', pyaes_cbc)
    check('py2 urllib2/HTMLParser/urlparse', py2_shims)

    server.shutdown()
    width = max(len(name) for name, _, _ in checks)
    failed = 0
    for name, ok, err in checks:
        if not ok:
            failed += 1
        print(('PASS ' if ok else 'FAIL ') + name.ljust(width) + ('' if ok else '  -> ' + err))
    print('---')
    print('%d/%d 通过' % (len(checks) - failed, len(checks)))
    return 1 if failed else 0


def requests_get_json(base):
    import requests
    return requests.get(base + '/json').json()


if __name__ == '__main__':
    sys.exit(main())
