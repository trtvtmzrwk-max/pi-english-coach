#!/bin/sh
# Runs the full interactive session in a network namespace that has only loopback, and
# records every connection attempt. Linux only; needs sudo and strace.
# Usage: test/offline.sh <python with pyte>
set -eu
cd "$(dirname "$0")/.."
trace=$(mktemp -d)
wrapper=$trace/english-coach
printf '#!/bin/sh\nexec strace -f -qq -e trace=connect,sendto,sendmsg,sendmmsg -o "%s/trace.$$" "%s" "$@"\n' "$trace" "$COACH_BIN" > "$wrapper"
chmod +x "$wrapper"

sudo unshare --net sh -c '
  ip link set lo up
  if [ -n "$(ip route)" ]; then echo "network is not isolated" >&2; exit 1; fi
  exec setpriv --reuid="$1" --regid="$2" --clear-groups env HOME="$3" PATH="$4" COACH_BIN="$5" "$6" test/tui.py
' sh "$(id -u)" "$(id -g)" "$HOME" "$PATH" "$wrapper" "$1"

cat "$trace"/trace.* > "$trace/all"
grep -q 'connect(.*sin_addr=inet_addr("127.0.0.1")' "$trace/all" || { echo "the trace shows no request to the mock endpoint" >&2; exit 1; }
# Anything that is not the mock on 127.0.0.1, including a DNS query, is a failure.
if grep -E 'sa_family=AF_INET' "$trace/all" | grep -vE 'inet_addr\("127\.0\.0\.1"\)' || grep -E 'sin_port=htons\(53\)' "$trace/all"; then
  echo "the coach tried to reach something other than the configured endpoint" >&2
  exit 1
fi
echo "ok: only the configured endpoint was contacted"
