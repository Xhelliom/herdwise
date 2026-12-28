import { useState } from "react";
import type { ClipboardEvent, Dispatch, RefObject, SetStateAction } from "react";

import * as api from "@/lib/api";
import { setStatus } from "@/lib/status";
import { t } from "@/i18n";
import { boardErrorMessage } from "@/lib/board";

// Attaching a file, once, for every text box that can carry one. An image goes through a preview (and
// its retouch); any other file goes straight up, under a `[File #N]` token.
//
// Herdr's socket only carries text, so a file can never be "pasted" anywhere: it is uploaded to a
// host file and the message references its PATH (the agent reads it there). The draft
// never shows that path: it carries a readable `[Image #N]` token at the caret, as Claude Code does,
// and the surface calls `expand()` on what it sends, which puts each path where its token stands —
// once. That round-trip is identical whether the draft is a reply to a live pane or the brain dump of
// a card that doesn't exist yet, so it lives here rather than next to each textarea.
//
// `paneId` is only ever the upload's OWNER: the bridge uses it for the saved filename's prefix and
// the audit line, never to route anything, so a surface with no pane (the new-card sheet) passes its
// own label and gets an honestly-named file.

export function imageToken(n: number): string {
  return `[Image #${n}]`;
}

/** The bridge's own cap (bridge/uploads.ts), said here before the bytes leave the phone. */
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

const isImage = (file: File) => file.type.startsWith("image/");

/**
 * A `data:` URL of the file, or null. The bridge's CSP is `img-src 'self' data:` — a `blob:` URL is
 * refused there and renders as a broken image, so every local preview goes through this.
 */
export function dataUrl(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(typeof r.result === "string" ? r.result : null);
    r.onerror = () => resolve(null);
    r.readAsDataURL(file);
  });
}

// What each owner's draft carries, kept past a remount: the composer restores its draft text when a
// pane re-opens, and a token restored without its image would be sent literally.
const store = new Map<string, AttachedImage[]>();

export interface UseImageUploadOptions {
  /** Who the upload belongs to — a real pane id, or a label for a surface that has no pane. */
  paneId: string;
  /** The herdr session to scope the upload to; omit for the primary (the board is always primary). */
  session?: string;
  /** Refuse uploads (a gone pane, a read-only device). */
  disabled?: boolean;
  /** The draft — read to show only the thumbnails whose token is still in it. */
  text: string;
  /** The draft the token is inserted into. */
  setText: Dispatch<SetStateAction<string>>;
  /** The draft's textarea — the token lands at its caret; without it, at the end. */
  inputRef?: RefObject<HTMLTextAreaElement | null>;
  /** Where the file goes, and what stands in for its token when sent; default: the host's uploads, and its path. A surface that sets it (a discussion, kept in git) takes images only. */
  upload?: (file: File) => Promise<string>;
  /** Ran after a token lands — the composer re-focuses its input so the keyboard stays up. */
  onAppended?: () => void;
}

/** What this draft carries: its token and number, its host path, and a `data:` URL to show an image. */
export interface AttachedImage {
  n: number;
  /** As written in the draft — kept, because a file's token follows the language of the moment. */
  token: string;
  /** Set for anything but an image: what its chip says. */
  file?: { name: string; size: number };
  path: string;
  url: string | null;
}

export interface ImageUpload {
  uploading: boolean;
  /** A pasted / picked image waiting in the preview (Attach as is, or Edit first). */
  pending: File | null;
  /** Take a file in — an image to the preview, any other straight up. What paste and the picker both do. */
  pick(file: File): void;
  /** Close the preview without uploading. */
  dismiss(): void;
  /** The images and files whose token is still in the draft, oldest first. */
  images: AttachedImage[];
  /** Take an attachment's token back out of the draft. */
  remove(n: number): void;
  /** What to send: the draft with every token replaced by its image's path (or what `upload` gave), set off by spaces. */
  expand(text: string): string;
  /** Upload one file and put its token in the draft — the preview's Attach. */
  uploadImage(file: File): Promise<void>;
  /**
   * Paste handler. Only intercepts when the clipboard is a file — a text paste (the common case) falls
   * through untouched, even when it comes with a picture of itself (a spreadsheet's cells).
   */
  onPaste(e: ClipboardEvent<HTMLElement>): void;
}

