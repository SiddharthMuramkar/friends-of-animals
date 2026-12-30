import { expect, it } from "vitest";

import { languageOf } from "./language";

it.each([
  ["Press “Register your school”.", "en-IN"],
  ["Pehle school register karein.", "en-IN"],
  ["पहले “Register your school” दबाएँ, फिर फ़ॉर्म भरें।", "hi-IN"],
  ["तुमची शाळा अजून तपासली जात आहे.", "mr-IN"],
  ["பள்ளியை முதலில் பதிவு செய்யுங்கள்.", "ta-IN"],
  ["The word नमस्ते means hello.", "en-IN"],
  ["", "en-IN"],
])("reads %j as %s", (text, language) => {
  expect(languageOf(text)).toBe(language);
});
