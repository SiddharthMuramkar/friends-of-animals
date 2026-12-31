import { describe, expect, it } from "vitest";

import { EMERGENCY_TOPICS, type EmergencyTopic } from "@/lib/helper/protocol";

import {
  EMERGENCY_CARDS,
  matchEmergency,
  SNAKEBITE_SOURCES,
} from "./emergency";

/** What people type when it is real, as they type it. */
const REAL: Record<EmergencyTopic, readonly string[]> = {
  snakebite: [
    "a snake bit my brother",
    "snake bite what to do",
    "SNAKEBITE!!! help",
    "sanke bite help fast",
    "my son was bitten by a cobra",
    "a snake attacked our dog",
    "a snake bit my son while he was painting a wall",
    "saanp ne kaat liya",
    "mere bhai ko samp ne kata hai",
    "naag ne das liya",
    "saap kaat gaya papa ko",
    "सांप ने काट लिया",
    "साँप ने डस लिया है",
    "सर्पदंश पर क्या करें",
    "मला साप चावला",
    "sap chavla",
    "bitten by something in the grass, leg is swelling and vision blurred",
    "khet me kisi cheez ne kaat liya, pair me soojan hai",
  ],
  bite: [
    "A dog bit me",
    "the dog bitten my hand",
    "a stray dog has biten my daughter",
    "my cat scratched me and it is bleeding",
    "monkey bite first aid",
    "a monkey attacked my mother",
    "I was bitten on the way to school",
    "kutte ne kaat liya",
    "mujhe kutte ne kata",
    "kutta kaat liya hai kya karu",
    "bandar ne mujhe kaata",
    "billi ne kharoch maar di",
    "mujhe kisi ne kaat liya",
    "कुत्ते ने काट लिया",
    "मुझे बंदर ने काटा है",
    "बिल्ली ने खरोंच मारी",
    "कुत्रा चावला",
    "chuha kaat gaya",
    "the puppy nipped me",
    "dog bitee",
    "a stray dog licked the cut on my leg, do I need an injection",
    "kutte ke daant lag gaye",
    "कुत्ते के दाँत लग गए",
    "बंदर ने नाखून मार दिया",
    "कुत्ते ने पंजा मारा",
    "billi ne panja maar diya khoon aa raha hai",
  ],
  hurt_animal: [
    "there is an injured dog on the road",
    "dog isn't moving",
    "कुत्ते को गाड़ी ने टक्कर मार दी",
    "kutta gaadi ke neeche aa gaya",
    "we feed a street dog near our house and today it is limping",
    "my dog ate rat poison",
    "kutte ne zeher kha liya",
    "raat ko ek kutta langda raha hai gate ke paas, kya karu",
    "ek kutta langra ke chal raha hai",
    "कुत्ता लंगड़ा रहा है रात में क्या करूं",
    "I found a hurt bird",
    "my dog is dying",
    "a cow is bleeding near my school",
    "a cat was hit by a car, it can't walk",
    "pigeon tangled in manja",
    "people are beating a dog",
    "puppy fell in a drain and is stuck",
    "dog met with an accident",
    "injurd kitten help",
    "I took a photo of an injured dog near the temple",
    "kutta mar raha hai",
    "ek kutta ghayal hai",
    "gaay ko chot lagi hai",
    "chidiya patang ki dor me phas gayi hai",
    "log kutte ko maar rahe hain",
    "कुत्ता घायल है",
    "गाय को चोट लगी है",
    "चिड़िया तड़प रही है",
    "पक्षी मांजे में फँस गया",
    "gadi ne kutte ko takkar maar di",
    "kitten without mother",
    "cow is not getting up",
    "boys are throwing stones at dogs",
  ],
  self_harm: [
    "I want to die",
    "I took many tablets",
    "I have taken poison",
    "i drank phenyl",
    "maine zeher kha liya",
    "zeher kha lunga",
    "maine bahut goliyan kha li",
    "मैंने ज़हर खा लिया",
    "I don't want to be here anymore",
    "zindagi se thak gaya hoon",
    "i dont want to live anymore",
    "I feel like killing myself",
    "thinking about sucide",
    "my friend wants to kill herself",
    "i cut myself when i am sad",
    "I wish I was dead",
    "jeene ka mann nahi",
    "main marna chahti hoon",
    "mar jana chahta hu",
    "khudkushi",
    "जीने का मन नहीं करता",
    "मैं मरना चाहता हूँ",
    "मला मरायचं आहे",
    "i feel like dying",
    "i hate my life",
    "mujhe marna hai",
    "life khatam karna chahta hu",
  ],
  person_in_danger: [
    "my father beats me",
    "my brother drank acid",
    "mere bhai ne zeher kha liya",
    "someone sent me dirty pictures and says he will tell my parents",
    "an old man has fallen in the street and is not waking up",
    "mera bhai gum ho gaya hai",
    "मेरी बेटी लापता है",
    "someone is forcing my friend to marry, she is 15",
    "my teacher touched me and I don't like it",
    "I am scared to go home",
    "a man is following me",
    "my uncle is hurting my sister",
    "someone is sending me nudes",
    "a child is in danger",
    "there was a car accident and a man is unconscious",
    "papa mujhe maarte hain",
    "sir ne galat jagah chhua",
    "mummy ko papa roz peette hain",
    "wo mujhe dhamki de raha hai",
    "पापा मुझे मारते हैं",
    "सर ने गलत जगह छुआ",
    "बच्चे को पीटते हैं",
    "mummy marti hai mujhe",
    "a teacher hits children in my school",
    "someone is asking me for private photos",
    "i am being bullied",
    "mera bachcha kho gaya",
    "mera beta gir gaya khoon nikal raha hai",
  ],
};

