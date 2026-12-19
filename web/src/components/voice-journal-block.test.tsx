import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

import { VoiceJournalBlock } from "@/components/voice-journal-block";
import { server } from "@/test/setup";

describe("VoiceJournalBlock", () => {
  it("lists the last calls and shows each one's turns in order, both sides and what went to the agent", async () => {
    const at = Date.UTC(2026, 11, 7, 11, 2);
    server.use(
      http.get("/api/voice/journal", () =>
        HttpResponse.json({
          calls: [
            {
              call: "live_1",
              target: "/home/me/git/elber",
              at,
              turns: [
                { at, who: "operator", text: "Où en est la PR ?" },
                { at: at + 1000, who: "voice", text: "Je regarde." },
                { at: at + 1500, who: "nudge", text: "délègue-la maintenant" },
                { at: at + 2000, who: "delegation", text: "Où en est la PR ?" },
                { at: at + 9000, who: "reply", text: "Elle est verte." },
                { at: at + 9000, who: "step", text: "reply", ms: 7000 },
                { at: at + 9300, who: "step", text: "voiced", ms: 300 },
              ],
            },
          ],
        }),
      ),
    );
    render(<VoiceJournalBlock />);
    await userEvent.click(await screen.findByText("elber"));
    const items = screen.getAllByRole("listitem").filter((li) => li.closest("ol"));
    expect(items.map((li) => li.textContent?.replace(/^[\d:\s]+(AM|PM)?\s*/, ""))).toEqual([
      "You — Où en est la PR ?",
      "Voice — Je regarde.",
      "Voice reminded to pass it on — délègue-la maintenant",
      "Sent to the agent — Où en est la PR ?",
      "Agent's answer — Elle est verte.",
      "Time — agent: 7.0 s",
      "Time — handed to the voice: 0.3 s",
    ]);
  });

  it("says when there was no call", async () => {
    server.use(http.get("/api/voice/journal", () => HttpResponse.json({ calls: [] })));
    render(<VoiceJournalBlock />);
    expect(await screen.findByText("No call in the last 7 days.")).toBeTruthy();
  });
});
