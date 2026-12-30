import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { ChatMessageList } from "./chat-message-list";

// jsdom has no layout: the class is what can be checked. Without it an absolute child (a `sr-only`
// label) escapes the scrollport and stretches whatever holds the list.
it("is the containing block of what it scrolls", () => {
  render(<ChatMessageList><p>hello</p></ChatMessageList>);
  expect(screen.getByText("hello").parentElement).toHaveClass("relative", "overflow-y-auto");
});
