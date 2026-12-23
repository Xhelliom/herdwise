import { act, fireEvent, render, screen } from "@testing-library/react";

import { GalleryThumb } from "./gallery-img";

// The conversation's pictures: reduced, near the screen only, one download at a time.

const P = (n: number) => `/tmp/claude-1/p/s/scratchpad/${n}.png`;
const src = (n: number) => screen.getByAltText(`${n}.png`).getAttribute("src");
const thumb = (n: number) => `/api/gallery/file?p=${encodeURIComponent(P(n))}&thumb=1`;

let near: Map<Element, (on: boolean) => void>;
beforeEach(() => {
  near = new Map();
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      cb: (e: { isIntersecting: boolean }[]) => void;
      constructor(cb: (e: { isIntersecting: boolean }[]) => void) {
        this.cb = cb;
      }
      observe(el: Element) {
        near.set(el, (on) => this.cb([{ isIntersecting: on }]));
      }
      disconnect() {}
    },
  );
});
afterEach(() => vi.unstubAllGlobals());
const show = (n: number, on = true) => act(() => near.get(screen.getByAltText(`${n}.png`))!(on));

it("asks for nothing until the picture nears the screen", () => {
  render(<GalleryThumb path={P(1)} />);
  expect(src(1)).toBeNull();
  show(1);
  expect(src(1)).toBe(thumb(1));
});

it("loads one at a time: the next starts when the first is done, failed or gone", () => {
  const { rerender } = render(<>{[1, 2, 3, 4].map((n) => <GalleryThumb key={n} path={P(n)} />)}</>);
  [1, 2, 3, 4].forEach((n) => show(n));
  expect([1, 2, 3, 4].map(src)).toEqual([thumb(1), null, null, null]);
  fireEvent.load(screen.getByAltText("1.png"));
  expect([2, 3].map(src)).toEqual([thumb(2), null]);
  fireEvent.error(screen.getByAltText("2.png"));
  expect([3, 4].map(src)).toEqual([thumb(3), null]);
  rerender(<>{[1, 2, 4].map((n) => <GalleryThumb key={n} path={P(n)} />)}</>);
  expect(src(4)).toBe(thumb(4));
});

it("gives its place up when scrolled away before its turn", () => {
  render(<>{[1, 2, 3].map((n) => <GalleryThumb key={n} path={P(n)} />)}</>);
  [1, 2, 3].forEach((n) => show(n));
  show(2, false);
  fireEvent.load(screen.getByAltText("1.png"));
  expect([2, 3].map(src)).toEqual([null, thumb(3)]);
});

it("keeps the same picture across re-renders (a poll never asks again)", () => {
  const { rerender } = render(<GalleryThumb path={P(1)} />);
  show(1);
  const el = screen.getByAltText("1.png");
  fireEvent.load(el);
  rerender(<GalleryThumb path={P(1)} />);
  show(1, false);
  expect(screen.getByAltText("1.png")).toBe(el);
  expect(src(1)).toBe(thumb(1));
});