export function useImageUpload({
  paneId,
  session,
  disabled,
  text,
  setText,
  inputRef,
  upload,
  onAppended,
}: UseImageUploadOptions): ImageUpload {
  const key = `${session ?? ""}|${paneId}`;
  // The numbers of the uploads on their way: a second file pasted meanwhile takes the next one.
  const [inFlight, setInFlight] = useState<number[]>([]);
  const [pending, setPending] = useState<File | null>(null);
  const [attached, setAttached] = useState<AttachedImage[]>(() => store.get(key) ?? []);
  // A sent (cleared) or hand-edited draft drops the thumbnail with the token.
  const images = attached.filter((a) => text.includes(a.token));

  async function uploadImage(file: File) {
    if (disabled) return;
    setPending(null);
    if (!upload && file.size > MAX_UPLOAD_BYTES) {
      setStatus(t("file.tooLarge", { name: file.name }), "error");
      return;
    }
    // One series for images and files, so no two tokens share a number.
    const n = Math.max(0, ...images.map((a) => a.n), ...inFlight) + 1;
    if (inFlight.length === 0) store.set(key, images); // forget what was sent or taken out
    setInFlight((prev) => [...prev, n]);
    try {
      const res = upload ? { ok: true as const, path: await upload(file) } : await api.uploadImage(paneId, file, session);
      if (res.ok) {
        const image = !!upload || isImage(file);
        const token = image ? imageToken(n) : t("file.token", { n });
        const item: AttachedImage = image
          ? { n, token, path: res.path, url: await dataUrl(file) }
          : { n, token, path: res.path, url: null, file: { name: file.name, size: file.size } };
        const next = [...(store.get(key) ?? []), item];
        store.set(key, next);
        setAttached(next);
        const el = inputRef?.current;
        setText((prev) => {
          const start = Math.min(el?.selectionStart ?? prev.length, prev.length);
          const end = Math.max(start, Math.min(el?.selectionEnd ?? start, prev.length));
          const before = prev.slice(0, start);
          return `${before}${before && !/\s$/.test(before) ? " " : ""}${token}${prev.slice(end)}`;
        });
        onAppended?.();
        setStatus(t(image ? "pane.imageAdded" : "pane.fileAdded"), "success");
      } else {
        setStatus(res.error, "error");
      }
    } catch (err) {
      setStatus(boardErrorMessage(err), "error");
    } finally {
      setInFlight((prev) => prev.filter((x) => x !== n));
    }
  }

  function onPaste(e: ClipboardEvent<HTMLElement>) {
    if (disabled) return;
    const files = Array.from(e.clipboardData.items)
      .filter((item) => item.kind === "file")
      .map((item) => item.getAsFile())
      .filter((f): f is File => f !== null);
    const file = upload ? files.find(isImage) : files[0];
    if (!file) return;
    // A file copied in a file manager comes with its name or path as text; any other text is what was copied.
    const lines = (e.clipboardData.getData?.("text/plain") ?? "").split(/\r?\n/).filter((l) => l.trim());
    if (!lines.every((l) => files.some((f) => f.name === l.trim().split(/[/\\]/).pop()))) return;
    e.preventDefault();
    pick(file);
  }

  function pick(file: File) {
    if (disabled) return;
    if (upload || isImage(file)) setPending(file);
    else void uploadImage(file);
  }

  function remove(n: number) {
    const token = images.find((a) => a.n === n)?.token;
    if (token) setText((prev) => prev.split(token).join("").replace(/ {2,}/g, " ").trim());
  }

  function expand(draft: string) {
    return draft.replace(/\[(?:Image|File|Fichier) #\d+\]/g, (token: string, at: number) => {
      const img = images.find((a) => a.token === token);
      if (!img) return token;
      const prev = draft[at - 1];
      const next = draft[at + token.length];
      return `${prev && !/\s/.test(prev) ? " " : ""}${img.path}${next && !/\s/.test(next) ? " " : ""}`;
    });
  }

  return { uploading: inFlight.length > 0, pending, pick, dismiss: () => setPending(null), images, remove, expand, uploadImage, onPaste };
}
