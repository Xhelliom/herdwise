// A thread's images on the shared board (ADR 0081): they ride the journal's own send and receive, so no
// loop, timer or push of their own. On a send, the images the messages cite go in the SAME commit; on a
// receive, they are in the store before the message shows. An unshared repo never gets here.

import { join } from "node:path";

import { COMMENT_EVENT } from "./comments.ts";
import { PROJECT_COMMENT_EVENT, type BoardDb, type JournalEntry } from "./db.ts";
import { deliverablesRoot, MAX_DELIVERABLE_BYTES, resolveDeliverable } from "./deliverables.ts";
import { receiveJournal, sendJournal } from "./git.ts";
import { realGit, type JournalGit } from "./journal-sync.ts";
import { BRANCH_FOLDER, contentName, pullThreadImage, threadImagesDir, threadImagesIn } from "./thread-images.ts";

/** A cited image: a thread's own (1), or a card's deliverable (2, 3) — the addresses the app shows (card-comments.tsx). */
const CITED = /(!\[[^\]\n]*\]\()(?:\/api\/project\/images\/([0-9a-f]{64}\.(?:png|jpg|gif|webp))|\/api\/cards\/([\w-]+)\/deliverables\/([\w-](?:[\w. -]|%20)*\.(?:png|jpe?g|gif|webp)))\)/g;

/** The message a journal line carries, or null when it is no comment. Pure. */
function messageOf({ event }: JournalEntry): string | null {
  const comment = event.type === PROJECT_COMMENT_EVENT || (event.type === "card.event" && event.fields.type === COMMENT_EVENT);
  const text = comment ? (event.fields.payload as { text?: unknown } | null)?.text : null;
  return typeof text === "string" ? text : null;
}

/**
 * The lines to send and the images they cite, by path on the branch. Each image is named by what it IS, so
 * a cited deliverable, or an image whose extension lies, gets its address rewritten in the line sent. One
 * that is gone from here or is no image stays as written: it will never be pushable, and must not hold the rest.
 */
async function withImages(stateDir: string, db: BoardDb, repo: string, entries: JournalEntry[]): Promise<{ entries: JournalEntry[]; images: Map<string, string> }> {
  const images = new Map<string, string>();
  const out: JournalEntry[] = [];
  for (const e of entries) {
    const text = messageOf(e);
    let sent = text;
    for (const m of text?.matchAll(CITED) ?? []) {
      const [whole, open, own, cardId, deliverable] = m;
      if (own) await pullThreadImage(stateDir, repo, own).catch(() => {}); // a line sent again, its image only in this pair's ref
      // Another repo's card may not be shared: nothing of it leaves through a message of this one.
      else if (db.getCard(cardId!)?.repoPath !== repo) continue;
      const file = own
        ? await resolveDeliverable(threadImagesDir(stateDir, repo), own)
        : await resolveDeliverable(join(deliverablesRoot(stateDir), cardId!), deliverable!.replaceAll("%20", " "));
      if (!file || Bun.file(file).size > MAX_DELIVERABLE_BYTES) continue;
      const bytes = await Bun.file(file).bytes().catch(() => null);
      const name = bytes && contentName(bytes);
      if (!name) continue;
      images.set(`${BRANCH_FOLDER}/${name}`, file);
      sent = sent!.replaceAll(whole, () => `${open}/api/project/images/${name})`);
    }
    out.push(sent === text ? e : { ...e, event: { ...e.event, fields: { ...e.event.fields, payload: { ...(e.event.fields.payload as object), text: sent } } } });
  }
  return { entries: out, images };
}

/** The journal's git half, its threads' images with it. */
export const journalGitWithImages = (stateDir: string, db: BoardDb): JournalGit => ({
  ...realGit,
  receive: async (repo, remote, whole) => {
    const r = await receiveJournal(repo, remote, undefined, whole);
    if (r.ok)
      for (const name of new Set(r.entries.flatMap((e) => threadImagesIn(messageOf(e) ?? ""))))
        // Not kept (a full disk): the message goes on, and opening it tries again (thread-images.ts).
        await pullThreadImage(stateDir, repo, name).catch((err) => console.error(`[thread-images] ${name}: ${(err as Error).message}`));
    return r;
  },
  send: async (repo, remote, pairId, outbox, message) => {
    const { entries, images } = await withImages(stateDir, db, repo, outbox);
    return sendJournal(repo, remote, pairId, entries, undefined, message, images);
  },
});
