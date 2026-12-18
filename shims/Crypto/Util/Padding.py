"""Crypto.Util.Padding：PKCS#7 填充。"""


def pad(data, block_size, style='pkcs7'):
    data = data if isinstance(data, bytes) else str(data).encode('utf-8')
    if block_size <= 0:
        raise ValueError('block_size 必须为正')
    pad_len = block_size - (len(data) % block_size)
    return data + bytes([pad_len]) * pad_len


def unpad(data, block_size, style='pkcs7'):
    data = data if isinstance(data, bytes) else str(data).encode('utf-8')
    if not data:
        return data
    pad_len = data[-1]
    if pad_len < 1 or pad_len > block_size or pad_len > len(data):
        raise ValueError('Padding is incorrect.')
    if data[-pad_len:] != bytes([pad_len]) * pad_len:
        raise ValueError('Padding is incorrect.')
    return data[:-pad_len]
