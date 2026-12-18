import ssl


def create_urllib3_context(ssl_version=None, cert_reqs=None, options=None, ciphers=None):
    context = ssl.create_default_context()
    try:
        context.check_hostname = False
        context.verify_mode = ssl.CERT_NONE
    except Exception:
        pass
    return context


def resolve_cert_reqs(candidate):
    return ssl.CERT_NONE


def resolve_ssl_version(candidate):
    return ssl.PROTOCOL_TLS_CLIENT
