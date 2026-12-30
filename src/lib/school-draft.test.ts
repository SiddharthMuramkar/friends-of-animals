import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  clearSchoolDraft,
  readSchoolDraft,
  saveSchoolDraft,
} from "./school-draft";

const TYPED = { name: "Sunrise School", city: "Pune" };

describe("the school form's draft", () => {
  let kept: Map<string, string>;

  beforeEach(() => {
    kept = new Map();
    vi.stubGlobal("window", {
      sessionStorage: {
        getItem: (key: string) => kept.get(key) ?? null,
        setItem: (key: string, value: string) => kept.set(key, value),
        removeItem: (key: string) => kept.delete(key),
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("gives back what the same person typed, until it is cleared", () => {
    expect(readSchoolDraft("teacher")).toBeNull();
    saveSchoolDraft("teacher", TYPED);
    expect(readSchoolDraft("teacher")).toEqual(TYPED);
    clearSchoolDraft();
    expect(readSchoolDraft("teacher")).toBeNull();
  });

  it("removes another person's draft instead of showing it", () => {
    saveSchoolDraft("teacher", TYPED);
    expect(readSchoolDraft("someone else")).toBeNull();
    expect(kept.size).toBe(0);
  });

  it("starts empty when what is stored can't be read", () => {
    saveSchoolDraft("teacher", TYPED);
    const [key] = kept.keys();
    for (const broken of ["{", "null", "7", '{"owner":"teacher"}']) {
      kept.set(key!, broken);
      expect(readSchoolDraft("teacher")).toBeNull();
    }
  });

  it("lets the form work when the browser refuses storage", () => {
    vi.stubGlobal("window", {
      get sessionStorage(): Storage {
        throw new DOMException("denied", "SecurityError");
      },
    });
    expect(() => saveSchoolDraft("teacher", TYPED)).not.toThrow();
    expect(readSchoolDraft("teacher")).toBeNull();
    expect(clearSchoolDraft).not.toThrow();
  });
});
