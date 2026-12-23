bump: minor

### Added
- Phase chief (API only for now): one agent per open phase, with its own first name and memory note, 3 alive at most per repo
- `GET /api/phases` says who each phase's chief is and whether it is alive
- A phase chief is resumed after a restart, signs its messages in threads, and is offered for tidying only once its phase is validated
