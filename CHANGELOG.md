# Changelog

All notable changes to Collie Board are recorded here. Entries at 0.17.0 and below are
inherited from upstream Collie (AltanS/collie); the fork starts at 0.18.0. The format follows
[Keep a Changelog](https://keepachangelog.com/), and the project uses
[Semantic Versioning](https://semver.org/). The newest `## [x.y.z]` heading **must** match the
`version` in `herdr-plugin.toml`, `package.json`, and `web/package.json` (enforced by
`scripts/check-version.sh`). Entries are now cut on `main` by CI, at most once a day, from the fragments in
[`changes/`](./changes/) — a branch never cuts an entry here ([ADR 0074](./.adr/0074-une-version-par-jour-et-non-par-fusion.md)).
See [`CLAUDE.md`](./CLAUDE.md) → *Versioning* for the bump policy.

## [1.6.1] - 2027-01-01

### Fixed

- Project page: a begun phase reads « Started » with its progress, not « Ready ». (6fa87b1)

## [1.6.0] - 2026-12-31

### Added

- Each machine can pick the dog of its app icon among five (Settings → Peers): installed app, iOS icon and browser tab (db6d204)
- Every dog has a monochrome icon, for phones that tint icons to the wallpaper (db6d204)
- Each machine can be given a short name (Settings → Peers), shown in the header and on the installed app (680c240)
- The header shows the machine on a machine that is only driven, and its short name on phones (680c240)
- « Image » and « File » take several at once, picked or pasted: they go straight up in order, each removable; one that fails is named and the others are kept. (83b82dc)
- Project page and cards page: a chip names the other machine a card runs on. (60d2a41)

### Changed

- Sending waits for attachments still uploading. (83b82dc)
- A halted lot reminds its orchestrator less and less often: 30 min, 1 h, 2 h, 4 h, 8 h, then once a day (a270241)

### Fixed

- The app's own mark and the "Not connected" screen show the dog picked for this machine, not always the kelpie. (8a7d1de)
- A lot prepared by another repo's orchestrator now wakes it when the lot's repo has none. (089b654)
- An « Image » entry opens the phone's photos directly, next to « File », in an agent's chat, the orchestrator's and the new card. (f303ab2)

## [1.5.0] - 2026-12-30

### Added

- Board shared on another repository than the code's: a new card reminds you that its title will be visible in the code's repository (a65e8cd)
- Sharing a board on another remote asks what goes: “From now on” (the board as it is, in a new history) or “The whole history”; the bridge refuses the change without that choice (e673651)
- Sharing the board of a public project first offers to create a separate private GitHub repository for it, or to use an existing one (43c3d75)
- Discussion: a message can carry an attachment, shown with its reading time and opened as formatted text (af3a3d2)
- Project → Settings → Members: see, invite (with a message to send) and remove people on GitHub (abff266)
- The people of a project on GitHub (bridge side): list members and pending invitations, invite by login on the code and the board, cancel, remove, see what a removal leaves, get the message to send (e96f8ae)
- Settings → About warns when two installed OpenCode versions fight over the background service (961a5fd)
- Joining a shared project (bridge side): check a pasted address or invitation, then clone the code, add the project, back up and connect its board in one go, on the same repository or a separate one (ec152c5)
- OpenCode (`mini`): permissions and questions are answered with buttons, a refusal can carry its reason (8bd590f)
- A thread message can carry a Markdown attachment (title and text), returned with the thread, MCP included (c4f8742)
- “Join a project” under “Add a project”: paste an invitation or an address, check access to the code and the board, accept, follow each step (d0c606d)

### Changed

- In that case, the plan PR is off unless you chose it, and turning it on asks first when the code is public or of unknown visibility (a65e8cd)
- In that case, the PRs and commits the board writes carry the title and a card number, never the request or the criteria; the release PR drops the phase names (a65e8cd)
- In that case, agents are told not to quote a discussion in a commit or a PR (a65e8cd)
- Discussion: a long agent message without an attachment is folded, with “Read more” (af3a3d2)
- Pushing a commit that `bun run check` just ran green no longer replays the test suites (5521b7b)
- Under herdr-core, OpenCode opens in `opencode mini`, with the repo's model and variant on every launch: cards, “New agent”, handoffs, orchestrator (24be7a2)
- Agent messages are limited to 500 characters (card links and images aside); the detail goes in the attachment (c4f8742)
- Phase chiefs and the orchestrator are told to write short, natural messages instead of labelled reports (c4f8742)

### Fixed

- Mention notices name their author from this board's own data only, or neutrally when it is unknown here (12a3032)
- Card, lot, phase and people names in messages typed to agents are always one short line of plain text (12a3032)
- Review notes and step reports are quoted, attributed and bounded in the next agent's prompt (c3d4321)
- Retrying a failed start only ever uses a prompt kept on this machine, never one from the shared journal (c3d4321)
- On a phone, the discussion panel no longer scrolls as a whole when a message has an attachment (717a666)
- Running the tests no longer leaves temporary folders behind. (eea9ad0)
- Sharing over git: an access withdrawn, or a repository gone, is no longer shown as “Offline” (e96f8ae)
- A forced text reply to an agent waiting for a permission is refused, instead of granting it (625c372)
- OpenCode's `/` commands: only those that run as named (`/sessions` compacted the conversation) (24be7a2)
- An OpenCode too old for Herdwise (herdr-core) now says so, with the program's path, instead of “did not become ready” (5d88704)
- Shared board: a received line is applied only if its date, its machine and its event type are consistent; the others stay in git and never block the rest (f21b72c)
- Shared board: this machine's clock no longer follows a date more than 24 hours ahead, and one already ahead returns to normal without losing a write (f21b72c)
- Sharing settings: the number of received lines set aside is shown (f21b72c)
- OpenCode: a resumed conversation (`--session`, `--continue`, session list) shows in reading mode, history and gauge. (8a5e25a)
- OpenCode: switching conversation replaces the thread; an unrecognised one is said so, never shown as new. (8a5e25a)
- A new OpenCode opens on its input box: the terminal view trims the empty frame around a centred screen. (47f1ac8)
- Reading mode invites a first message on an OpenCode that has none, instead of saying no transcript file exists. (47f1ac8)
- Reading view: OpenCode 2.6.7 conversations show the answers, thinking and tool calls again, not only the questions (a69db5d)

## [1.4.0] - 2026-12-29

### Added

- Per-repo “Automatic phase chiefs” autonomy setting, off by default (12e6e78)
- Claude quota in the desktop side menu, with the day of the week when the bridge gives it (43c0ccd)
- Attach any file (PDF, text, CSV, archive… 25 MB max) to an agent, the orchestrator or a new card; the agent gets its path (501361b)

### Changed

- The orchestrator now needs that setting, on top of autonomy, to start a phase chief (12e6e78)
- The quota shows at once from the last reading (dimmed past 15 minutes), and leads with the weekly all-models limit (43c0ccd)
- A phase chief proposing a lot now checks the case can really happen and says what the user will see (62aec89)
- Text copied along with a picture of itself (spreadsheet cells) pastes as text (501361b)

### Fixed

- `@orchestrateur` written by another project's orchestrator now wakes this project's orchestrator (c39f034)
- The week's all-models quota is read again with Claude Code 2.1.358 (45a4ad4)
- An objective's quota bound no longer reads a single model's limit when the all-models line is missing (45a4ad4)
- A lot's conflict with its base, once settled by a card's agent, stays settled: the lot's PR merges (4752cd7)
- The same conflict is no longer handed to an agent forever: after 3 in a row the card halts, naming the files (4752cd7)
- A file or image cited by a card that is not done is no longer erased after 48 hours (501361b)

## [1.3.2] - 2026-12-28

### Fixed

- "All out" runs 5 lots at once; pressing it again raises a lower number to 5. (feb4225)
- A lot whose PR GitHub cannot rebase (merge commit in the branch) is squashed instead of halting, and the card says why. (a0d9b83)
- “Migrate to herdr-core”: offered for a Claude agent even when herdr 0.9 does not report its conversation. (71e1b15)
- An agent pane can no longer migrate a card's agent: it stays the operator's gesture. (71e1b15)
- Reading view and context gauge: Claude agents sharing a directory, or in a renamed one, each get their own conversation. (c6d1058)
- A one-PR lot's pull request can be merged from the app: “Merge” on one of its cards no longer fails with “the repository is not on board/lot-…”. (e91c457)
- Two lots whose cards only run the same test script can start together: a script cited as a command no longer counts as a shared file. (95e6e4a)

## [1.3.1] - 2026-12-25

### Fixed

- A terminal that does not answer no longer holds back the state of all the others (abf7ac2)
- The Recette, the project's pages and the repo list no longer re-read everything on each visit (abf7ac2)
- Changing page on a large board downloads far less: the light card list drops what no list shows of a finished card. (efee530)
- The Roadmap no longer downloads the full card list on every refresh. (efee530)
- One terminal slow to answer no longer makes its page blink “Reconnecting…”: the last screen stays, with a quiet note if it lasts (fd294e7)
- herdr-core: a pane whose history is slow to read shows its screen at once instead of an error (fd294e7)
- A phase lead is listed once, even when two terminals carry their project's orchestrator label. (5ae2d9e)
- End-of-lot message: a card halted, resumed, then merged by the lot's single PR is listed as merged (33a240c)
- A card, its editor and a filtered Board open fast on a slow line: they no longer download the full card list. (c98b48a)
- The project page and the Board read a much lighter version of the journal's facts. (c98b48a)
- The project page opens fast on a slow line: it no longer downloads the full card list, and reads a validated phase's steps when you unfold it. (7fea45b)
- After a reboot, a lost conversation is resumed in one terminal only, and no second orchestrator or phase chief is started. (e2412c5)
- A closed hc terminal answers 404 on read instead of 502: its old content no longer stays on screen. (450a01c)

## [1.3.0] - 2026-12-24

### Added

- Phase chief (API only for now): one agent per open phase, with its own first name and memory note, 3 alive at most per repo (96e2356)
- `GET /api/phases` says who each phase's chief is and whether it is alive (96e2356)
- A phase chief is resumed after a restart, signs its messages in threads, and is offered for tidying only once its phase is validated (96e2356)
- Project page: an open phase shows its chief's first name and state, one tap from its conversation; “Assign a chief” starts one, “Restart” wakes a stopped one (9baddb9)
- Agent lists, sidebar and conversation header name a chief “first name · phase”, under its project's orchestrator (9baddb9)
- A robot sign tells a phase chief from a colleague, in the lists and in the project's discussion (9baddb9)

### Changed

- Live call: a clear goodbye closes the call three seconds after the voice answers it, with no question; speaking again keeps it open. (1ccd02a)
- Live call: the voice words the goodbye and the hang-up question itself instead of reading a set line, and only asks when it is in doubt. (1ccd02a)

### Fixed

- Live call: the goodbye is no longer typed to the agent. (1ccd02a)
- Live call: the voice words the wait itself (what was asked, what the agent is doing) instead of repeating fixed lines; silence without news. (71fc598)
- Live call: no more « delegate it » reminder while an answer is due. (71fc598)
- Only you or the project's live orchestrator can launch or resume a lot: a phase chief, a card's agent or any other terminal is refused, autonomy or objective included (051de5e)
- A blocked phase chief wakes the orchestrator every time it calls it, up to 10 in a row without a person's message (051de5e)
- A phase chief's end of turn no longer rings your phone; a question on its screen still does (051de5e)
- Two Claude agents in one folder no longer share a context gauge, last sentence, history and token count (4737a95)
- An agent whose conversation can't be identified in a shared folder now shows nothing, instead of its neighbour's data (4737a95)
- A finished exploration with no commit is filed as done instead of halting its lot on “nothing to merge”. (3f5c1d1)
- On a slow phone line, a conversation with large pictures no longer flips between "Reconnecting…" and "Connected": pictures load reduced, near the screen and one at a time; the original loads in the full-screen viewer. (bf4c8dd)
- Opening a conversation no longer downloads the full card list. (bf4c8dd)
- A long download that is still progressing is no longer cut at 10 s and started again from zero. (bf4c8dd)
- A lot no longer stops on "the lead is not answering" when the lead changed folder: its request and answer files are now given as absolute paths. (4344e89)

## [1.2.0] - 2026-12-23

### Added

- Settings → Backup says the deliverables are included and how much the file will weigh; restoring shows how much is sent (0470176)

### Changed

- Backup format version 2: one JSON value per line, written and read as it goes; version 1 files still restore (0470176)

### Fixed

- Shared boards with many cards no longer stall the bridge while reading who is who. (b8de930)
- Backing up or restoring gigabytes of deliverables no longer runs out of memory (0470176)
- A truncated backup file is refused before anything is written (0470176)
- Windows: the move from Collie Board to Herdwise retries a directory still held open (d1a6084)
- An agent whose welcome screen is animated gets its first prompt: agents the board launches start with reduced motion, and a "still starting" refusal is retried (2811bb8)
- Resuming a lot halted on a failed first prompt sends that prompt again, once, to the agent already open (2811bb8)

## [1.1.0] - 2026-12-22

### Changed

- In an agent's conversation, Enter now sends and Shift+Enter adds a line, as in the orchestrator panel. (f42bbe6)

### Fixed

- Board tabs no longer crash when the row gets shorter (project switch, page unticked) (4ba6fe7)
- Paste an image, press Enter: it is attached, without reaching for the mouse. (225290a)

## [1.0.0] - 2026-12-21

### Changed

- Herdwise 1.0: first stable release under the Herdwise name (583dfc6)

### Fixed

- Turning on “Share this board on git” no longer runs out of memory: the backup taken first holds the board's tables, not its deliverables. (126aaef)
- When that backup fails, the app says so plainly and nothing is shared. (126aaef)
- On a phone, a long list no longer gets cut to the top third: the page itself does not scroll any more. (66ed6b4)
- On a phone, a folded Testing row gives its text the full width, with its two buttons underneath. (66ed6b4)
- Sharing a board again, after a stop or on another remote, no longer erases the history that was only on this machine: events, reviews and project comments. (dda90bd)

## [0.403.0] - 2026-12-20

### Added

- Ask a member (or any other one) to review, at a lot's launch or on an open PR of a project in review mode. (43eb942)
- The reviewer's board shows the request and rings; it clears once the PR is reviewed, merged or closed. (43eb942)
- Optional `github` field in `people.toml`: the request also names the reviewer on the PR. (43eb942)
- « Protect the main branch » box in Review and merge: ticked when a project is shared, with a warning when GitHub does not protect it. (7c129bc)
- Discussions render Markdown (bold, italic, code, lists, headings, code blocks) like an agent's thread; cited cards, mentions, images and line breaks stay as before. (11af389)
- Per-project setting “Merge: automatic | after review” (Review and merge). After review, the board merges a PR only once another member's account has approved its last commit; until then the lot shows “awaiting a review” and takes no slot. Automatic stays the default. (318a63a)
- Sharing a board on git says what goes; a public GitHub remote needs a second agreement, and the bridge refuses without it. (e32d409)
- A board already shared on a public repository shows the warning in its settings; unknown visibility is said as such. (e32d409)
- « Prepare the release PR » (project page, Review and merge settings): one work branch → protected branch PR listing the cards merged since the last one. The app offers no Merge button on it. (68091df)
- Shared board: a discussion's images, and the card deliverables its messages cite, reach your colleagues and your other machines with the message (b1e89af)
- The discussion box says when an image will stay in the git remote's history (b1e89af)
- Call journal: how long handing the answer to the voice took (529c6af)
- Live call: the voice knows the board's state (lots, agents, blocked cards, deliveries, what waits on you) and answers about it at once (976cce0)
- Live call: a long answer comes in two steps, a first sentence then the result (976cce0)
- Call journal: how long each step of a request took (976cce0)
- Approve a pull request or request changes from its screen (never an agent, never your own PR). (048c6a8)
- A change request on a card's PR is passed to the card's agent, quoted with its author, once. (048c6a8)

### Changed

- Docs, comments and tests no longer name private projects. (79656a5)

### Fixed

- Switching a project to “After review” now turns off the auto-merges the board had armed; any GitHub keeps armed is named in the settings. (4311489)
- A busy machine no longer fails the backend tests at random: 30 s per test instead of 5. (7ea0b94)
- Live call: the agent's answer is spoken as soon as it arrives, even with the page hidden; the phone takes over if Herdwise loses its line to the call (529c6af)

## [0.402.0] - 2026-12-12

### Added

- Project settings say when another machine must be updated, and when the remote's `herdwise-board` branch is not a shared board (029abdf)
- A card also started by a machine not yet updated is signalled on the card and in the bell (029abdf)
- A discussion message shows a published deliverable image in its bubble; tap it for full screen (f2ec42e)
- Attach an image to a card's or a project's discussion: paste or pick it, preview, send it alone or with text (cb17e30)
- An agent or orchestrator mentioned in the discussion is given the image's file path, so it can open it (cb17e30)
- Documents: an image of the repo, referenced by a relative path in a Markdown file, is displayed (PNG, JPEG, GIF, WebP) (1a7903d)

### Changed

- Shared boards live on a `herdwise-board` branch; an existing `collie-board` one moves by itself with its history, stays read while it exists, and is never deleted for you (029abdf)
- Members are read from `.herdwise/people.toml`, else from `.collie/people.toml` (029abdf)

### Fixed

- The full-screen image viewer works when opened from a sheet, and closing it keeps the sheet open (f2ec42e)

## [0.401.1] - 2026-12-11

### Fixed

- Starting or renewing an orchestrator in a folder Claude Code doesn't know no longer stops on "Do you trust this folder?". (242aac1)

## [0.401.0] - 2026-12-10

### Added

- Per-project work branch: new cards start from it and the end-of-lot plan PR targets it. (05d0747)
- The orchestrator's window shows the question on its screen as buttons, and answers it on tap. (219684c)
- It also shows the messages waiting in its queue. (219684c)
- A project can give its orchestrator its own model and effort, kept at start, resume and after a reboot. (b274787)
- Autonomy in one tap: Manual, Careful or All out; other mixes show as Custom. (18738df)
- The project's default flow can be set from its settings. (427272d)
- Reading mode turns Claude Code's `/model` list into buttons: tap a model, current one marked, Cancel closes it. (c3b2d75)

### Changed

- Objective panel and autonomy settings explain autonomy vs objective; the settings say when the objective overrides the level. (7919b7f)
- « Never » is a switch, the saved message is neutral, and « Lots at once » says that « Agents at once » caps it. (4fcb442)
- The Claude Code rule shows before autonomy is on, folded. (4fcb442)
- The detailed autonomy settings sit folded under « Fine settings », with plainer labels. (18738df)
- First launch: each first step is an action with its own button; a « First steps » card on the home screen reopens the help. (75a9af6)
- Settings: voice settings move to a new Voice tab. (c08e83f)
- Settings: the open tab is in the address and survives a reload. (c08e83f)
- Settings → Agents is split into Limits, Automations, Libraries and Per repo (54d47a4)
- Per repo, only repos with a gate or a default flow are listed, one row each; the others fold under “All repositories” (54d47a4)
- Project settings are grouped in four titled sections: autonomy, review and merge, project agents, team and machines; on a phone, models and kept tools fold to one line showing their value. (427272d)

### Fixed

- Project page without an objective says the real autonomy level instead of « launches nothing on its own ». (7919b7f)
- Autonomy number fields save when you leave them, not at each keystroke, and can be emptied to retype. (4fcb442)
- A card whose base branch exists only on origin now starts. (05d0747)
- The herdr space still named « Collie Board » is renamed « Herdwise » at the next launch; a name you chose is kept. (87ff340)
- Finished terminals of done or archived cards, and of replaced leads and orchestrators, are removed. (87ff340)
- Trial installs in a container no longer try to open a browser or show the container's own address (`install.sh --no-open`). (e8af1b3)
- A PR merge that GitHub answers with an error is re-read first: already merged counts as merged (110e69d)
- A network or 5xx failure at merge halts the lot as mechanical, so the orchestrator may resume it (110e69d)
- A lot halted on a slow network said « PR: » with nothing: a failed fetch or `gh` call now states its cause, gets 60 s instead of 15, and one more try. (9b98070)
- The orchestrator may resume a PR halt caused by a timeout, the network or an empty message; a named GitHub rule stays yours. (9b98070)
- An objective paused by its budget now holds the project's autonomy until you resume it, raise the budget or close it (b5fb416)
- « Ask for help » without Claude Code signed in now says why and what to do, instead of timing out. (75a9af6)

## [0.400.0] - 2026-12-08

### Added

- Protected branches per project (« Merge » block): the board never merges into one, by any path — the PR stays open, a lot halts on the card (a6d71ff)
- A card an agent files cannot aim at a protected branch: it gets the default base, journaled on the card (a6d71ff)

### Fixed

- Push: a subscription dropped by the push service is replaced when the app is opened or resumed. (f520de0)
- Push: the bridge logs pruned subscriptions, with the service's host only. (f520de0)

## [0.399.0] - 2026-12-07

### Added

- Playable demo on GitHub Pages (`/herdwise/demo/`): the real app on an invented project, its API answered in the browser, writes kept in memory (5a095bc)
- Live calls keep a local journal (both sides, each delegation and answer), shown in Settings › Dictation, deleted after 7 days (2126d1f)
- When the voice announces an action ("I'll check") without delegating it, the bridge nudges it once to delegate (2126d1f)
- The voice follows the app's language (English or French): live call, hang-up and nudge phrases, voice samples, read-aloud and dictation. (2efb298)
- Fresh install: the help drawer opens once with a welcome and three self-ticking first steps (add a project, phone, start an orchestrator); it never starts the agent and does not reopen once closed (61659db)
- Note: « phone » ticks when a device is registered for notifications (`push.devices > 0`), a proxy for « seen by the tailnet » (61659db)
- Settings → Updates: an always-visible “Update to the latest verified code” button that lands on main's newest green-CI commit, released or not, with how many commits main is ahead (6cdd606)
- `scripts/try-fresh-install.sh`: a blank-machine install that stays up, to open as a newcomer on `:8789`; `--stop` removes it (ab1ba07)
- `scripts/install.sh`: one-command install (prerequisite check, Bun, plugin, setup), with a `--local` trial mode without Tailscale (35e907c)
- "Open Herdwise" action: opens the app in the default browser (35e907c)
- Optional herdr-app panel install from the installer (35e907c)
- `scripts/test-fresh-install.sh` and the weekly *Fresh install* workflow: the install replayed in a blank Debian container (6597024)
- Project view: “View the phase” in “Waiting for you” opens the phase to validate (lots, cards, status, PR, tests to do), with “Validate this phase” in it (d3a2b11)

### Changed

- With the app in English, dictation now expects English; in French it still detects the language. (2efb298)
- Home tab: the kelpie head loses its headset, gains an eye and a drawn jaw (56e888d)
- New Herdwise logo: app icons, favicon and the in-app mark replace the collie drawing (bb1e147)
- Home tab: a line-drawn kelpie head replaces the generic dog icon, still the connection mark (f5cae08)
- The orchestrator speaks with the kelpie’s detailed head: live call, its panel and its chat (f5cae08)
- The orchestrator button shows the kelpie's head as a round avatar instead of the robot (f47c3e1)
- Home tab icon redrawn: a dog's head in profile, two pointed ears and a muzzle (f47c3e1)
- Orchestrator button: a blue arc turns round the avatar while it works (fixed ring under reduced motion), replacing the pulse and the blue bar (11e0ee8)
- The Herdwise mascot is a red kelpie with a yellow headset: its head replaces the three-dot C on the app icons, favicon and wordmark (1c5d8cf)
- Loading and reconnecting show the kelpie galloping (still under reduced motion, greyed head when the connection is lost) (1c5d8cf)
- Loading and reconnecting now animate the Herdwise logo; the galloping collie is gone (ba71aa2)
- Collie Board is now Herdwise: app, docs, plugin id `herdr.herdwise`, systemd unit `herdwise`, skill and MCP server `herdwise` (6288372)
- Settings are `HERDWISE_*`; `COLLIE_BOARD_*` still read, with a deprecation warning (6288372)
- Agents send `x-herdwise-pane`; `x-collie-pane` still accepted (6288372)
- The update migrates an existing install: config, `.env` and data move to the new names, links left at the old paths (6288372)
- Lot: each card enters the lot branch as one readable commit (conventional title + why/what) (69ffa38)
- A lot PR of several cards merges by rebase; a single card squashes under a human message (69ffa38)
- Rebase merge disallowed on the repo: falls back to squash, noted on the card, no failure (69ffa38)
- At most one release a day, grouping the waiting changes; `CHANGELOG.md` now starts at 0.390.0 (21e9f78)
- "Waiting for you": validate and view buttons share one row under the phase; the acceptance list link is plain text. (4ebb20a)
- Plugin description (shown in the Herdr marketplace) now says what Herdwise does today. (edfdabd)
- Orchestrator drawer: the header's kelpie with its blue working ring replaces the separate signal and the visible name. (d19c106)
- The orchestrator drawer has a single header row: no more duplicated title, more room for the thread. (9563354)
- A phase panel on the Project page shows 10 cards, the rest behind « See N more ». (2e739c1)

### Fixed

- The voice no longer speaks the orchestrator's written closing lines ("Nothing, I've got it", "Waiting on you: …", "Action needed") (2126d1f)
- The scheduled release publishes the newest green commit of main, waits up to 30 min for a running CI, and says in the job summary why a day had nothing to release (315e27f)
- A short network loss no longer replaces the page with the error screen: a fetch aborted by the browser (not by the router) is an outage, shown as "Reconnecting…" on the same page (8ae7b23)
- Settings: the bottom of every tab no longer slides under the tab bar on a phone (6cdd606)
- A button offered by an agent now fires on the first tap even while the composer is open (it no longer takes the focus away first). (4a3b8c8)
- Rollback guard now refuses only releases up to 0.398.2 (last Collie Board), so 0.399.0 and later can be rolled back to (59fe24f)
- `setup` no longer crashes without Tailscale when a `.env` exists (unbound variable under `set -u`) (6597024)
- Installer: checks `unzip` (Bun's installer needs it), confirms the plugin install without a pipe-eaten stdin, waits for each plugin action and prints its log on failure, `open` without a browser is not a failure (6597024)

## [0.398.2] - 2026-12-05

### Added

- Tests des frontières : miroir (XSS), nettoyage HTML, variantes du masquage des secrets (43c072c)

### Changed

- ESLint tourne sur `web/` (typescript-eslint et règles des hooks React), en local et en CI (c9d8fbf)
- CI : build web, couverture des deux côtés (sans seuil), audit des dépendances de production, actions épinglées par SHA, `contents: read` (78d5335)
- Reference and audit documents moved from the root to `docs/`; comments point to the new paths (da440dc)
- Le serveur HTTP est testé par de vraies requêtes (accès, en-têtes de sécurité, upload, gate). (eee7065)

### Fixed

- Nettoyage HTML : un guillemet isolé, `<!-->`, `--!>` ou `<-x` ne laissent plus passer un script (43c072c)
- Nettoyage HTML : `<img/onerror=…>` perd son gestionnaire, le texte d'un attribut n'est plus altéré (43c072c)
- Nettoyage HTML : un `<embed>` ou `<frame>` n'efface plus le reste de la page (43c072c)

## [0.398.1] - 2026-12-05

### Changed

- Dépôt public : fixtures et docs sans données de tiers ni traces de machine, fichiers générés hors de git (7834f6d)
- `SECURITY.md` : signalement, modèle de menace, journal du board ; règle des fichiers qui lancent des processus corrigée (206ac5a)

## [0.398.0] - 2026-12-05

### Changed

- Un `Host` inconnu est refusé par défaut (DNS rebinding) ; le nom tailnet de la machine, lu au démarrage, reste accepté ; `COLLIE_BOARD_ANY_HOST=1` désactive le refus (3f463c8)
- `COLLIE_BOARD_TRUSTED_USER` réglé : une requête non loopback sans `Tailscale-User-Login` est refusée (3f463c8)
- Le texte tapé dans un terminal perd ses caractères de contrôle, quelle que soit sa longueur ou le programme (3f463c8)

### Fixed

- Appel en direct : l'écran du téléphone reste allumé, la veille ne raccroche plus l'appel (d594742)
- Appel en direct : le « Rien, je gère » final d'un agent n'est plus dit à la voix ni lu comme une demande de raccrocher (203478a)
- Après un refus de « Je raccroche ? », la question ne revient pas avant 2 min, sauf demande explicite (203478a)
- La route qui fixe la gate d'un dépôt répond 403 à un pane d'agent (3f463c8)
- `react-router` monté à 7.18.7 (vulnérabilités corrigées en 7.18.2) (3f463c8)

## [0.397.1] - 2026-12-05

### Fixed

- Une gate ajoutée après le verdict du lead tourne avant l’intégration : « Reprendre » débloque un lot arrêté sur « the gate never ran ». (b30e096)

## [0.397.0] - 2026-12-05

### Added

- Visionneuse d’images : zoom par image (pincer, double-tap, molette, + / − / ajuster), flèches, vignettes, glisser vers le bas pour fermer, « Ouvrir l’original » (d8ac65c)

## [0.396.7] - 2026-12-04

### Fixed

- Dictée : un second clic pendant l'ouverture du micro ne laisse plus une écoute cachée qui coupait les suivantes (ab9413f)
- Le texte dicté pendant l'envoi d'un message n'est plus effacé, ni le message envoyé deux fois (ab9413f)

## [0.396.6] - 2026-12-03

### Fixed

- Vue Projet : un lot sans phase au travail, ou une carte sans phase en cours, en relecture ou bloquée, s'affiche dans un panneau « Sans phase » ; un lot sans phase planifié peut apparaître dans « ce qui t'attend » (7c04e83)

## [0.396.5] - 2026-12-03

### Fixed

- Appel en direct : « raccroche » est entendu même si la voix ne transmet pas la demande, et le « oui » ferme l'appel (2256ec7)
- Chaque étape du raccrochage se lit dans journalctl, sans les paroles (2256ec7)

## [0.396.4] - 2026-12-03

### Fixed

- Dépôt partagé : chacun est appelé par son nom, plus jamais « moi » ni « Toi » comme auteur. (efbf0b3)
- L'historique d'une carte nomme qui a agi (personne, agent, orchestrateur), y compris via le journal partagé ; « card.edited » a sa phrase. (efbf0b3)
- L'adresse GitHub masquée `12345+alice@users.noreply.github.com` s'affiche « alice » et `@alice` la mentionne. (efbf0b3)
- Journal complet d'une carte : une modification est signée de son auteur, plus de « Tu as modifié » pour un collègue, un agent ou le board. (efbf0b3)

## [0.396.3] - 2026-12-03

### Added

- Appel en direct : état « Réfléchit… » (plein écran et réduit) tant que la réponse manque, et la voix le dit vers 8 s puis au plus toutes les 20 s (b951f2f)

### Fixed

- La ligne `[vocal]` porte la commande de réponse : un agent qui n'a pas lu le skill répond quand même à la voix (b951f2f)
- Un tour fini sans réponse vocale est résumé à voix haute depuis la vue de l'agent (b951f2f)
- Une relance (« et alors ? ») pendant l'attente n'est plus renvoyée comme une nouvelle question (b951f2f)

## [0.396.2] - 2026-12-03

### Changed

- Appel en direct : à l'ouverture la voix dit juste « Salut » et écoute, sans résumer les derniers échanges (683ea4c)

## [0.396.1] - 2026-12-03

### Fixed

- Appel en direct : « raccroche » puis « oui » ferme vraiment l'appel, même si la voix reformule sa question ; elle dit « À plus ! » (45cf362)

## [0.396.0] - 2026-12-03

### Added

- Cloche : chaque entrée porte sa catégorie (À faire, Livré, Info) et la liste se filtre par catégorie (fa6dbcc)

### Changed

- Cloche : « À faire » en tête, une ligne par entrée ; un tap ouvre le détail et ses liens (carte, terminal, lot) (fa6dbcc)
- Cloche : les infos déjà lues se replient en bas de liste (fa6dbcc)

### Fixed

- Le menu des projets liste tous les projets sur toutes les vues d'un dépôt (Roadmap, Recette, Documents, discussion, pages, PR, réglages). (0c4c2ed)

## [0.395.0] - 2026-12-03

### Changed

- En fin de lot, une notification du board : PR mergées, cartes bloquées et cause, recettes à tester (4552bb8)
- Elle sonne si une carte est bloquée, sinon un seul point quand plus aucun lot ne tourne sur le dépôt (4552bb8)
- Le bilan `done` de l'orchestrateur ne sonne plus ; il ne pousse que ses questions (4552bb8)

### Fixed

- Une note d'agent ne se perd plus quand son pane change d'état (4552bb8)

## [0.394.0] - 2026-12-03

### Changed

- Notifications : titre « projet · fait », corps « geste » ou rien, en français ou en anglais selon la langue de l'app (7a131f2)
- À plusieurs : « 2 choses à faire », une ligne par alerte (7a131f2)
- Une alerte qui ne demande rien quitte l'emplacement à l'arrivée de la suivante (7a131f2)
- La reformulation par le copilote ne porte plus que sur la question d'un agent bloqué (7a131f2)

### Removed

- Dernier message de l'agent, diff et sorties git dans le corps des notifications (7a131f2)

## [0.393.0] - 2026-12-03

### Changed

- Une note simple d'agent (`kind: note`) va dans la cloche sans sonner (791d3c5)
- Pendant un lot, ses cartes n'écrivent plus dans la cloche (restent : fin de lot, lot arrêté, mentions) (791d3c5)
- Une carte n'annonce « agent fini » qu'une fois (791d3c5)
- La pause d'un objectif est son seul point d'étape (791d3c5)
- Le réglage « Terminé » est activé par défaut (un « off » enregistré est respecté) (791d3c5)

### Removed

- Alertes « carte libérée » (et son réglage), « mise en review à la main », « en main depuis 1 h », review copilote partielle, demande copilote ratée (791d3c5)

## [0.392.3] - 2026-12-03

### Added

- Appel en direct : dire qu’on veut raccrocher suffit ; la voix demande « Je raccroche ? » et ne coupe que sur un oui, en prévenant si l’agent n’a pas encore répondu. (ca9f3b1)

## [0.392.2] - 2026-12-03

### Changed

- « Terminaux perdus » ne sonne plus : une ligne en cloche, seulement si un agent a été repris, une fois par terminal même après redémarrage du bridge (bca7967)

### Fixed

- Un appel en direct n’est plus raccroché « après 5 min en veille » alors qu’on parle : toute parole sort de la veille, côté bridge et à l’écran. (7e0fb23)

## [0.392.1] - 2026-12-03

### Fixed

- Pendant la dictée, le bouton de droite reste Envoyer : il arrête l'écoute et envoie tout le texte dicté. (299497f)

## [0.392.0] - 2026-12-03

### Added

- Appel en direct : réduction en barre flottante (pastille animée, micro, raccrocher, dernière phrase) (3be8cd6)
- Appel en direct : bouton pour couper et rétablir le micro (3be8cd6)

### Changed

- L'appel en direct continue quand on navigue dans l'app ; seul raccrocher (ou le serveur) l'arrête (3be8cd6)

## [0.391.0] - 2026-12-03

### Added

- Appel en direct : la voix a une personnalité (prénom, façon de parler et de répondre), proposée au premier appel et modifiable dans Réglages. (3ab3955)
- Appel en direct : la voix tient une petite mémoire et des tiroirs par projet ou par thème, visibles et modifiables dans Réglages. (3ab3955)

## [0.390.1] - 2026-12-03

### Added

- Appel en direct : le téléphone vibre à la connexion et au raccrochage, et deux bips graves discrets signalent la fin. (7ce43fa)

## [0.390.0] - 2026-12-03

### Added

- L'appel en direct connaît les derniers échanges avec l'agent et ouvre en rappelant où on en était. (7e2dd95)

---

Versions before 0.390.0: [`docs/archive/CHANGELOG-before-0.390.md`](docs/archive/CHANGELOG-before-0.390.md).
