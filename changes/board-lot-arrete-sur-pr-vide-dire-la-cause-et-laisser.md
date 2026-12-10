bump: patch

### Fixed
- A lot halted on a slow network said « PR: » with nothing: a failed fetch or `gh` call now states its cause, gets 60 s instead of 15, and one more try.
- The orchestrator may resume a PR halt caused by a timeout, the network or an empty message; a named GitHub rule stays yours.
