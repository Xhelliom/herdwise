// A clear goodbye, read from the end of what the operator said: it closes the call without a question,
// and is never typed to the agent. What only might be one is the small model's to judge.

import type { VoiceLang } from "./voice-context.ts";

const BYE = {
  fr: {
    unit: String.raw`au revoir|[àa] (?:toute(?: [àa] l['’]heure)?|tout [àa] l['’]heure|plus(?: tard)?|bient[ôo]t|demain|la prochaine)|bonne (?:fin de )?(?:journ[ée]e|soir[ée]e|nuit)|ciao|tchao|bye(?: bye)?|(?<!\bne )raccroche[rz]?|tu peux raccrocher|je te laisse|j['’]y vais|on (?:s['’])?arr[êe]te l[àa]`,
    filler: String.raw`et|bah|ben|bon|alors|all[ée]z|euh|heu|oui|ouais|ok|okay|parfait|super|nickel|top|ça marche|merci(?: beaucoup)?|[àa] toi(?: aussi)?|toi aussi|s['’]il (?:te|vous) pla[îi]t|stp`,
    /** A goodbye once the call is under way, a greeting when it opens. */
    hello: "salut",
  },
  en: {
    unit: String.raw`good ?bye|bye(?: bye)?|see (?:you|ya)(?: (?:later|soon|tomorrow))?|talk (?:to you )?(?:later|soon)|catch you later|good ?night|have a (?:good|nice|great) (?:day|one|evening|night)|take care|(?:i )?(?:gotta|got to) go|that['’]s all(?: for now)?|ciao|(?<!\b(?:don['’]t|not|never) )(?:you can )?hang up(?: now)?`,
    filler: String.raw`and|well|so|then|all ?right|uh|um|yes|yeah|ok|okay|great|perfect|cool|thanks(?: a lot)?|thank you|cheers|you too|please`,
    hello: "",
  },
};

/** `rest`: what came before the goodbye, "" when there was nothing else. `opening`: the call has barely started. */
export function goodbyeIn(said: string, lang: VoiceLang, opening: boolean): { rest: string } | null {
  const { unit, filler, hello } = BYE[lang];
  const units = hello && !opening ? `${unit}|${hello}` : unit;
  const fillers = hello && opening ? `${filler}|${hello}` : filler;
  const word = (w: string) => String.raw`(?<![\p{L}\p{N}])(?:${w})(?![\p{L}\p{N}])`;
  // No « ? » among the separators: a question about hanging up is not a goodbye.
  const tail = new RegExp(String.raw`(?:${word(`${units}|${fillers}`)}[\s,.;:!…–—-]*)+$`, "iu").exec(said);
  if (!tail || !new RegExp(word(units), "iu").test(tail[0])) return null;
  return { rest: said.slice(0, tail.index).replace(/[\s,;:–—-]+$/u, "") };
}
