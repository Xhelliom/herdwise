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
