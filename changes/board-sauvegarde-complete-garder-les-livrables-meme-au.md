bump: minor

### Added
- Settings → Backup says the deliverables are included and how much the file will weigh; restoring shows how much is sent

### Changed
- Backup format version 2: one JSON value per line, written and read as it goes; version 1 files still restore

### Fixed
- Backing up or restoring gigabytes of deliverables no longer runs out of memory
- A truncated backup file is refused before anything is written
