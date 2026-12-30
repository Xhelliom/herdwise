import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { useRef, useState } from "react";

import { AttachedImages, ImagePreviewSheet } from "@/components/image-attach";
import { useImageUpload } from "@/hooks/use-image-upload";
import { setPreference } from "@/i18n";
import { Toaster } from "@/components/ui/sonner";
import { clearStatus } from "@/lib/status";
import { server } from "@/test/setup";
import { NewCardSheet } from "./new-card-sheet";

// Any file goes through the image's own mechanism, minus the preview: a chip and a [File #N] token.

let owner = 0;
function Box({ paneId, upload, caret }: { paneId: string; upload?: (f: File) => Promise<string>; caret?: boolean }) {
  const [text, setText] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const up = useImageUpload({ paneId, text, setText, upload, inputRef: caret ? inputRef : undefined });
  return (
    <>
      <ImagePreviewSheet upload={up} />
      <AttachedImages upload={up} />
      <textarea ref={inputRef} value={text} onChange={(e) => setText(e.target.value)} onPaste={up.onPaste} />
      <output>{up.expand(text)}</output>
      <Toaster />
    </>
  );
}

const pdf = () => new File(["x".repeat(1500)], "devis.pdf", { type: "application/pdf" });
const png = (name = "image.png") => new File(["x"], name, { type: "image/png" });
const paste = (box: HTMLElement, files: File[], text = "") =>
  fireEvent.paste(box, {
    clipboardData: { items: files.map((f) => ({ kind: "file", type: f.type, getAsFile: () => f })), getData: () => text },
  });

beforeEach(() => {
  setPreference("en");
  clearStatus();
  let n = 0;
  server.use(http.post(/\/api\/pane\/[^/]+\/upload$/, () => HttpResponse.json({ ok: true, path: `/up/${++n}` })));
});

function box(upload?: (f: File) => Promise<string>, caret?: boolean) {
  const { container } = render(<Box paneId={`f${owner++}`} upload={upload} caret={caret} />);
  return { area: screen.getByRole("textbox"), sent: container.querySelector("output")! };
}

describe("attaching any file", () => {
  it("a file goes straight in, as a chip and a token its path replaces", async () => {
    const { area, sent } = box();
    paste(area, [pdf()]);
    await waitFor(() => expect(area).toHaveValue("[File #1]"));
    expect(screen.queryByRole("button", { name: "Attach" })).toBeNull();
    expect(screen.getByText("devis.pdf")).toBeInTheDocument();
    expect(screen.getByText("1.5 kB")).toBeInTheDocument();
    expect(sent).toHaveTextContent("/up/1");
    fireEvent.click(screen.getByRole("button", { name: "Remove devis.pdf" }));
    expect(area).toHaveValue("");
  });

  it("numbers files and images in one series, and survives a change of language", async () => {
    const { area, sent } = box();
    paste(area, [pdf()]);
    await waitFor(() => expect(area).toHaveValue("[File #1]"));
    paste(area, [png()]);
    fireEvent.click(await screen.findByRole("button", { name: "Attach" }));
    await waitFor(() => expect(area).toHaveValue("[File #1] [Image #2]"));
    setPreference("fr");
    paste(area, [pdf()]);
    await waitFor(() => expect(area).toHaveValue("[File #1] [Image #2] [Fichier #3]"));
    expect(sent).toHaveTextContent("/up/1 /up/2 /up/3");
  });

  it("two files pasted before the first one is up get two numbers", async () => {
    const { area, sent } = box();
    paste(area, [pdf()]);
    paste(area, [pdf()]);
    await waitFor(() => expect(area).toHaveValue("[File #1] [File #2]"));
    expect(sent).toHaveTextContent("/up/1 /up/2");
  });

  it("text pasted with a picture of itself stays text; a copied file whose text is its name is a file", async () => {
    const { area } = box();
    expect(paste(area, [png()], "A1\tB1")).toBe(true); // not prevented: the browser pastes the text
    expect(screen.queryByRole("button", { name: "Attach" })).toBeNull();
    expect(paste(area, [pdf()], "/home/me/devis.pdf")).toBe(false);
    await waitFor(() => expect(area).toHaveValue("[File #1]"));
  });

  it("over 25 MB: refused before it leaves, with a clear message", async () => {
    const { area } = box();
    const big = pdf();
    Object.defineProperty(big, "size", { value: 25 * 1024 * 1024 + 1 });
    paste(area, [big]);
    expect(await screen.findByText("devis.pdf is too large (25 MB max)")).toBeInTheDocument();
    expect(area).toHaveValue("");
  });

  it("a discussion, with its own upload, ignores a pasted file", () => {
    const { area } = box(async () => "x");
    expect(paste(area, [pdf()])).toBe(true);
    expect(area).toHaveValue("");
  });

  it("the new card offers Image then File, each opening its own picker", async () => {
    const accepts: string[] = [];
    const click = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(function (this: HTMLInputElement) {
      if (this.type === "file") accepts.push(this.accept);
    });
    render(<NewCardSheet open onClose={() => {}} onCreate={() => {}} tags={[]} />);
    const buttons = screen.getAllByRole("button", { name: /^(Image|File)$/ });
    expect(buttons.map((b) => b.textContent)).toEqual(["Image", "File"]);
    for (const b of buttons) await userEvent.click(b);
    expect(accepts).toEqual(["image/*", ""]);
    click.mockRestore();
  });

  it("the new card sends the path", async () => {
    let made: { spec?: string | null } = {};
    render(<NewCardSheet open onClose={() => {}} onCreate={(c) => void (made = c)} tags={[]} />);
    const area = screen.getByRole("textbox", { name: /what needs doing/i });
    await userEvent.type(area, "Lis");
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    expect(input.accept).toBe(""); // no filter: the phone offers photos, camera and files
    fireEvent.change(input, { target: { files: [pdf()] } });
    await waitFor(() => expect(area).toHaveValue("Lis [File #1]"));
    await userEvent.click(screen.getByRole("button", { name: /add to backlog/i }));
    await waitFor(() => expect(made.spec).toBe("Lis /up/1"));
  });
});

