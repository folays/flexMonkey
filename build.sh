#!/bin/bash
# SPDX-License-Identifier: LicenseRef-MITNC-1.1
# Rights-Reserved: TDM reserved under EU 2019/790 Art. 4(3), subject to LICENSE
# Build flexMonkey.
#
#   ./build.sh          dist/flexMonkey-<version>_unsigned.zip, and if _keys/flexMonkey.pem exists,
#                       dist/flexMonkey-<version>_signed-<your user name>.crx
#   ./build.sh --bump   same, after adding 1 to the last number of "version" in the manifest
#
# The zip is deterministic (sorted names, fixed dates and modes): the same sources always give
# the same bytes, so a release zip can be compared with a local build.
# The .crx is signed with your own private key (never committed: _keys/ is ignored), so the
# extension ID never changes. Install it by dragging it onto the chrome://extensions page itself.
set -e
cd "$(dirname "$0")"

if [ "$1" = "--bump" ]; then
  python3 - <<'EOF'
import json, re
p = "extension/manifest.json"
s = open(p).read()
v = json.loads(s)["version"]
parts = v.split(".")
parts[-1] = str(int(parts[-1]) + 1)
nv = ".".join(parts)
open(p, "w").write(re.sub(r'"version":\s*"[^"]*"', f'"version": "{nv}"', s, count=1))
print(f"version {v} -> {nv}")
EOF
fi

mkdir -p dist
OUT=dist/flexMonkey-$(python3 -c 'import json; print(json.load(open("extension/manifest.json"))["version"])')
python3 - "${OUT}_unsigned.zip" <<'EOF'
import os, sys, zipfile
out = sys.argv[1]
names = sorted(
    os.path.join(d, f) for d, _, fs in os.walk("extension") for f in fs
)
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for n in names:
        info = zipfile.ZipInfo(n.replace(os.sep, "/"), date_time=(1980, 1, 1, 0, 0, 0))
        info.compress_type = zipfile.ZIP_DEFLATED
        info.external_attr = 0o644 << 16
        z.writestr(info, open(n, "rb").read())
print("OK  zip=" + out)
EOF
sha256sum "${OUT}_unsigned.zip"

if [ -f _keys/flexMonkey.pem ]; then
  # Chromium writes extension.crx next to the extension folder.
  rm -f extension.crx
  chromium --pack-extension="$PWD/extension" --pack-extension-key="$PWD/_keys/flexMonkey.pem" --no-message-box
  CRX="${OUT}_signed-$(id -un).crx"
  mv extension.crx "$CRX"
  # Extension ID = first 128 bits of sha256(public key DER), hex digits mapped 0-f -> a-p.
  ID=$(openssl rsa -in _keys/flexMonkey.pem -pubout -outform DER 2>/dev/null | sha256sum | head -c 32 | tr '0-9a-f' 'a-p')
  echo "OK  id=$ID  crx=$CRX"
  echo ">>> drag $CRX onto the chrome://extensions page, check the version on the card"
fi
