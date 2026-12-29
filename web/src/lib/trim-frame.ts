import type { StyledLine } from "@/lib/blocks";
import { lineText } from "@/lib/harness/claude/markers";

// A full-frame TUI that centres its content (OpenCode's home: 54 blank rows, a left margin of 64 on
// a 200x120 pane) opens on emptiness in the mirror. Recognised by shape alone: blank rows above AND
// a margin shared by every written line. Only whitespace is ever removed.

/** Blank rows at the top, and columns of margin, from which a screen counts as centred. */
const MIN_TOP = 3;
const MIN_MARGIN = 2;
/** A longer blank run inside the frame (content, then a footer at the very bottom) folds to one row. */
const MAX_GAP = 2;

export function trimFrame(lines: StyledLine[]): StyledLine[] {
  const texts = lines.map(lineText);
  const written = texts.flatMap((t, i) => (t.trim() ? [i] : []));
  if (written.length === 0 || written[0]! < MIN_TOP) return lines;
  const margin = Math.min(...written.map((i) => texts[i]!.search(/\S/)));
  if (margin < MIN_MARGIN) return lines;

  const cut = (line: StyledLine): StyledLine => {
    let left = margin;
    const segments = line.segments.flatMap((s) => {
      const drop = Math.min(left, s.text.length);
      left -= drop;
      return drop === s.text.length ? [] : [{ ...s, text: s.text.slice(drop) }];
    });
    // The page fill after the content would only make the phone wrap; a panel before it keeps its own.
    const last = segments.pop();
    if (last) segments.push({ ...last, text: last.text.trimEnd() });
    return { ...line, segments };
  };

  return written.flatMap((i, n) => {
    const gap = n === 0 ? 0 : i - written[n - 1]! - 1;
    const blanks = lines.slice(i - (gap > MAX_GAP ? 1 : gap), i);
    return [...blanks, lines[i]!].map(cut);
  });
}
