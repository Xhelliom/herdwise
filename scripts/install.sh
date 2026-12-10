#!/bin/sh
# Herdwise installer — `curl -fsSL https://raw.githubusercontent.com/Xhelliom/herdwise/main/scripts/install.sh | sh`
# Checks the prerequisites (naming what's missing and how to get it), installs Bun if needed, installs the
# plugin, runs setup. Idempotent, no sudo, no telemetry: the only network calls are Bun's official
# installer (if Bun is missing) and `herdr plugin install` (GitHub).
#
#   --local     "try it here": no Tailscale, bridge on the loopback only, opened in this machine's browser
#   --tailnet   force the tailnet setup (default when Tailscale is connected)
#   --yes       answer yes to every question (start, open, herdr-app panel)
#   --no-open   scripted trial in a container: no browser, no "restart Herdr" note, no address printed
# HERDWISE_REF=<branch|tag|sha> installs that ref instead of the default branch (the CI test uses it).
# POSIX sh on purpose: it is piped into `sh`.
set -eu

PLUGIN_ID="herdr.herdwise"
REPO="Xhelliom/herdwise"
MODE=""
YES=0
OPEN=1
for a in "$@"; do
  case "$a" in
    --local) MODE=local ;;
    --tailnet) MODE=tailnet ;;
    --yes|-y) YES=1 ;;
    --no-open) OPEN=0 ;;
    -h|--help) sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown option: $a (try --help)" >&2; exit 2 ;;
  esac
done

have() { command -v "$1" >/dev/null 2>&1; }
say() { printf '%s\n' "$*"; }

# y/N question. --yes says yes; with no terminal to ask (piped, CI) the answer is no.
ask() {
  [ "$YES" = 1 ] && return 0
  [ -r /dev/tty ] || return 1
  printf '%s [y/N] ' "$1" >/dev/tty
  read -r reply </dev/tty || return 1
  case "$reply" in y|Y|yes|YES) return 0 ;; *) return 1 ;; esac
}

# Herdr runs plugin actions in the background: `invoke` prints JSON and returns at once. Wait for the
# run's log entry to finish and say what happened, so the next step never races the previous one.
run_action() {
  out="$(herdr plugin action invoke "$1" --plugin "$PLUGIN_ID")" || { say "$out" >&2; exit 1; }
  id="$(printf '%s' "$out" | sed -n 's/.*"log_id":"\([^"]*\)".*/\1/p' | head -1)"
  n=0
  while [ "$n" -lt 180 ]; do
    entry="$(herdr plugin log list 2>/dev/null | sed 's/},{/}\n{/g' | grep "\"log_id\":\"$id\"" || true)"
    case "$entry" in *'"status":"running"'*) ;; *) break ;; esac
    n=$((n + 1)); sleep 1
  done
  case "$entry" in
    *'"status":"failed"'*)
      say "✗ action '$1' failed:" >&2; printf '%s\n' "$entry" | sed 's/\\n/\n/g' >&2
      case "$entry" in *"No such file or directory"*) say "  hint: Herdr cannot find bun — restart the Herdr server from a shell where bun is on the PATH (herdr server stop)" >&2 ;; esac
      say "  (full logs: herdr plugin log list)" >&2; [ "${2:-}" = soft ] || exit 1 ;;
    *'"status":"running"'*) say "! action '$1' still running after 3 min — check: herdr plugin log list" >&2 ;;
    *) say "  ✓ $1" ;;
  esac
}

say "Herdwise installer"
say "Checking prerequisites…"
missing=0

if have git; then say "  ✓ git"; else
  say "  ✗ git        not found — install it with your package manager (https://git-scm.com/downloads)"; missing=1
fi

if have herdr; then
  say "  ✓ herdr      $(herdr --version 2>/dev/null || echo present)"
else
  say "  ✗ herdr      not found — Herdwise is a Herdr plugin: install Herdr (>= 0.7.0) from https://herdr.dev/docs/install, start it, re-run this"
  missing=1
fi

if have bun || [ -x "${BUN_INSTALL:-$HOME/.bun}/bin/bun" ]; then say "  ✓ bun"; else
  if have curl && ! have unzip; then say "  ✗ bun        not found, and its installer needs unzip — install unzip with your package manager"; missing=1
  elif have curl; then say "  - bun        not found — will be installed with Bun's official installer (https://bun.sh/install)"
  else say "  ✗ bun        not found, and curl is missing to fetch its installer — install curl, or Bun from https://bun.sh"; missing=1; fi
fi

tailnet_ok=0
if have tailscale && tailscale status >/dev/null 2>&1; then
  tailnet_ok=1; say "  ✓ tailscale  connected"
elif have tailscale; then
  say "  - tailscale  installed but not connected (tailscale up) — local trial mode meanwhile"
