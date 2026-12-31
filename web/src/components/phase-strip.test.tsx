import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";

import { PhaseStrip } from "@/components/phase-strip";
import type { ProjectPhase } from "@/lib/project";

const ph = (key: string, title: string) => ({ key, title, steps: [], lots: [], done: 0 }) as unknown as ProjectPhase;

it("sums many validated phases and leads to a phase on tap", async () => {
  const onPhase = vi.fn();
  const onClosed = vi.fn();
  render(<PhaseStrip closed={[ph("a", "A"), ph("b", "B"), ph("c", "C")]} currents={[ph("d", "En cours")]} following={[ph("e", "Après")]} onClosed={onClosed} onPhase={onPhase} />);
  await userEvent.click(screen.getByRole("button", { name: /3/ }));
  expect(onClosed).toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Après" }));
  expect(onPhase).toHaveBeenCalledWith(expect.objectContaining({ key: "e" }), false);
});

it("says a phase to come has begun, in words and figures, and keeps the dashes for the others", () => {
  const begun = { ...ph("s", "Begun"), steps: [{ id: "1", status: "done" }, { id: "2", status: "ready" }], done: 1 } as unknown as ProjectPhase;
  render(<PhaseStrip closed={[]} currents={[]} following={[begun, ph("e", "Later")]} onClosed={() => {}} onPhase={() => {}} />);
  const chip = screen.getByRole("button", { name: /Begun.*Started.*1\/2/ });
  expect(chip.className).not.toContain("border-dashed");
  expect(screen.getByRole("button", { name: "Later" }).className).toContain("border-dashed");
});
