#!/usr/bin/env bash
# Audit P6: the suites ran green on this exact commit, so they need not run again (gate and pre-push).
#   tests-passed.sh stamp        — before the suites: prints HEAD when the tree is clean, nothing otherwise.
#   tests-passed.sh record <sha> — after them, with that stamp: notes HEAD when it is still <sha> and clean, forgets otherwise.
#   tests-passed.sh              — exit 0 only when HEAD is the noted commit and the tree is still clean; any doubt → 1.
# The note is per checkout (git-path, so each worktree has its own) and never committed.
set -u
mark="$(git rev-parse --git-path collie-tests-passed 2>/dev/null)" || exit 1
head="$(git rev-parse --verify -q HEAD)" || exit 1
dirty="$(git status --porcelain 2>/dev/null)" || exit 1
if [ "${1:-}" = stamp ]; then
  [ -n "$dirty" ] || echo "$head"
  exit 0
fi
if [ "${1:-}" = record ]; then
  if [ -z "$dirty" ] && [ "${2:-}" = "$head" ]; then echo "$head" >"$mark"; else rm -f "$mark"; fi
  exit 0
fi
[ -z "$dirty" ] && [ -f "$mark" ] && [ "$(cat "$mark")" = "$head" ]
