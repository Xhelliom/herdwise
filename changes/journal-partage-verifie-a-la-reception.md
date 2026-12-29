bump: patch

### Fixed
- Shared board: a received line is applied only if its date, its machine and its event type are consistent; the others stay in git and never block the rest
- Shared board: this machine's clock no longer follows a date more than 24 hours ahead, and one already ahead returns to normal without losing a write
- Sharing settings: the number of received lines set aside is shown
