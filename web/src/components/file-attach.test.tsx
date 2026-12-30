import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { useState } from "react";

import { AttachedImages, ImagePreviewSheet } from "@/components/image-attach";
import { useImageUpload } from "@/hooks/use-image-upload";
import { setPreference } from "@/i18n";
import { Toaster } from "@/components/ui/sonner";
import { clearStatus } from "@/lib/status";
import { server } from "@/test/setup";
import { NewCardSheet } from "./new-card-sheet";

// Any file goes through the image's own mechanism, minus the preview: a chip and a [File #N] token.

let owner = 0;
function Box({ paneId, upload }: { paneId: string; upload?: (f: File) => Promise<string> }) {
  const [text, setText] = useState("");
  const up = useImageUpload({ paneId, text, setText, upload });
  return (
    <>
      <ImagePreviewSheet upload={up} />
      <AttachedImages upload={up} />
      <textarea value={text} onChange={(e) => setText(e.target.value)} onPaste={up.onPaste} />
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

function box(upload?: (f: File) => Promise<string>) {
  const { container } = render(<Box paneId={`f${owner++}`} upload={upload} />);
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
