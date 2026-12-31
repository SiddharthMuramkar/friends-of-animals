import { describe, expect, it } from "vitest";

import { pickVoice } from "./pick-voice";

const voice = (lang: string, localService = true) => ({ lang, localService });

describe("pickVoice", () => {
  it("prefers Indian English, then the English closest to it", () => {
    const [us, gb, india] = ["en-US", "en-GB", "en-IN"].map((l) => voice(l));
    expect(pickVoice([us!, gb!, india!], "en-IN")).toBe(india);
    expect(pickVoice([us!, gb!], "en-IN")).toBe(gb);
    const irish = voice("en-IE");
    expect(pickVoice([irish], "en-IN")).toBe(irish);
  });

  it("reads Hindi with a Hindi voice, however the device spells it", () => {
    const hindi = voice("hi_IN");
    expect(pickVoice([voice("en-IN"), hindi], "hi-IN")).toBe(hindi);
  });

  it("keeps the text on the device when it can", () => {
    const online = voice("en-IN", false);
    const device = voice("en-US");
    expect(pickVoice([online, device], "en-IN")).toBe(device);
    expect(pickVoice([online], "en-IN")).toBe(online);
  });

  it("offers no voice rather than the wrong language", () => {
    expect(pickVoice([voice("en-IN"), voice("fr-FR")], "hi-IN")).toBe(
      undefined
    );
    // A tag that only starts with the same letters is another language.
    expect(pickVoice([voice("hil-PH")], "hi-IN")).toBe(undefined);
    expect(pickVoice([], "en-IN")).toBe(undefined);
  });
});
