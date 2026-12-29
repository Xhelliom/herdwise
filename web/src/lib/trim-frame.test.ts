import { parseAnsi } from "@/lib/ansi";
import { splitLines } from "@/lib/blocks";
import { lineText } from "@/lib/harness/claude/markers";
import { trimFrame } from "./trim-frame";

const run = (screen: string[]) => trimFrame(splitLines(parseAnsi(screen.join("\n")))).map((l) => lineText(l).trimEnd());
const blank = (n: number) => Array<string>(n).fill(" ".repeat(60));

describe("trimFrame", () => {
  it("brings a centred full-frame screen to the top left, keeping every character", () => {
    const screen = [...blank(10), "        \x1b[1mLOGO\x1b[0m", "", "      ┃  Ask", ...blank(20), " ".repeat(40) + "2.0.12", ...blank(4)];
    expect(run(screen)).toEqual(["  LOGO", "", "┃  Ask", "", " ".repeat(34) + "2.0.12"]);
    // the fill right of the content goes too
    expect(trimFrame(splitLines(parseAnsi([...blank(3), "    x" + " ".repeat(50)].join("\n")))).map(lineText)).toEqual(["x"]);
  });

  it("leaves output alone when it is not surrounded by emptiness", () => {
    // no left margin (a shell), then no blank top (a conversation)
    for (const screen of [[...blank(10), "$ ls", "  a  b"], ["    answer", ...blank(10), "    prompt"]]) {
      expect(run(screen)).toEqual(screen.map((l) => l.trimEnd()));
    }
  });
});
