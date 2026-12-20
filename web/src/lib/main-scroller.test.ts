// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// jsdom computes no layout, so the rule itself is what is held: an unpositioned scrolling <main> lets
// its `sr-only` (absolute) children stretch the document, which then scrolls over the list.
it("positions every <main>, so its absolute children cannot escape its scroll", () => {
  const css = readFileSync(resolve(__dirname, "../index.css"), "utf8");
  expect(css).toMatch(/\n\s*main \{\s*position: relative;\s*\}/);
});
