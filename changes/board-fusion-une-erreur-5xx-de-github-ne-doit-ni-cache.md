bump: patch

### Fixed
- A PR merge that GitHub answers with an error is re-read first: already merged counts as merged
- A network or 5xx failure at merge halts the lot as mechanical, so the orchestrator may resume it
