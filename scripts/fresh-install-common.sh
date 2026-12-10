#!/usr/bin/env bash
# The newcomer's install in a blank Debian container, shared by test-fresh-install.sh and
# try-fresh-install.sh: non-root user, no Bun, no Herdwise, Herdr from its official installer, then the
# README's one-liner (scripts/install.sh piped into sh, --local --yes --no-open: no
# Tailscale, no terminal, no browser).
# Sourced, from the repo root. HERDWISE_REF=<branch|tag|sha> installs that ref.

run() { docker exec -u u -w /home/u -e HERDWISE_REF="${HERDWISE_REF:-}" -e PATH=/home/u/.bun/bin:/home/u/.local/bin:/usr/local/bin:/usr/bin:/bin "$NAME" sh -c "$1"; }

# fresh_install [docker run options…] — into a new container called $NAME, left running.
fresh_install() {
  docker run -d --name "$NAME" "$@" "${FRESH_IMAGE:-debian:bookworm-slim}" sleep infinity >/dev/null
  # A blank box has no curl/git/unzip: a newcomer installs them first (the installer names them).
  docker exec "$NAME" sh -c 'apt-get update -qq && apt-get install -y -qq curl git unzip ca-certificates >/dev/null && useradd -m u'
  docker cp scripts/install.sh "$NAME:/tmp/install.sh"

  echo "== Herdr (official installer)"
  run 'curl -fsSL https://herdr.dev/install.sh | sh >/dev/null && herdr --version'
  echo "== Herdr server"
  run '(nohup herdr server >/tmp/herdr.log 2>&1 &); for i in 1 2 3 4 5 6 7 8 9 10; do herdr status 2>/dev/null | grep -q "status: running" && exit 0; sleep 1; done; echo "herdr server did not start" >&2; cat /tmp/herdr.log >&2; exit 1'
  echo "== Herdwise one-liner"
  run 'sh -s -- --local --yes --no-open </tmp/install.sh'
  echo "== The bridge answers"
  run 'curl -fsS --retry 10 --retry-delay 1 --retry-connrefused -o /dev/null -w "HTTP %{http_code}\n" http://127.0.0.1:8788/'
}
