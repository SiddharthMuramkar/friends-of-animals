export type Voice = Pick<SpeechSynthesisVoice, "lang" | "localService">;

/** Most of our readers know Indian English best; then the nearest to it. */
const ENGLISH = ["en-in", "en-gb", "en-au", "en-us"];

/** Android writes `hi_IN`, everyone else `hi-IN`. */
const tag = (lang: string) => lang.replace("_", "-").toLowerCase();
const language = (lang: string) => tag(lang).split("-")[0];

/**
 * The best voice for text in `locale`, on the device before online. None if
 * no voice speaks the language: an English voice reading Hindi says nothing.
 */
export function pickVoice<V extends Voice>(
  voices: readonly V[],
  locale: string
): V | undefined {
  const speaks = voices.filter((v) => language(v.lang) === language(locale));
  const order = language(locale) === "en" ? ENGLISH : [tag(locale)];
  const best = (list: readonly V[]) =>
    order.map((l) => list.find((v) => tag(v.lang) === l)).find(Boolean) ??
    list[0];
  return best(speaks.filter((v) => v.localService)) ?? best(speaks);
}
