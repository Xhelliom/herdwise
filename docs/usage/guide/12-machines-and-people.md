# Several machines, several people

**Status:** ✅ decided — 2026-12-02.

## Drive another machine
1. On machine B: **Settings → Peers → Invite a peer** → a code (10 min, single use).
2. On machine A: **Add a peer** → B's address + **Code** → **Pair**. Option “Let {name} drive this machine too?”.
3. On the hosting machine: the project's **Settings** tab → **Offer this repo to the other machines** + **Allow launching from {peer}**.
4. On a card: **Launch on** → pick the machine.

**What you should see**: “Machine: {name} — switch”; **Test the connection** → “Reached — … offers n environment(s)”.

**Traps**
- “launch not granted by {peer}”: the other machine has not allowed it (step 3).
- “Token refused (401)”: pair again. **Revoke** / **Forget** undo a pairing.
- A card running on a peer does not change environment: **End the session on {peer}** first.

## Name your machines
1. **Settings → Peers → Short name of this machine** (12 characters at most, empty to erase).
2. **Icon of the installed app**: pick one of the five dogs → **Save**.
3. Do it on each machine: every name and every dog is its own.

**What you should see**: once a machine is linked, either way, the name in the header, phone included; the installed app is called “Herdwise <name>” and wears the dog you picked, as does the browser tab. Inside the app the mascot stays the kelpie. Pairing names do not change.

**Trap**: an app already installed may ask you to confirm the new name or icon, or need to be reinstalled.

## Join a shared project
1. **Add a project → Join a project**: paste the invitation, or the repository's address.
2. **Check**: the code's and the board's addresses, your access to each, the folder (editable), the name you will write as.
3. **Accept**: get the code, add the project, back up, connect the board. You may close the screen; come back through **Add a project**.

**What you should see**: the project opens with “You joined …”. No agent starts.

**Back to “Add a project”** leaves a failed or finished join; a failed one stays under **Join a project**.

**Traps**
- “Code access: no”: send the ready-made message to whoever invited you, then **Check again**. Nothing was cloned.
- “No shared board at this address”: **Add without sharing**, or ask them to share it.
- “This folder already holds something”: pick another folder.
- “The server cannot be reached”: check the network, then **Check again** or **Try again** (done steps are kept).

## Work with others
- **My profile**: your name and photo.
- Every action carries “by {name}”; filter by assignee.
- **Discussion** and `@name` ([08](./08-discussion-mentions.md)). Sync ~1 min.
- A lot is launched only by its creator.
- Reviews, protected branches, releases, sharing the board: [14](./14-team-review-and-release.md).

## Invite someone to a project (GitHub)
1. The project's **Settings** tab → **Members**: one line per person, with access to the code and the board.
2. **Invite** → their GitHub login. Read what will happen → **Send the invitation**.
3. **Send them this**: **Copy** or **Share** the message. Herdwise sends no e-mail. They paste it in **Join a project**.
4. **Remove** on their line: read what gets cut and what stays open → **Confirm the removal**.

**What you should see**: the person under **Pending invitations** until they accept (**Cancel the invitation** withdraws it).

**Traps**
- People with the code see what agents publish there (commits, pull requests).
- Removing does not revoke their machines (**Settings → Peers**) or take back what they downloaded.
- “gh is not signed in”: run `gh auth login` on this machine, then **Try again**.
- Only a repository administrator invites or removes. Another host than GitHub: use its own page.
