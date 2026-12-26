#!/usr/bin/env python3
# SPDX-License-Identifier: LicenseRef-MITNC-1.1
# Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
"""Pack an extension folder into a signed .crx (CRX3), without a browser.

    ./pack-crx.py <extension folder> <private key .pem> <output .crx>

Needs only python3 and openssl. The key is an RSA or an elliptic curve (P-256) private key, with
no certificate; its type selects the signature. The extension ID is a hash of the public key:
the same key always gives the same ID, another key makes another extension.

Format: components/crx_file/crx3.proto in the Chromium sources.
"""
import hashlib
import io
import os
import struct
import subprocess
import sys
import zipfile

if len(sys.argv) != 4:
    sys.exit(__doc__)
folder, key, out = sys.argv[1:]


def openssl(*args, data=None):
    return subprocess.run(["openssl", *args], input=data, stdout=subprocess.PIPE, check=True).stdout


def varint(n):
    b = b""
    while n > 127:
        b += bytes([n & 127 | 128])
        n >>= 7
    return b + bytes([n])


def field(number, data):  # protobuf, length-delimited
    return varint(number << 3 | 2) + varint(len(data)) + data


# The archive: manifest.json at its root, sorted names, fixed dates and modes (deterministic).
buf = io.BytesIO()
with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    paths = sorted(os.path.join(d, f) for d, _, fs in os.walk(folder) for f in fs)
    for p in paths:
        name = os.path.relpath(p, folder).replace(os.sep, "/")
        info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
        info.compress_type = zipfile.ZIP_DEFLATED
        info.external_attr = 0o644 << 16
        with open(p, "rb") as f:
            z.writestr(info, f.read())
    if "manifest.json" not in z.namelist():
        sys.exit(f"no manifest.json in {folder}")
archive = buf.getvalue()

public_key = openssl("pkey", "-in", key, "-pubout", "-outform", "DER")
# Object identifiers at the start of the public key: rsaEncryption, id-ecPublicKey.
if bytes.fromhex("06092a864886f70d010101") in public_key[:32]:
    proof_field = 2  # sha256_with_rsa
elif bytes.fromhex("06072a8648ce3d0201") in public_key[:32]:
    proof_field = 3  # sha256_with_ecdsa
else:
    sys.exit("the key must be RSA or elliptic curve")

crx_id = hashlib.sha256(public_key).digest()[:16]
signed_data = field(1, crx_id)
message = b"CRX3 SignedData\x00" + struct.pack("<I", len(signed_data)) + signed_data + archive
signature = openssl("dgst", "-sha256", "-sign", key, data=message)
header = field(proof_field, field(1, public_key) + field(2, signature)) + field(10000, signed_data)

with open(out, "wb") as f:
    f.write(b"Cr24" + struct.pack("<II", 3, len(header)) + header + archive)
print(f"OK  id={''.join(chr(97 + int(c, 16)) for c in crx_id.hex())}  crx={out}")
