# Manage & update

**Status:** ✅ decided — Herdwise usage guide

Part of [`README.md`](../../README.md), which is its table of contents.

## Back up your data

**Settings → Backup → Download backup** saves everything Herdwise persists, **deliverables included**, as
one file, `herdwise-backup-YYYY-MM-DD.json`. The screen says roughly how much it will weigh. No terminal,
no `scp` — it downloads to the device you're holding. The bridge first writes the file under its state dir
(`backups/`, so it needs that much free disk), then your browser saves it like any download: a cut one is
reported as failed, never kept as a good file, and can be resumed for an hour. The temporary file goes
after that hour, or when you take the next backup. From a script it's `GET /api/backup`, gated like a
write (it hands over every durable byte the plugin owns, push subscription keys included), so a read-only
device can't take one.

**Settings → Backup → Restore…** reads one back: pick the file, then tap again to confirm — it
replaces the board and every stored preference. The file goes up in slices, with the progress on the
button, to a temporary file the bridge always erases. The bridge then checks it from end to end — a
truncated file or a forbidden path is refused with nothing written — and exports the CURRENT state to `<state dir>/backups/pre-import-<timestamp>.json` and names that file in the
result, deliverables included; if that safety export fails (a full disk, say), the import is abandoned rather than run without a net. The
restore is a merge, not a wipe: a table present in the file replaces that table, a table absent from
it is left alone, files are overwritten by path and none are deleted. Cards are live immediately
(the board reads SQLite per request), but snooze / notification prefs / push subscriptions were
loaded into memory at boot, so finish with:

```bash
herdr plugin action invoke restart --plugin herdr.herdwise
```

