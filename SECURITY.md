# Security

Herdwise is **remote shell access to your machine, by design**: one API call types into a live
terminal. This page says what each barrier is worth and what is only a convention.

## Reporting a vulnerability

Use this repository's private
[GitHub Security Advisory form](https://github.com/Xhelliom/collie-board/security/advisories/new).
Do not open a public issue for an exploitable flaw. This is a personal project: no response-time
promise, no bounty.

## Supported versions

Only the latest release. Fixes ship as a new version; nothing is backported.

## Threat model

One operator, one host, one tailnet. Trusted: you, every process running as you, and everyone who
can get through your front door. There is no multi-user isolation and no command allow-list.

### Barriers

| Barrier | What it buys | What it does not |
| --- | --- | --- |
| Loopback bind (`127.0.0.1`) | No direct network access | Every local process, **of any user**, reaches the port |
| One front door, `tailscale serve` (never `funnel`) or a conforming reverse proxy | TLS and tailnet-only reach (under `tailscale serve`) | Anyone allowed through is the operator; an unlocked phone is an open shell |
| Same-origin gate | Blocks cross-site requests from ordinary web pages | A request with no `Origin` to a loopback `Host` is accepted, writes included |
| Host allowlist | Blocks DNS rebinding | **On by default**: loopback, the tailnet name and `HERDWISE_PUBLIC_HOSTS`; `HERDWISE_ANY_HOST=1` turns it off |
| Tailscale identity (`HERDWISE_TRUSTED_USER`) | Rejects a different tailnet login | A request **without** the header is refused (loopback excepted) |
| Device gate (`HERDWISE_DEVICE_HEADER`, behind a proxy) | Unlisted or unidentified devices cannot write | Reads stay open; off by default |
| CSP, and pane output rendered as text | Terminal output cannot become script in the app | Does nothing against a caller of the API |
| Commands spawned as argv, never through a shell | No shell injection from the bridge's own calls | The programs run can execute code: git hooks and config, the repo's gate, `bun install` scripts. Which files spawn: [ADR 0072](.adr/0072-six-fichiers-du-bridge-lancent-des-processus.md) |

### Conventions, not barriers

- **Agent vs operator is the `x-herdwise-pane` header**, which the caller chooses to send. A local
  agent that omits it is treated as the operator, so the "operator only" refusals stop a cooperative
  agent, not a hostile or prompt-injected one. Some sensitive routes, including the one that sets a
  repo's gate command, do not check it at all.
- **Any local process running as you is an administrator.** There is no local token.

### Not protected against

- Prompt injection, from a repository, a web page or another agent's text. Agents act with your
  privileges.
- A malicious repository. A card's repo path comes from the request that created it, with no
  allowlist; the bridge runs git and `bun install` there and pre-approves the folder in Claude
  Code's trust settings.
- Control characters in text typed into a pane: only long pastes into Claude Code are filtered.
- Local disclosure: `<state-dir>/audit.log` keeps reply text (mode 0600). The systemd unit is
  barely sandboxed ([ADR 0008](.adr/0008-the-user-unit-cannot-have-a-mount-namespace.md)).

More detail: [ARCHITECTURE.md §6](docs/architecture/06-security-model.md).

## The shared board's journal

Sharing a repo's board is opt-in per repo, off by default
([ADR 0048](.adr/0048-board-partage-par-git-pair-a-pair-multi-utilisateur.md)). Once on, the bridge
keeps a journal in the local refs `refs/collie-board/journal` and `refs/collie-board/remote` and
**pushes it automatically to the `herdwise-board` branch of the chosen remote** (`collie-board`
before; that branch stays there, with its content, until you delete it). If that remote is public,
so is the journal.

It holds the board's history: card titles and specs, comments and other free text, runs, phases,
roadmap, git e-mail addresses, profiles (name, initials, photo), and whatever paths, log excerpts
or secrets ended up in that text. It also holds the images of the discussions, including the card
deliverables a message cites, in `discussions/`
([ADR 0081](.adr/0081-les-images-d-une-discussion-voyagent-sur-la-branche-du-board.md)); one received is
served only if its content matches its name, its type and the size cap.

What a line received from it must be to be applied
([ADR 0091](.adr/0091-une-ligne-du-journal-partage-est-verifiee-a-la-reception.md)):

- **Its date**: at most 24 hours ahead of this machine's clock. Later than that it waits for its date and
  never moves this machine's own clock.
- **Its machine**: the one that signs it is the one its file is named after.
- **Its type**: a card event is of a type this version sends itself.

A line set aside stops no other, stays in git, and is counted in the project's sharing settings. This checks
consistency, not identity: whoever can push to the branch is trusted with the board, as with the code.

Sharing on another remote than before
([ADR 0092](.adr/0092-changer-de-remote-demande-ce-qui-part.md)) requires the operator to say what goes; the
bridge refuses it otherwise. "Another" is judged on the remote's addresses, not its name.

- **From now on**: the board as it is (cards, phases, lots, roadmap, your profile), in a new history: no
  commit, past discussion, image or journal of the previous remote. What it left here is kept in local refs,
  `refs/collie-board/kept/*`, that no sync sends.
- **The whole history**: all of it, commits included. This enters a permanent git history.

Card texts go as they are in both cases, with whatever they contain. Nothing is deleted on the previous remote.

To keep it private:

- Share only to a remote whose readers may see all of the above. The project settings ask GitHub for
  the remote's visibility (`gh repo view`, when the setting is opened or turned on, never on a poll):
  sharing to a public repository is refused, by the bridge too, without an explicit second agreement,
  and a project already shared on one shows the warning. A remote that is not on `github.com`, or that
  `gh` cannot read, is said to be of unknown visibility and is not refused. A repository made public
  later is only flagged when you open the settings.
- Turn sharing off before you change the address of the shared remote (`git remote set-url`): the choice
  above is asked when you turn it on again.
- Never `git push --mirror` (or push `refs/*`) from a checkout that has these refs: it publishes
  them even to a remote you did not share to.
- Check a remote with `git ls-remote <remote> refs/heads/herdwise-board refs/heads/collie-board 'refs/collie-board/*'`.
- To withdraw it: turn sharing off in the project settings first, then
  `git push <remote> --delete herdwise-board` (and `collie-board` if it is still there). Treat anything already public as copied.

## A board kept out of the code's repository

A board shared on another repository than the code's has other readers. The board then publishes less in the
code's repository ([ADR 0094](.adr/0094-un-board-hors-du-depot-du-code-n-y-ecrit-que-des-titres.md)). "Another" is judged on the addresses of the
two remotes; when they cannot be read or compared, it counts as another.

- **Plan PR** (roadmap, decisions, reports): off, unless the operator chose otherwise. Turning it on asks for a
  confirmation when GitHub says the code is public, or cannot say. A choice made earlier is kept as it is.
- **PRs and commits the board writes**: the card's title and its short number, never the request or the criteria.
  The release PR lists titles, without phase names.
- **Still visible there**: card titles, lot names and branch names.
- **Agents** are told not to quote a discussion in a commit or a PR. This is an instruction, **not a barrier**.
- **Not undone**: what was pushed before, and the text of a PR already open.

### Creating that repository

When the code is public, or GitHub cannot say, turning sharing on first offers a private repository for the board alone
([ADR 0096](.adr/0096-le-depot-prive-du-board-est-note-avant-d-etre-cree.md)), created with this machine's `gh` account.

- **The operator only**: an agent pane gets a 403. The screen shows the account, the name and “private” before the creation.
- **Private is read back** from GitHub after the creation. Anything else, or no answer: no remote is added, nothing is sent.
- **A name already taken is refused**, never reused. Only the repository this clone asked for (`herdwise.boardRepo` in
  its git configuration) is picked up after a failure.
- **Herdwise never deletes a repository**, not even one it created and could not use.
- **An existing address** is `https` or `ssh`, without credentials; a public one still needs the second agreement.

## Joining a project

Accepting an invitation clones a repository someone else named, with this machine's git account
([ADR 0093](.adr/0093-rejoindre-un-projet-est-un-seul-parcours-et-l-invitation-n-a-pas-de-secret.md)). A hostile
repository is not covered: read the address before you accept, and the code before you start an agent in it.

- **The operator only**: an agent pane gets a 403 on every method, the preview included.
- **No secret in an invitation**: access comes from the git host. Forwarding the message grants nothing.
- **Addresses**: `https` and `ssh` only (`git@host:path` included); no credentials, no leading `-`. Git is held to
  the same transports, redirects and rewrite rules included. Arguments are argv elements after `--`, never a shell.
- **Nothing starts**: no agent, no dependency install, no git hook, no submodule. A Git LFS filter you configured
  globally still runs, as in any clone.
- **Nothing waits for an answer**: no password prompt, and an unknown ssh server key is refused, not accepted. A clone
  stops after 30 minutes, or when you cancel it.
- **The folder** is under a known project root, or confirmed. A folder that holds something is never written to, and a
  failed clone is removed.
- **Sharing** is turned on by accepting, never because a board branch exists, with the guards above: a backup first,
  a public remote refused without agreement, and the choice of what goes when the clone was shared elsewhere.
- **Logs** name the repository as `host/path`: no user name, credential or e-mail address.

## The people of a project

Herdwise can invite and remove people on a project's GitHub repositories, with this machine's `gh` account
([ADR 0095](.adr/0095-les-membres-d-un-projet-sont-ceux-de-github.md)). GitHub holds the access; the board keeps no list of its own.

- **The operator only**: an agent pane gets a 403 on every write, and may read the list. As everywhere, an agent
  that runs `gh` itself in its terminal is not stopped by this.
- **The repository comes from the project's remotes**, never from the request. A request that names one is refused.
- **Never the owner, never yourself**, and nothing at all when GitHub cannot say who you are.
- **An invitation gives write access** on a personal repository: GitHub has no read-only right there. On the code's
  repository, that is the right to push code.
- **Removing does not take back** what was downloaded, nor the pairing of that person's machine: revoke it in
  Settings → Peers, or it can still start agents where you allowed it. The preview lists the machines, and says which it
  cannot attribute to anyone.
- **A person is matched to the board only on a proof**, never on a likeness of names. A git address is declared by its
  author: the match informs, it grants nothing.
