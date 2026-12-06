// The landing page at the root of GitHub Pages (docs/site/index.html): what it must offer, and that it
// loads nothing from anywhere else. pages.yml lays it out next to the demo; a ref it does not copy fails here.
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const page = existsSync(join(root, "docs/site/index.html")) ? read("docs/site/index.html") : "";
const pages = read(".github/workflows/pages.yml");

// Where pages.yml takes each served folder from.
const SOURCES: Record<string, string> = { media: "docs/media", fonts: "web/public/fonts" };
const refs = [...page.matchAll(/\b(?:src|href|poster)="([^"]+)"|url\(["']?([^"')]+)["']?\)/g)].map((m) => m[1] ?? m[2]!);
const links = [...page.matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)].map((m) => m[1]!);

describe("landing page", () => {
  test("the demo and the install command are one click away", () => {
    expect(page).toContain('href="demo/"');
    expect(page).toContain("Try the demo");
    expect(page).toContain("curl -fsSL https://raw.githubusercontent.com/Xhelliom/herdwise/main/scripts/install.sh | sh");
    expect(page).toMatch(/<button[^>]*data-copy/);
  });

  test("it carries the film, the seven features, the links and the honest sentence", () => {
    expect(page).toContain("media/demo.mp4");
    for (const n of ["1-orchestrator", "2-project", "3-gpt-live", "4-autonomy", "5-batches", "6-collaboration", "7-multi-machine"])
      expect(page).toContain(`media/demo-${n}.png`);
    for (const href of ["https://github.com/Xhelliom/herdwise", "/SECURITY.md", "/LICENSE"])
      expect(links.some((l) => l.endsWith(href))).toBe(true);
    expect(page).toContain("built by agents driven by this very board");
  });

  test("light and dark, sized for a phone", () => {
    expect(page).toContain("prefers-color-scheme: dark");
    expect(page).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">');
  });

  test("no tracker, no external resource: everything it loads is a file pages.yml publishes", () => {
    expect(page).not.toMatch(/<script[^>]*\bsrc=|<iframe|<link[^>]*stylesheet|@import/);
    const loaded = refs.filter((r) => !links.includes(r) && !r.startsWith("#") && !r.startsWith("data:"));
    expect(loaded.length).toBeGreaterThan(8);
    for (const ref of loaded) {
      if (ref.startsWith("demo/")) continue; // the demo's own build
      const [dir, file] = ref.split("/");
      expect(SOURCES[dir!], ref).toBeDefined();
      expect(existsSync(join(root, SOURCES[dir!]!, file!)), ref).toBe(true);
      expect(file, ref).toMatch(/\.(png|svg|mp4|woff2)$/);
    }
  });

  test("pages.yml publishes the page at the root, beside the demo", () => {
    expect(pages).toContain("cp -r web/dist-demo site/demo");
    expect(pages).toContain("cp docs/site/index.html site/");
    expect(pages).toContain("cp docs/media/*.png docs/media/*.svg docs/media/demo.mp4 site/media/");
    expect(pages).toContain("cp web/public/fonts/*.woff2 site/fonts/");
  });
});
