bump: patch

### Fixed
- An agent whose welcome screen is animated gets its first prompt: agents the board launches start with reduced motion, and a "still starting" refusal is retried
- Resuming a lot halted on a failed first prompt sends that prompt again, once, to the agent already open
