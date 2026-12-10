import { describe, expect, it } from "bun:test";
import { protectedRefusal } from "./merge-policy.ts";

describe("protectedRefusal", () => {
  it("lets every base through when nothing is protected", () => {
    expect(protectedRefusal([], "master")).toBeNull();
    expect(protectedRefusal([], null)).toBeNull();
  });

  it("refuses a protected base in one sentence, and says the PR stays open", () => {
    const r = protectedRefusal(["master"], "master");
    expect(r).toContain("master is protected on this project");
    expect(r).toContain("stays open");
  });

  it("reads a remote-qualified or full ref as the branch it names", () => {
    expect(protectedRefusal(["master"], "origin/master")).not.toBeNull();
    expect(protectedRefusal(["master"], "refs/heads/master")).not.toBeNull();
  });

  it("lets an unprotected base through", () => {
    expect(protectedRefusal(["master"], "develop")).toBeNull();
    expect(protectedRefusal(["master"], "master-old")).toBeNull();
  });

  it("refuses when the base is unknown and something is protected: no guessed landing", () => {
    expect(protectedRefusal(["master"], null)).toContain("could not read");
    expect(protectedRefusal(["master"], "")).toContain("could not read");
  });
});