(Under herdr-core alone, see [Under herdr-core](#under-herdr-core-hc) below.)

The format, version `2`: one JSON value per line, written and read as it goes, so its size is not limited
by memory.

```jsonc
{"kind":"collie-board-backup","version":2,"exportedAt":"2026-12-22T09:41:12.000Z"}
// Every table of board.db, then each of its rows: cards, sessions, reviews, the journal, repo
// preferences. Rows rather than the file's bytes — the database is open with WAL, so a byte copy
// taken mid-write would be torn. A table added later is in the backup without anyone listing it.
{"table":"card"}
{"table":"card","row":{"id":"…","title":"…"}}
// Everything else under the state dir — deliverables, uploads, notify-prefs.json, audit.log… — in
// base64 pieces of 768 KB, closed by a line with the size. `"dropped":true` instead of a size: the
// file changed while being read, forget the pieces before.
{"file":"deliverables/<card>/shot.png","data":"iVBORw0…"}
{"file":"deliverables/<card>/shot.png","size":48213}
// This browser's preferences — theme, display prefs, push opt-out, board repo scope.
{"client":{"collie:theme":"dark"}}
// Always last. Without it the file is truncated, and refused.
{"end":{"rows":1204,"files":87,"bytes":2147483648,"skipped":[]}}
```

Left out: the raw database, `node.toml` and `peers.toml` (pairing secrets), `backups/`, `voice-previews/`
and `voice-journal/`.

```bash
jq -r 'select(.table=="card" and .row.title=="My card").row.spec' herdwise-backup-….json    # one spec back
jq -j 'select(.file=="snooze.json" and .data).data | @base64d' herdwise-backup-….json       # one text file
```

A version `1` backup (a single JSON document) still restores.

JSON rather than a tarball on purpose: no dependency, nothing shelled out, and a backup you can read
with `jq` when what you actually need is one card's spec back. A backup from an older Herdwise
restores fine (unknown tables and columns are skipped on both sides); one from a *newer* version is
refused rather than half-applied. Treat the file as sensitive: it carries card specs, the audit log
and push subscription keys, exactly like the 0700 state dir it came from — and `backups/` beneath
that state dir holds the same, one file per import. Turning on board sharing writes one there too,
with the tables only: sharing overwrites no file.

## Stop or uninstall

Pause the bridge without removing anything (a later `start` brings it right back):

```bash
scripts/herdwise-ctl.sh stop      # or: herdr plugin action invoke stop --plugin herdr.herdwise
```

To tear the service down completely — stop + disable it, remove the `systemd --user` unit, and remove
Herdwise's own `tailscale serve` mapping (port-scoped, so other tailnet mappings on the host survive) —
use `uninstall`. It leaves your `.env` and the checkout untouched:

```bash
scripts/herdwise-ctl.sh uninstall # or: herdr plugin action invoke uninstall --plugin herdr.herdwise
```

Then `herdr plugin uninstall herdr.herdwise` (or, for a linked clone, just deleting the directory)
removes the plugin registration itself.

## Update to a new release

Herdwise is link-mode — the checkout *is* the plugin, and there's no `herdr plugin update`. One
command does the lot:

```bash
scripts/herdwise-ctl.sh update    # or: herdr plugin action invoke update --plugin herdr.herdwise
```

It advances the checkout, rebuilds the UI and restarts the bridge (re-execing itself, so it's safe
even when the update rewrites the script). Confirm via the footer build stamp. The same works on
Windows. On a Linux/macOS host whose Herdr doesn't see bun on its `PATH`, invoke `update-bash`
instead — or tap **Update** in Settings → Updates, which uses it there (ADR 0054).

`update` follows the tip of `main` and waits for no tag. Releases are cut at most once a day, so the
checkout can be ahead of the version it shows.

How it advances depends on how you installed, because `herdr plugin install` does **not** clone — it
`git fetch --depth 1` + `checkout --detach`es, leaving a detached, shallow checkout:

- **Linked clone** — `git pull --ff-only` on your branch, then **re-links the plugin** so Herdr picks
  up any new actions and the new version.
- **`herdr plugin install`** — fetches the default-branch tip and re-detaches onto it (`--force`, so a
  lockfile the build rewrote can't wedge the next update). It deliberately does **not** re-link:
  linking would re-register the plugin as a local path, and Herdr then refuses
  `herdr plugin install` — the reinstall you'd need if this checkout ever breaks.

Your `.env` and serve state live outside the checkout, so they survive either path. If you pinned a
version with `--ref`, keep using `herdr plugin install --ref …` — `update` always goes to the latest.

### From Collie Board to Herdwise

The first start or update past the rename migrates the install once (every start checks, so a plain
restart never runs the old and the new service side by side):

- the old `collie-board` systemd unit is stopped, then removed once everything moved; `herdwise`
  replaces it;
- the plugin config dir (with its `.env`) and `~/.local/state/collie-board` (the board's database and
  deliverables) move to their `herdwise` names — a link stays at each old path;
- a linked plugin is unlinked as `herdr.collie-board` and re-linked as `herdr.herdwise` (if Herdr is
  down, the next start does it). For a `herdr plugin install` one, check `herdr plugin list`: if it
  does not show `herdr.herdwise`, run
  `herdr plugin uninstall herdr.collie-board && herdr plugin install Xhelliom/collie-board --yes`;
- the old `COLLIE_BOARD_*` names in `.env` keep working, with one warning at start — rename them
  `HERDWISE_*` when convenient. The skill is linked again as `herdwise`; the old `collie-board` link
  stays, so a hook calling `~/.claude/skills/collie-board/since-hook.ts` keeps working.
- Settings → Updates does not roll back past the rename; going back is by hand.

What moved and how to go back is written to `MIGRATED-FROM-COLLIE-BOARD.md` in the new config dir.

### Under herdr-core (`hc`)

herdr-core has no plugin system: with only `hc` running, every `herdr plugin action invoke …` above
fails with `server_not_running: no herdr server is running at ~/.config/herdr/herdr.sock`. Run the
plugin's script by its absolute path instead — it needs no Herdr server and runs from any directory:

```bash
bash <plugin checkout>/scripts/herdwise-ctl.sh restart   # or: update, stop, start
```

The checkout is the plugin's directory (`herdr plugin config-dir herdr.herdwise` is its *config*
dir, not this one). You don't have to look it up: when the bridge runs on herdr-core, the restart
notice in the footer, Settings → About and the backup restore all print this command with the full
path already filled in.

**The in-app "a new release is out" banner checks the repo the plugin was installed from**: the
GitHub `origin` of its checkout — `Xhelliom/collie-board` for a `herdr plugin install`, on Windows as
on Linux, with no setup step. `HERDWISE_UPDATE_REPO=owner/name` in your `.env` overrides it, and
`HERDWISE_UPDATE_REPO=off` turns the check off. `start` / `status` on Windows print the repo it
reads (`updates …`).

By hand: frontend (`web/`) → `herdwise-ctl.sh build` (live, no restart — served from disk); backend
(`bridge/`) → `systemctl --user restart herdwise`. Run `scripts/install-hooks.sh` once to enable the
repo's pre-commit / pre-push checks.
