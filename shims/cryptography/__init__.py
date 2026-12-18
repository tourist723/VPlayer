# -*- coding: utf-8 -*-
"""Mini cryptography hazmat shim.

Sources use:
  from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
  from cryptography.hazmat.backends import default_backend
  from cryptography.hazmat.primitives import hashes
Routed to our Crypto (pycryptodome-compatible) shim.
"""

__version__ = "0.5.1-shim"
