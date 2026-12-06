bump: patch

### Fixed
- `setup` no longer crashes without Tailscale when a `.env` exists (unbound variable under `set -u`)
- Installer: checks `unzip` (Bun's installer needs it), confirms the plugin install without a pipe-eaten stdin, waits for each plugin action and prints its log on failure, `open` without a browser is not a failure

### Added
- `scripts/test-fresh-install.sh` and the weekly *Fresh install* workflow: the install replayed in a blank Debian container