else
  say "  - tailscale  not found — optional: https://tailscale.com/download for phone access; local trial mode meanwhile"
fi

if [ "$missing" = 1 ]; then say; say "Install what is marked ✗ above, then run this command again." >&2; exit 1; fi

if [ -z "$MODE" ]; then if [ "$tailnet_ok" = 1 ]; then MODE=tailnet; else MODE=local; fi; fi
if [ "$MODE" = tailnet ] && [ "$tailnet_ok" = 0 ]; then
  say "! --tailnet needs a connected Tailscale (tailscale up)" >&2; exit 1
fi

# Bun: the official installer drops it in ~/.bun/bin. The PATH line it adds to your shell rc only
# helps new shells, so Herdr itself must be restarted from one (the build step needs bun on its PATH).
if ! have bun; then
  say; say "Installing Bun…"
  curl -fsSL https://bun.sh/install | bash
  PATH="${BUN_INSTALL:-$HOME/.bun}/bin:$PATH"; export PATH
  have bun || { say "Bun's installer ran but bun is not found; see https://bun.sh/docs/installation" >&2; exit 1; }
  [ "$OPEN" = 0 ] || say "  ! restart Herdr from a new shell so it sees bun on its PATH"
fi

say; say "Installing the plugin…"
if herdr plugin list 2>/dev/null | grep -q "$PLUGIN_ID"; then
  say "  ✓ $PLUGIN_ID already installed (update it later with: herdr plugin action invoke update --plugin $PLUGIN_ID)"
else
  # herdr confirms a remote plugin on stdin; under `curl | sh` stdin is this script, so ask on the terminal.
  if [ "$YES" = 1 ]; then herdr plugin install --yes ${HERDWISE_REF:+--ref "$HERDWISE_REF"} "$REPO"
  elif [ -r /dev/tty ]; then herdr plugin install ${HERDWISE_REF:+--ref "$HERDWISE_REF"} "$REPO" </dev/tty
  else say "✗ no terminal to confirm the plugin install — re-run with --yes (sh -s -- --yes)" >&2; exit 1; fi
fi

if [ "$MODE" = local ]; then
  # Before setup, so no tailscale serve mapping is ever made. Nothing to weaken: the bridge binds
  # 127.0.0.1 by default and SKIP_SERVE publishes nothing. Never overwrites an existing .env.
  cfg="$(herdr plugin config-dir "$PLUGIN_ID" 2>/dev/null || true)"
  if [ -n "$cfg" ] && mkdir -p "$cfg"; then
    if grep -q '^HERDWISE_SKIP_SERVE=1' "$cfg/.env" 2>/dev/null; then say "  ✓ local trial mode already set"
    else printf '\n# Local trial (scripts/install.sh --local): no tailnet front door. Delete to publish on Tailscale.\nHERDWISE_SKIP_SERVE=1\n' >>"$cfg/.env"
      say "  ✓ local trial mode: HERDWISE_SKIP_SERVE=1 written to $cfg/.env (bridge on 127.0.0.1 only)"; fi
  else
    say "✗ could not find the plugin config dir; refusing to go on, setup could publish on Tailscale" >&2; exit 1
  fi
fi

say; say "Setup…"
run_action setup

# herdr-app panel: an optional symlink into herdr-app's mods, then its own check. Skipped quietly if
# the plugin checkout can't be located.
if have herdr-app; then
  root="$(herdr plugin list 2>/dev/null | grep "$PLUGIN_ID" | sed -n 's/.*\[[a-z]*:\(\/[^]]*\)\].*/\1/p' | head -1)"
  mods="$HOME/.config/herdr-app/mods"
  if [ -n "$root" ] && [ -d "$root/herdr-app-mod" ]; then
    if [ "$(readlink "$mods/herdwise" 2>/dev/null)" = "$root/herdr-app-mod" ] || [ "$(readlink "$mods/collie" 2>/dev/null)" = "$root/herdr-app-mod" ]; then
      say; say "  ✓ herdr-app panel already installed"
    elif [ ! -e "$mods/herdwise" ] && ask "Install the Herdwise panel for herdr-app?"; then
      if mkdir -p "$mods" && ln -s "$root/herdr-app-mod" "$mods/herdwise" && herdr-app check "$mods/herdwise"; then :
      else say "! panel not installed — see herdr-app-mod/README.md"; fi
    fi
  fi
fi

say
if ask "Start Herdwise and open it in your browser now?"; then
  run_action start
  [ "$OPEN" = 0 ] || run_action open soft  # no browser (headless box) is not a failed install
else
  say "Ready. Start it: herdr plugin action invoke start --plugin $PLUGIN_ID"
  say "Then open it:   herdr plugin action invoke open --plugin $PLUGIN_ID"
fi
