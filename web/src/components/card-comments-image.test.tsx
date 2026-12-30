import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";

import { server } from "@/test/setup";
import { shrinkImage } from "@/lib/image-edit";
import { cardThread, projectThread } from "@/lib/board";
import { CardComments } from "./card-comments";

const URL_ = `/api/project/images/${"a".repeat(64)}.png`;
const shot = () => new File(["x"], "capture [1].png", { type: "image/png" });

/** The bridge's two routes, recording what went up. */
function bridge(commentsPath: string) {
  const seen = { uploads: [] as { repo: string | null; name: string | null }[], texts: [] as string[] };
  server.use(
    http.get(commentsPath, () => HttpResponse.json({ comments: [] })),
    http.post("/api/project/images", ({ request }) => {
      const q = new URL(request.url).searchParams;
      seen.uploads.push({ repo: q.get("repo"), name: q.get("name") });
      return HttpResponse.json({ ok: true, url: URL_ }, { status: 201 });
    }),
    http.post(commentsPath, async ({ request }) => {
      const { text } = (await request.json()) as { text: string };
      seen.texts.push(text);
      return HttpResponse.json({ comment: { id: 1, ts: Date.now(), by: null, as: "person", text, mentions: [] } }, { status: 201 });
    }),
  );
  return seen;
}

