// Which language an answer is in, from its letters alone, so the browser
// picks a voice and a font that can read it.

const SCRIPTS = [
  ["hi-IN", /[\u0900-\u097F]/g],
  ["bn-IN", /[\u0980-\u09FF]/g],
  ["pa-IN", /[\u0A00-\u0A7F]/g],
  ["gu-IN", /[\u0A80-\u0AFF]/g],
  ["or-IN", /[\u0B00-\u0B7F]/g],
  ["ta-IN", /[\u0B80-\u0BFF]/g],
  ["te-IN", /[\u0C00-\u0C7F]/g],
  ["kn-IN", /[\u0C80-\u0CFF]/g],
  ["ml-IN", /[\u0D00-\u0D7F]/g],
  ["ur-IN", /[\u0600-\u06FF]/g],
] as const;

/** Everyday Marathi words that Hindi doesn't have; both use one script. */
const MARATHI =
  /(^|\s)(आहे|आहेत|नाही|आणि|तुम्ही|तुमच्या|तुमची|मध्ये|करा)(?=[\s.,!?।]|$)/;

/** BCP 47. English, and Hindi in Latin letters, are "en-IN". */
export function languageOf(text: string): string {
  const letters = text.match(/\p{L}|\p{M}/gu)?.length ?? 0;
  const [language, count] = SCRIPTS.map(
    ([name, script]) => [name, text.match(script)?.length ?? 0] as const
  ).reduce((best, next) => (next[1] > best[1] ? next : best));
  if (count === 0 || count < letters * 0.3) return "en-IN";
  return language === "hi-IN" && MARATHI.test(text) ? "mr-IN" : language;
}
