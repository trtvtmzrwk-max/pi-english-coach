#!/bin/sh
# Runs the package on plain distribution images that have no Node, Python, or extra packages.
# Linux only; needs Docker, and Node on the host for the mock endpoint.
set -eu
cd "$(dirname "$0")/.."
package=$(dirname "$(dirname "$COACH_BIN")")
work=$(mktemp -d)
mkfifo "$work/hold"
node test/mock-server.ts < "$work/hold" > "$work/origin" &
exec 3> "$work/hold"
i=0
while [ ! -s "$work/origin" ]; do i=$((i + 1)); [ "$i" -lt 100 ]; sleep 0.1; done
origin=$(cat "$work/origin")

images='centos:7 debian:11-slim ubuntu:20.04 ubuntu:24.04 rockylinux:9-minimal fedora:latest'
log() { printf '%s/%s.log' "$work" "$(printf %s "$1" | tr -c 'a-z0-9.' _)"; }

pids=
for image in $images; do
  docker run --rm --network host -v "$package:/coach:ro" \
    -e "COACH_BASE_URL=$origin/v1" -e COACH_MODEL=mock -e COACH_API_KEY=test-key -e HOME=/tmp \
    "$image" /coach/bin/english-coach check > "$(log "$image")" 2>&1 &
  pids="$pids $!"
done
for pid in $pids; do wait "$pid" || :; done
exec 3>&-

failed=0
for image in $images; do
  # "check" prints this line only after the reply and the records have arrived.
  if grep -q '自動記錄錯誤：可以用' "$(log "$image")"; then
    echo "ok: $image"
  else
    echo "FAILED: $image"
    cat "$(log "$image")"
    failed=1
  fi
done
exit "$failed"