describe("an image in a thread", () => {
  it.each([
    ["a card's", cardThread("c1"), "/api/cards/c1/comments"],
    ["a project's", projectThread("/r"), "/api/project/comments"],
  ])("%s: pasted, previewed, attached, then sent alone", async (_n, thread, path) => {
    const seen = bridge(path);
    render(<CardComments thread={thread} repoPath="/r" />);
    const box = screen.getByRole("textbox");
    fireEvent.paste(box, { clipboardData: { items: [{ kind: "file", type: "image/png", getAsFile: shot }] } });
    await userEvent.click(await screen.findByRole("button", { name: "Attach" }));
    await screen.findByRole("button", { name: "Remove image #1" });
    expect(seen.uploads).toEqual([{ repo: "/r", name: "image.png" }]);
    await userEvent.click(screen.getByRole("button", { name: "Send the comment" }));
    const img = await screen.findByRole("img", { name: "capture 1" });
    expect(seen.texts).toEqual([`![capture 1](${URL_})`]);
    expect(img.getAttribute("src")).toBe(`${URL_}?repo=%2Fr`);
    expect((box as HTMLTextAreaElement).value).toBe("");
    expect(screen.queryByRole("button", { name: "Remove image #1" })).toBeNull();
  });

  it("paste then Enter attaches it once, sends nothing, and gives the field back", async () => {
    const seen = bridge("/api/cards/c1/comments");
    render(<CardComments thread={cardThread("c1")} repoPath="/r" />);
    const box = screen.getByRole("textbox");
    box.focus();
    fireEvent.paste(box, { clipboardData: { items: [{ kind: "file", type: "image/png", getAsFile: shot }] } });
    const attach = await screen.findByRole("button", { name: "Attach" });
    await waitFor(() => expect(document.activeElement).toBe(attach));
    // A held Enter: its repeats must not click the button again.
    expect(fireEvent.keyDown(attach, { key: "Enter", repeat: true })).toBe(false);
    await userEvent.keyboard("{Enter}");
    await screen.findByRole("button", { name: "Remove image #1" });
    await waitFor(() => expect(document.activeElement).toBe(box));
    expect(seen.uploads).toHaveLength(1);
    expect(seen.texts).toEqual([]);
  });

  it("chosen with the image button", async () => {
    const seen = bridge("/api/cards/c1/comments");
    const { container } = render(<CardComments thread={cardThread("c1")} repoPath="/r" />);
    expect(screen.getByRole("button", { name: "Attach image" })).toBeTruthy();
    await userEvent.upload(container.querySelector<HTMLInputElement>('input[type="file"]')!, shot());
    await userEvent.click(await screen.findByRole("button", { name: "Attach" }));
    await waitFor(() => expect(seen.uploads).toHaveLength(1));
  });

  it("several chosen at once go up one after the other, and all leave with the message", async () => {
    const seen = bridge("/api/cards/c1/comments");
    const { container } = render(<CardComments thread={cardThread("c1")} repoPath="/r" />);
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    expect(input.multiple).toBe(true);
    await userEvent.upload(input, ["a", "b", "c"].map((n) => new File(["x"], `${n}.png`, { type: "image/png" })));
    await screen.findByRole("button", { name: "Remove image #3" });
    expect(screen.queryByRole("button", { name: "Attach" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Send the comment" }));
    await waitFor(() => expect(seen.texts).toEqual([["a", "b", "c"].map((n) => `![${n}](${URL_})`).join(" ")]));
  });

  it("a shared repo says, by the button, that an image stays in the remote's history; an unshared one says nothing", async () => {
    server.use(http.get("/api/cards/c1/comments", () => HttpResponse.json({ comments: [], sync: { syncedAt: null, retrying: false, pending: [] } })));
    const { unmount } = render(<CardComments thread={cardThread("c1")} repoPath="/r" />);
    expect(await screen.findByText(/stays in its history/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Attach image" }).getAttribute("aria-describedby")).toBe("thread-image-shared");
    unmount();
    bridge("/api/cards/c1/comments");
    render(<CardComments thread={cardThread("c1")} repoPath="/r" />);
    await screen.findByText("No comment yet.");
    expect(screen.queryByText(/stays in its history/)).toBeNull();
  });

  it("a thread without a repo has nowhere to keep one: no button", () => {
    bridge("/api/cards/c1/comments");
    render(<CardComments thread={cardThread("c1")} repoPath={null} />);
    expect(screen.queryByRole("button", { name: "Attach image" })).toBeNull();
  });

  it("absent from this machine: its caption, and that it has not arrived", async () => {
    server.use(
      http.get("/api/cards/c1/comments", () => HttpResponse.json({ comments: [{ id: 1, ts: 1, by: null, as: "person", text: `![le plan](${URL_})`, mentions: [] }] })),
    );
    render(<CardComments thread={cardThread("c1")} repoPath="/r" />);
    fireEvent.error(await screen.findByRole("img", { name: "le plan" }));
    expect(screen.queryByRole("img", { name: "le plan" })).toBeNull();
    expect(screen.getByText(/le plan/).textContent).toContain("not arrived on this machine");
  });
});

describe("shrinkImage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const setup = (width: number, height: number) => {
    vi.stubGlobal("createImageBitmap", async () => ({ width, height, close: () => {} }));
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: () => {} } as never);
    const sizes: number[][] = [];
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (this: HTMLCanvasElement, cb, type) {
      sizes.push([this.width, this.height]);
      cb(new Blob(["small"], { type }));
    });
    return sizes;
  };

  it("brings the long side down to 2000 px, keeping the proportions and the type", async () => {
    const sizes = setup(4000, 1000);
    const out = await shrinkImage(shot());
    expect(sizes).toEqual([[2000, 500]]);
    expect(out.type).toBe("image/png");
  });

  it("leaves a small image and a gif as they are, turns a type the bridge refuses into jpeg", async () => {
    const sizes = setup(800, 600);
    const small = shot();
    expect(await shrinkImage(small)).toBe(small);
    const heic = await shrinkImage(new File(["x"], "a.heic", { type: "image/heic" }));
    expect(heic.type).toBe("image/jpeg");
    expect(sizes).toEqual([[800, 600]]);
    setup(4000, 4000);
    const gif = new File(["x"], "a.gif", { type: "image/gif" });
    expect(await shrinkImage(gif)).toBe(gif);
  });

  it("an image this browser cannot decode goes up as is", async () => {
    vi.stubGlobal("createImageBitmap", async () => Promise.reject(new Error("no")));
    const f = shot();
    expect(await shrinkImage(f)).toBe(f);
  });
});