describe("attaching several at once", () => {
  it("three images go straight up, in order, each with its number and its ✕", async () => {
    const { area, sent } = box();
    paste(area, [png("a.png"), png("b.png"), png("c.png")]);
    await waitFor(() => expect(area).toHaveValue("[Image #1] [Image #2] [Image #3]"));
    expect(screen.queryByRole("button", { name: "Attach" })).toBeNull();
    expect(sent).toHaveTextContent("/up/1 /up/2 /up/3");
    fireEvent.click(screen.getByRole("button", { name: "Remove image #2" }));
    expect(area).toHaveValue("[Image #1] [Image #3]");
  });

  it("lands them together at the caret, in the order chosen", async () => {
    const { area } = box(undefined, true);
    await userEvent.type(area, "avant après");
    (area as HTMLTextAreaElement).setSelectionRange(5, 5);
    paste(area, [png(), pdf()]);
    await waitFor(() => expect(area).toHaveValue("avant [Image #1] [File #2] après"));
  });

  it("one that fails or is too large is named, the others are attached", async () => {
    let n = 0;
    server.use(
      http.post(/\/api\/pane\/[^/]+\/upload$/, () =>
        ++n === 2 ? HttpResponse.json({ ok: false, error: "disk full" }) : HttpResponse.json({ ok: true, path: `/up/${n}` }),
      ),
    );
    const { area, sent } = box();
    const big = png("big.png");
    Object.defineProperty(big, "size", { value: 25 * 1024 * 1024 + 1 });
    paste(area, [png("a.png"), png("b.png"), big, png("c.png")]);
    expect(await screen.findByText("big.png is too large (25 MB max) · b.png: disk full")).toBeInTheDocument();
    expect(sent).toHaveTextContent("/up/1 /up/3");
    expect(screen.getAllByRole("button", { name: /^Remove image/ })).toHaveLength(2);
  });

  it("both pickers take several", async () => {
    let made: { spec?: string | null } = {};
    render(<NewCardSheet open onClose={() => {}} onCreate={(c) => void (made = c)} tags={[]} />);
    const inputs = [...document.querySelectorAll<HTMLInputElement>('input[type="file"]')];
    expect(inputs.map((i) => i.multiple)).toEqual([true, true]);
    const area = screen.getByRole("textbox", { name: /what needs doing/i });
    await userEvent.type(area, "Lis");
    fireEvent.change(inputs[0]!, { target: { files: [png(), pdf()] } });
    await waitFor(() => expect(area).toHaveValue("Lis [Image #1] [File #2]"));
    await userEvent.click(screen.getByRole("button", { name: /add to backlog/i }));
    await waitFor(() => expect(made.spec).toBe("Lis /up/1 /up/2"));
  });
});
