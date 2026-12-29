#!/usr/bin/env bash
# The repo's gate (`bun run check`). Typechecks always; runs the suites unless they already ran green
# (here or at the pre-push) on this very commit (scripts/tests-passed.sh) — CI stays the net. Its last line says which.
set -euo pipefail
cd "$(dirname "$0")/.."
bun run typecheck
(cd web && bun run typecheck)
sha="$(git rev-parse --short HEAD)"
if bash scripts/tests-passed.sh; then
  echo "check: typecheck green; tests skipped — they already ran green on $sha"
  exit 0
fi
tested="$(bash scripts/tests-passed.sh stamp)"
# `bun run test` includes the ctl suite, so a green here is every suite the pre-push would run.
bun run test
(cd web && bun run test)
bash scripts/tests-passed.sh record "$tested" || true
echo "check: typecheck and tests green — run here, $sha was not noted as tested"
