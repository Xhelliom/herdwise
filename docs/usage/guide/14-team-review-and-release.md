# Team: review, protect, release

**Status:** ✅ decided — 2026-12-19.

Pairing machines and names: [12](./12-machines-and-people.md). The settings below are in the project's
**Settings** tab, section **Review and merge**, and hold **for this machine only**: each person sets
their own.

## Choose how PRs get merged
**Merge**:
- **Automatic** (default): the board merges a PR once its CI is green.
- **After review**: it also waits for another GitHub account (owner, member or collaborator) to approve
  the PR's **last** commit. Cards go through a PR, even with **Merge without a PR** on.

**Work branch** → **Save**: new cards start from it and their PRs target it. Empty: the repository's
default branch.

**Protect the main branch ({branch})** (tick), or **Branch to protect** → **Protect**: the board never
merges into it.

**Traps**
- A new commit voids the approval. An approval can take up to 30 min to be picked up.
- “Auto-merge still armed”: GitHub will still merge those PRs without a review. Turn it off on GitHub.
- A protected branch stops the board, not a push from an agent's terminal: only GitHub's own branch
  protection does.

## Ask for a review
Needs **After review**.
1. **Open PRs** → the PR → **Ask for a review** → **Reviewer** (a member, or **Any other member**) → **Ask**.
   The PR must belong to a card. When launching a lot, you can pick the **Reviewer** there too.
2. The person asked: **Project** tab → **Reviews asked of you** (plus a notification).

**Traps**
- The request reaches a colleague's board only if the board is shared (below).
- GitHub names them only if `.herdwise/people.toml` gives them a `github` login
  ([format](../../../skills/herdwise/SKILL.md)). “GitHub refused the reviewer”: asked in the board only.

## Review a PR
**Open PRs** → the PR → **Your review**:
- **Approve**.
- **Request changes** → **What should change?** → **Send the request**: it goes to the card's agent.

**Traps**
- **No buttons on your own PR**: GitHub does not let its author review it, and your agents open PRs with
  your account.
- **Alone on the project**, nobody can approve: stay on **Automatic**, or read the PR and tap **Merge**
  yourself (card or PR screen).

## Prepare the release PR
Needs a saved **Work branch** and another, protected, branch.
**Project** tab (or **Settings**) → **Prepare the release PR** (several targets: **To which branch?**).

**What you should see**: “PR #n opened”, or “updated” on a later tap; its text lists the cards. The board
**never merges it**: **Merge on GitHub**, with **Create a merge commit** (squash or rebase would make the
branches diverge).

**Traps**
- “Nothing to release”: the protected branch already has it all.
- “has commits that are not pushed”: push the work branch first.

## Share the board
**Settings** → **Share this board on git** (choose the **Remote** if there are several) → read → **Confirm**.

Sent to a `herdwise-board` branch: cards and specs, agent reports, comments and discussion images, names,
git e-mail addresses and photos, and any local path written in that text. **It stays in the branch's
history**, even after you stop sharing.

**Public code** (or visibility unknown): you are first asked where the board goes.
1. **A separate private repository** (recommended): pick the account and the name → **Continue** → read → **Create the
   private repository**. Then **Confirm** the sharing.
2. **A repository that already exists**: paste its address.
3. **The code's repository**: whoever can read the code can read the board.

**What you should see**: “Shared on board”. If something fails on the way, turn sharing on again: the repository
already created is picked up. Herdwise never deletes a repository; do it on GitHub if you change your mind.

**Change remote**: turn sharing off, choose the other **Remote**, turn it on again. You are asked what goes, and
**Confirm** stays off until you choose:
- **From now on**: cards, phases, lots and roadmap as they are, without past discussions, images, journal or commits.
- **The whole history**: all of it. This enters a permanent git history.

Nothing is deleted here or on the previous remote, and past discussions stay readable on this machine. Sharing
again on the same remote asks nothing. If the new remote already has a board, it is rebuilt here, then your cards
it does not know are added to it.

**Traps**
- **Public repository**: anyone can read all of it. **Confirm** stays off until you tick **I agree to make
  all of this public**. Otherwise, choose the separate private repository.
- Members need access to both repositories: invite them from **Members** ([12](./12-machines-and-people.md)).
- **Shared on another repository than the code's**: the plan PR is off unless you turn it on (**Settings** →
  **Export the plan at the end of each lot**), and PRs carry the card's title and number only. Titles stay visible there.
- “Visibility of {remote} unknown” (not on GitHub, or GitHub did not answer): nothing blocks you — check
  who can read it first.
- To change the address of the shared remote (`git remote set-url`), turn sharing off first.
- Visibility is checked when you turn sharing on, not at each send: making the repo public later
  publishes the history.
