bump: patch

### Fixed
- Turning on “Share this board on git” no longer runs out of memory: the backup taken first holds the board's tables, not its deliverables.
- When that backup fails, the app says so plainly and nothing is shared.
