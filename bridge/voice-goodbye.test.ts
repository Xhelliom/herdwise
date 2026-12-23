import { describe, expect, it } from "bun:test";

import { goodbyeIn } from "./voice-goodbye.ts";

describe("goodbyeIn", () => {
  for (const said of ["Parfait. Et bah salut. À toute", "Salut, à toute !", "à plus", "Bonne soirée.", "allez, au revoir", "on arrête là", "tu peux raccrocher", "bon, j’y vais, salut"])
    it(`« ${said} » n'est qu'un au revoir`, () => expect(goodbyeIn(said, "fr", false)).toEqual({ rest: "" }));

  for (const said of ["Great, thanks. Bye!", "see you later", "okay, have a good one", "I gotta go.", "you can hang up now"])
    it(`« ${said} » is only a goodbye`, () => expect(goodbyeIn(said, "en", false)).toEqual({ rest: "" }));

  it("garde ce qui précède l'au revoir", () => {
    expect(goodbyeIn("Lance le lot, et merci, salut !", "fr", false)).toEqual({ rest: "Lance le lot" });
    expect(goodbyeIn("start the run and hang up", "en", false)).toEqual({ rest: "start the run" });
  });

  it("« Salut » en ouverture n'est pas un au revoir", () => {
    expect(goodbyeIn("Salut", "fr", true)).toBeNull();
    expect(goodbyeIn("Salut, où en est le lot ?", "fr", false)).toBeNull();
    expect(goodbyeIn("Salut, à toute", "fr", true)).toEqual({ rest: "" });
  });

  for (const said of ["ne raccroche pas", "il a raccroché hier", "je raccroche ?", "ok merci", "à toute vitesse"])
    it(`« ${said} » : rien`, () => expect(goodbyeIn(said, "fr", false)).toBeNull());

  it("don't hang up: nothing", () => expect(goodbyeIn("don't hang up.", "en", false)).toBeNull());
});
