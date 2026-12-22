bump: patch

### Fixed
- Windows: the move from Collie Board to Herdwise waits for the old bridge to exit and retries a directory still held open
- The migration never separates `board.db` from its `-wal` and `-shm` files, and a leftover `update-step` no longer blocks it
- A migration left partial now says how to finish it
