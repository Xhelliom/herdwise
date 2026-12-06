#!/usr/bin/env bash
# Replays the newcomer's install in a blank Debian container: non-root user, no Bun, no Herdwise,
# Herdr from its official installer, then the README's one-liner (scripts/install.sh piped into sh,
# --local --yes: no Tailscale, no terminal). Passes when the bridge answers on 127.0.0.1:8788.
#   scripts/test-fresh-install.sh              installs the default branch from GitHub
#   HERDWISE_REF=<sha> scripts/test-fresh-install.sh   installs that ref (CI passes the commit under test)
# Needs docker and network. ~2 min.
set -euo pipefail
cd "$(dirname "$0")/.."
IMAGE="${FRESH_IMAGE:-debian:bookworm-slim}"
NAME="herdwise-fresh-$$"
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true' EXIT

docker run -d --name "$NAME" "$IMAGE" sleep 900 >/dev/null
# A blank box has no curl/git/unzip: a newcomer installs them first (the installer names them).
docker exec "$NAME" sh -c 'apt-get update -qq && apt-get install -y -qq curl git unzip ca-certificates >/dev/null && useradd -m u'
docker cp scripts/install.sh "$NAME:/tmp/install.sh"

run() { docker exec -u u -w /home/u -e HERDWISE_REF="${HERDWISE_REF:-}" -e PATH=/home/u/.bun/bin:/home/u/.local/bin:/usr/local/bin:/usr/bin:/bin "$NAME" sh -c "$1"; }

echo "== Herdr (official installer)"
run 'curl -fsSL https://herdr.dev/install.sh | sh >/dev/null && herdr --version'
echo "== Herdr server"
run '(nohup herdr server >/tmp/herdr.log 2>&1 &); for i in 1 2 3 4 5 6 7 8 9 10; do herdr status 2>/dev/null | grep -q "status: running" && exit 0; sleep 1; done; echo "herdr server did not start" >&2; cat /tmp/herdr.log >&2; exit 1'
echo "== Herdwise one-liner"
run 'sh -s -- --local --yes </tmp/install.sh'
echo "== The bridge answers"
run 'curl -fsS -o /dev/null -w "HTTP %{http_code}\n" http://127.0.0.1:8788/'
echo "FRESH INSTALL OK"
