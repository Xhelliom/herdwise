bump: minor

### Changed
- Shared boards live on a `herdwise-board` branch; an existing `collie-board` one moves by itself with its history, stays read while it exists, and is never deleted for you
- Members are read from `.herdwise/people.toml`, else from `.collie/people.toml`

### Added
- Project settings say when another machine must be updated, and when the remote's `herdwise-board` branch is not a shared board
- A card also started by a machine not yet updated is signalled on the card and in the bell
