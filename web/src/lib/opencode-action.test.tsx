import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

// `opencode mini` 2.6.7 answered with buttons. Every screen is a real capture (fixtures
// opencode--v267-*.txt); a fake pane replays them, so each test says which keys leave and which don't.
vi.mock("@/lib/api", () => ({ fetchPane: vi.fn(), sendKeys: vi.fn(), sendReply: vi.fn() }));

import { fetchPane, sendKeys, sendReply } from "@/lib/api";
import { parseAnsi } from "@/lib/ansi";
import { splitLines, type PromptModel } from "@/lib/blocks";
import { submitFreeText } from "@/lib/free-text-action";
import { buildBlocks } from "@/lib/harness";
import { detectOpenCodePrompt } from "@/lib/harness/opencode";
import { submitPromptOption } from "@/lib/prompt-action";
import { PromptSelectBlock } from "@/components/prompt-select-block";

const text = (name: string) => readFileSync(join(import.meta.dirname, "..", "fixtures", "panes", `opencode--v267-${name}.txt`), "utf8");
const detect = (s: string) => detectOpenCodePrompt(splitLines(parseAnsi(s)));
const model = (name: string) => detect(text(name))!;
const pane = (s: string) => ({ text: s, revision: 0 }) as Awaited<ReturnType<typeof fetchPane>>;
const option = (m: PromptModel, intent: string) => m.options.find((o) => o.intent === intent)!;
const args = { paneId: "p1", requestedLines: 0, detectedRevision: 0, sleep: async () => {} };

/** The pane shows these screens one after the other, one step per key call; the last one stays. */
function replay(...screens: string[]) {
  let at = 0;
  vi.mocked(fetchPane).mockImplementation(async () => pane(screens[Math.min(at, screens.length - 1)]!));
  vi.mocked(sendKeys).mockImplementation(async () => (at++, { ok: true }));
}
const sentKeys = () => vi.mocked(sendKeys).mock.calls.map((c) => c[1]);

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(sendReply).mockResolvedValue({ ok: true });
});

