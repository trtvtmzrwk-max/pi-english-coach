#!/bin/sh
# Builds dist/pi-english-coach-<version>-linux-x64.tar.gz with the pi runtime included.
set -eu
cd "$(dirname "$0")/.."
. ./pi.lock
version=$(cat VERSION)
name=pi-english-coach-$version-linux-x64
cache=${PI_CACHE:-.cache}
archive=$cache/pi-$PI_VERSION-linux-x64.tar.gz
sha256() { if command -v sha256sum >/dev/null; then sha256sum "$@"; else shasum -a 256 "$@"; fi; }

mkdir -p "$cache"
[ -f "$archive" ] || curl -fL --retry 3 -o "$archive" \
  "https://github.com/earendil-works/pi/releases/download/v$PI_VERSION/pi-linux-x64.tar.gz"
actual=$(sha256 "$archive" | cut -d ' ' -f 1)
[ "$actual" = "$PI_SHA256" ] || { echo "Checksum mismatch for $archive" >&2; exit 1; }

rm -rf "dist/$name"
mkdir -p "dist/$name"
tar -xzf "$archive" -C "dist/$name"
mv "dist/$name/pi" "dist/$name/runtime"
rm -rf "dist/$name/runtime/docs" "dist/$name/runtime/examples"
cp -R bin coach VERSION README.md LICENSE THIRD_PARTY_NOTICES.md "dist/$name/"

# Fixed order, owner, and time, so the same source gives the same archive on GNU tar.
if tar --version 2>/dev/null | grep -q GNU; then
  tar --sort=name --owner=0 --group=0 --numeric-owner --mtime='2026-01-01 00:00:00Z' -C dist -cf - "$name" | gzip -n > "dist/$name.tar.gz"
else
  tar -C dist -czf "dist/$name.tar.gz" "$name"
fi
cd dist
sha256 "$name.tar.gz" > "$name.tar.gz.sha256"
cat "$name.tar.gz.sha256"
