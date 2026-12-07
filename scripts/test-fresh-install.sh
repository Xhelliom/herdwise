#!/usr/bin/env bash
# Replays the newcomer's install in a blank Debian container (steps: fresh-install-common.sh), then
# removes it. Passes when the bridge answers on 127.0.0.1:8788 inside it.
#   scripts/test-fresh-install.sh              installs the default branch from GitHub
#   HERDWISE_REF=<sha> scripts/test-fresh-install.sh   installs that ref (CI passes the commit under test)
# Needs docker and network. ~2 min. To keep it running and look at the app: try-fresh-install.sh.
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/fresh-install-common.sh
. scripts/fresh-install-common.sh
NAME="herdwise-fresh-$$"
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true' EXIT

fresh_install --init
echo "FRESH INSTALL OK"