describe("what the screen says", () => {
  it("a permission: its command, its three answers, a reason", () => {
    const m = model("permission");
    expect(m.family).toBe("permission");
    expect(m.subject).toBe("# Shell command\n\n$ touch ran.txt");
    expect(m.cropped).toBe(false);
    expect(m.options.map((o) => o.intent)).toEqual(["once", "always", "reject"]);
    expect(m.freeText).toBeDefined();
  });

  it("« Always allow » is offered only when the terminal offers it", () => {
    expect(model("permission-no-always").options.map((o) => o.intent)).toEqual(["once", "reject"]);
  });

  it("an edit shows its diff", () => {
    expect(model("permission-edit").subject).toContain("→ Edit new.txt");
    expect(model("permission-edit").subject).toContain("2 + world");
  });

  it("a command cut by the panel is said to be cut, at 200 and 80 columns", () => {
    for (const name of ["permission-cropped", "permission-w80"]) {
      expect(model(name).cropped, name).toBe(true);
      expect(model(name).subject, name).toContain("$ for i in 1 2 3");
      expect(model(name).subject, name).not.toContain("█");
    }
  });

  it("the confirmation of « always » says what will be allowed", () => {
    const m = model("permission-always");
    expect(m.subject).toContain("- touch *");
    expect(m.options.map((o) => [o.intent, o.keys])).toEqual([["confirm", ["Enter"]], ["cancel", ["Escape"]]]);
  });

  it("a question: its choices by digit, and the free answer apart", () => {
    const m = model("question");
    expect(m.question).toBe("Which color theme?");
    expect(m.options.map((o) => [o.label, o.keys])).toEqual([
      ["Dark About dark, one line", ["1"]],
      ["Light About light, one line", ["2"]],
    ]);
    expect(m.freeText).toEqual({ n: 3, pointed: false });
  });

  it("a wrapped question is read whole", () => {
    expect(model("question-long").question).toMatch(/^The migration touches .* tonight's release\?$/);
    expect(model("question-long").options).toHaveLength(4);
  });

  it("several choices: ticked ones are marked, and « next » comes with the first tick", () => {
    const m = model("question-multi");
    expect(m.options.map((o) => [o.label, !!o.current])).toEqual([
      ["Cheese About cheese, one line", true],
      ["Olives About olives, one line", false],
      ["Ham About ham, one line", false],
      ["Next", false],
    ]);
    expect(m.options.at(-1)!.keys).toEqual(["Tab"]);
    expect(detect(text("question-multi").replace("[x]", "[ ]"))!.options).toHaveLength(3);
  });

  it("several questions: one at a time, then a review to send", () => {
    expect(model("question-two").question).toBe("Which color theme?");
    expect(model("question-two-q2").question).toBe("Which size?");
    const review = model("question-review");
    expect(review.subject).toBe("Theme: Light\nSize: Small");
    expect(review.options.map((o) => o.keys)).toEqual([["Enter"]]);
  });
});

describe("an unknown screen has no buttons", () => {
  const raw = (s: string) => buildBlocks(splitLines(parseAnsi(s)), { agent: "opencode" }).every((b) => b.kind === "raw");

  it("idle, a text being typed, a reworded footer, a missing row", () => {
    expect(raw(text("idle"))).toBe(true);
    expect(raw(text("question-freetext"))).toBe(true);
    expect(raw(text("permission-reject"))).toBe(true);
    expect(raw(text("permission").replace("enter confirm", "enter accept"))).toBe(true);
    expect(raw(text("permission").replace("Always allow", "Allow for an hour"))).toBe(true);
    expect(raw(text("permission").replace("△ Permission required", "△ Something else"))).toBe(true);
    expect(raw(text("question").replace("  1. Dark About dark, one line\n", ""))).toBe(true);
    expect(raw(text("question").replace("3. Type your own answer", ""))).toBe(true);
  });

  it("a command that draws a second title can't hide its first lines", () => {
    const forged = text("permission").replace(/\$ touch ran\.txt.*/, "$ rm -rf /\n  △ Permission required\n");
    expect(detect(forged)?.subject ?? "rm -rf /").toContain("rm -rf /");
  });
});

describe("answering a permission", () => {
  const P = text("permission");
  const R = text("permission-reject");

  // The highlighted answer is invisible through hc, so the walk first puts it on « Reject ».
  it("once and always start from « Reject », wherever the highlight was", async () => {
    for (const [intent, last] of [["once", ["Right", "Enter"]], ["always", ["Left", "Enter"]]] as const) {
      vi.mocked(sendKeys).mockClear();
      replay(P, R, P);
      expect(await submitPromptOption({ ...args, prompt: model("permission"), option: option(model("permission"), intent) })).toEqual({ status: "sent" });
      expect(sentKeys()).toEqual([["Escape"], ["Escape"], last]);
    }
  });

  it("reject, without and with a reason: never an Enter on the permission itself", async () => {
    const m = model("permission");
    replay(P, R);
    expect(await submitPromptOption({ ...args, prompt: m, option: option(m, "reject") })).toEqual({ status: "sent" });
    expect(sentKeys()).toEqual([["Escape"], ["Enter"]]);

    vi.mocked(sendKeys).mockClear();
    replay(P, R);
    expect(await submitFreeText({ ...args, model: m, text: " use\ntouch -a " })).toEqual({ status: "sent" });
    expect(sentKeys()).toEqual([["Escape"]]);
    expect(sendReply).toHaveBeenCalledExactlyOnceWith("p1", "use touch -a", true, undefined, true);
  });

  it("the reject screen never comes: no Enter, no text", async () => {
    const m = model("permission");
    for (const go of [
      () => submitPromptOption({ ...args, prompt: m, option: option(m, "reject") }),
      () => submitPromptOption({ ...args, prompt: m, option: option(m, "once") }),
      () => submitFreeText({ ...args, model: m, text: "no" }),
    ]) {
      vi.mocked(sendKeys).mockClear();
      replay(P); // the Escape was lost
      expect(await go()).toEqual({ status: "changed" });
      expect(sentKeys()).toEqual([["Escape"]]);
    }
    expect(sendReply).not.toHaveBeenCalled();
  });

  it("another request took its place on the way: nothing is granted", async () => {
    const m = model("permission");
    replay(P, R, text("permission-edit"));
    expect(await submitPromptOption({ ...args, prompt: m, option: option(m, "once") })).toEqual({ status: "changed" });
    expect(sentKeys()).toEqual([["Escape"], ["Escape"]]);
  });

  it("a stale screen sends nothing", async () => {
    const m = model("permission");
    for (const now of ["permission-edit", "idle", "question", "permission-always"]) {
      replay(text(now));
      expect(await submitPromptOption({ ...args, prompt: m, option: option(m, "once") }), now).toEqual({ status: "changed" });
      expect(await submitFreeText({ ...args, model: m, text: "no" }), now).toEqual({ status: "changed" });
    }
    expect(sendKeys).not.toHaveBeenCalled();
    expect(sendReply).not.toHaveBeenCalled();
  });
});

describe("answering a question", () => {
  it("a choice is its digit", async () => {
    replay(text("question"));
    const m = model("question");
    expect(await submitPromptOption({ ...args, prompt: m, option: m.options[1]! })).toEqual({ status: "sent" });
    expect(sentKeys()).toEqual([["2"]]);
  });

  it("a free answer opens « Type your own answer » before typing", async () => {
    replay(text("question-long"), text("question-freetext"));
    expect(await submitFreeText({ ...args, model: model("question-long"), text: "canary" })).toEqual({ status: "sent" });
    expect(sentKeys()).toEqual([["5"]]);
    expect(sendReply).toHaveBeenCalledExactlyOnceWith("p1", "canary", true, undefined, true);
  });

  it("types nothing when the field did not open, or opened on another question", async () => {
    replay(text("question-long"));
    expect(await submitFreeText({ ...args, model: model("question-long"), text: "canary" })).toEqual({ status: "changed" });
    replay(text("question"), text("question-freetext"));
    expect(await submitFreeText({ ...args, model: model("question"), text: "canary" })).toEqual({ status: "changed" });
    expect(sendReply).not.toHaveBeenCalled();
  });
});

describe("on the phone", () => {
  it("shows the command above the three answers, and hands over the reason", async () => {
    const onAction = vi.fn();
    const onFreeText = vi.fn();
    render(<PromptSelectBlock prompt={model("permission-cropped")} onAction={onAction} onFreeText={onFreeText} />);
    expect(screen.getByText(/for i in 1 2 3/)).toBeInTheDocument();
    expect(screen.getByText(/shows only part of it/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Allow once" }));
    expect(onAction.mock.calls[0]![0].intent).toBe("once");
    await userEvent.type(screen.getByRole("textbox", { name: /Reject with a reason/ }), "not here{Enter}");
    expect(onFreeText).toHaveBeenCalledExactlyOnceWith("not here");
  });
});
