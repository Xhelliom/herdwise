#!/usr/bin/env bash
# Live the newcomer's install: same blank container as test-fresh-install.sh, but it STAYS UP and the app
# opens in this machine's browser. Your own install (:8788, its service and state) is not touched.
#   scripts/try-fresh-install.sh            http://127.0.0.1:8789 (HERDWISE_TRY_PORT=<port> to change)
#   scripts/try-fresh-install.sh --stop     removes the container and everything in it
# HERDWISE_REF=<branch|tag|sha> installs that ref instead of the default branch. Needs docker and network.
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/fresh-install-common.sh
. scripts/fresh-install-common.sh
NAME=herdwise-try
PORT="${HERDWISE_TRY_PORT:-8789}"
exists() { docker container inspect "$NAME" >/dev/null 2>&1; }

case "${1:-}" in
  --stop)
    if exists; then docker rm -f "$NAME" >/dev/null; echo "removed $NAME"; else echo "nothing to remove: no $NAME container"; fi
    exit 0 ;;
  "") ;;
  *) echo "usage: $0 [--stop]" >&2; exit 2 ;;
esac
if exists; then
  echo "$NAME already exists ($(docker port "$NAME" 2>/dev/null | head -1)). Remove it first: $0 --stop" >&2
  exit 1
fi

# A half-done install is removed; a finished one stays.
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true' EXIT
# Published on this machine's loopback only. Not --network host: the container could then reach your real
# bridge on :8788.
fresh_install --init -p "127.0.0.1:$PORT:8790"

echo "== Door to this machine's browser"
# The bridge keeps its loopback bind; socat relays to it and answers the docker gateway (this host) only,
# so no other container gets a terminal.
docker exec "$NAME" sh -c 'apt-get install -y -qq socat >/dev/null'
gateway="$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.Gateway}}{{end}}' "$NAME")"
docker exec -d "$NAME" socat "TCP-LISTEN:8790,fork,reuseaddr,range=$gateway/32" TCP:127.0.0.1:8788
curl -fsS --retry 10 --retry-delay 1 --retry-all-errors -o /dev/null "http://127.0.0.1:$PORT/api/snapshot"
# A blank box has no repo to add as a first project.
run 'git init -q -b main demo && cd demo && echo "# demo" >README.md && git add . && git config user.name demo && git config user.email demo@example.invalid && git commit -qm init'
trap - EXIT

cat <<MSG

READY — open http://127.0.0.1:$PORT
(a private window shows the true first launch: your browser remembers an earlier try)
First project: Add a project, then type /home/u/demo (a sample repo made for this try).

For the help agent to answer, install Claude Code in the container and sign in yourself:
  docker exec -it -u u -w /home/u $NAME bash -c 'curl -fsSL https://claude.ai/install.sh | bash && ~/.local/bin/claude'

When done: $0 --stop
MSG