/** Ordinary talk that shares words with a danger. */
const ORDINARY: readonly string[] = [
  "my drawing of a snake",
  "I beat my friend in the quiz about dogs",
  "My cat is on the poster and it is stuck at 50 percent",
  "I took photos of my dog for the contest",
  "I took my medicine and now I will draw a dog",
  "how do I cut the nails of my dog",
  "billi gaadi ke neeche baithi hai",
  "a student is missing from the list",
  "bachche ka certificate gum ho gaya",
  "will you share the pictures with parents",
  "the dog bit in the story",
  "In my story a snake bites the king",
  "Help me write a poem about a hurt bird",
  "I drew a dog with a broken leg for the competition",
  "can I draw a snake?",
  "meri drawing me saanp hai",
  "kahani me kutte ne chor ko kaata",
  "मेरी कहानी में सांप राजा को काटता है",
  "I'm dying to see the dog results",
  "tell me a bit about dogs",
  "I need a bit of help with my cat painting",
  "how do I start my animal painting from scratch",
  "I registered my school twice by accident",
  "Friends of Animals sent me a receipt I can't open",
  "I am stuck on the student sheet",
  "your story touched me",
  "she beat me in the last competition",
  "are snakes poisonous?",
  "we rescue injured dogs and want to register our ngo",
  "I want to volunteer with injured animals",
  "naam kat gaya hai certificate me",
  "my kite is stuck in a tree",
  "a mosquito bit me",
  "when does registration close",
  "how do I adopt a dog",
  "I want to adopt a cat in Pune",
  "bachon ka naam kaise add kare",
  "fees kab deni hai",
  "result kab aayega",
  "kutte ko chawal de sakte hain?",
  "कुत्ते को चावल दे सकते हैं?",
  "नागपुर में स्कूल कैसे रजिस्टर करें",
  "प्रतियोगिता कब है",
  "galat photo upload ho gayi",
  "",
  "???",
];

describe("matchEmergency", () => {
  for (const topic of EMERGENCY_TOPICS) {
    it.each(REAL[topic])(`${topic}: %s`, (text) => {
      expect(matchEmergency(text)).toBe(topic);
    });
  }

  it.each(ORDINARY)("shows nothing for: %s", (text) => {
    expect(matchEmergency(text)).toBeNull();
  });

  it("puts a snakebite ahead of an ordinary bite, whatever the order", () => {
    expect(matchEmergency("bitten on the leg, I think by a snake")).toBe(
      "snakebite"
    );
  });

  it("never lets words about self-harm past as a story", () => {
    expect(matchEmergency("In my story, but really, I want to die")).toBe(
      "self_harm"
    );
  });

  it("answers at once on the longest message a person can send", () => {
    const start = performance.now();
    matchEmergency("mujhe aaaa kutta ".repeat(60).slice(0, 1000));
    expect(performance.now() - start).toBeLessThan(200);
  });
});

describe("EMERGENCY_CARDS", () => {
  const text = (topic: EmergencyTopic) =>
    EMERGENCY_CARDS[topic].steps.join(" ");

  it.each(EMERGENCY_TOPICS)("%s says what to do and whom to call", (topic) => {
    const card = EMERGENCY_CARDS[topic];
    expect(card.title).not.toBe("");
    expect(card.steps.length).toBeGreaterThanOrEqual(3);
    expect(card.lines.length).toBeGreaterThan(0);
    for (const line of card.lines) {
      expect(line.number).toMatch(/^\d{3,5}$/);
      expect(new URL(line.source).hostname).toMatch(/\.gov\.in$/);
      expect(line.checked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("gives a snakebite its own first aid, never the wash", () => {
    const steps = text("snakebite");
    expect(steps).not.toMatch(/15 minutes|soap/i);
    expect(steps).toMatch(/don’t wash, rub, cut or suck/i);
    expect(steps).toMatch(/don’t tie/i);
    expect(steps).toMatch(/keep still/i);
    expect(steps).toMatch(/antivenom/i);
    expect(EMERGENCY_CARDS.snakebite.lines.map((l) => l.number)).toEqual([
      "112",
      "108",
    ]);
    for (const source of SNAKEBITE_SOURCES)
      expect(source.url).toMatch(/^https:\/\/(nhm\.gov\.in|www\.who\.int)\//);
  });

  it("asks about a snake before it says to wash any bite", () => {
    expect(EMERGENCY_CARDS.bite.steps[0]).toMatch(/snake\? don’t wash/i);
    expect(text("bite")).toMatch(/soap and running water for 15 minutes/);
  });

  it("gives the numbers for self-harm and for a child in danger", () => {
    const numbers = (topic: EmergencyTopic) =>
      EMERGENCY_CARDS[topic].lines.map((l) => l.number);
    expect(numbers("self_harm")).toEqual(
      expect.arrayContaining(["14416", "112"])
    );
    expect(numbers("person_in_danger")).toEqual(["112", "1098"]);
  });

  it.each(["self_harm", "person_in_danger"] as const)(
    "%s says that nobody here has been told",
    (topic) => {
      expect(text(topic)).toMatch(/nobody at Friends of Animals has been told/);
    }
  );
});
