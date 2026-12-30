import type { HelplineAnimals } from "./helplines";

/**
 * "If you find a hurt or scared animal" and bite first aid, based on NCDC,
 * WHO and AWBI guidance.
 */

export type Step = { title: string; text: string };
export type Source = { label: string; url: string };

/** Six big steps for children (Flesch-Kincaid grade ≤ 6). */
export const HURT_ANIMAL_KID_STEPS: readonly string[] = [
  "Stop. Stay back. Do not touch the animal.",
  "Tell a grown-up you trust, right now.",
  "Keep other people and pets away. Speak softly.",
  "Help the grown-up find a rescue group or a vet.",
  "Never give a hurt bird water or food.",
  "If you were bitten or scratched, wash it and see a doctor today.",
];

export const HURT_ANIMAL_GROWN_UP: readonly Step[] = [
  {
    title: "Stay safe first",
    text: "Don’t put yourself at risk on roads, roofs or near power lines. Scared animals bite. Wear thick gloves and long sleeves, and bring a second person.",
  },
  {
    title: "Keep it calm",
    text: "Keep children and pets away. Avoid noise, staring and handling.",
  },
  {
    title: "Call before you act",
    text: "Ring your saved local rescue, an animal welfare organisation or a vet. You can also try 1962, the animal helpline. Each State runs it differently: most send a vet for farm animals only, and hours vary. Describe the exact location: vague calls slow rescuers down.",
  },
  {
    title: "If you are asked to contain a small bird or animal",
    text: "Cover it gently with a towel and place it in a cardboard box with air holes, never a wire cage. Keep the box warm, dark and quiet. Give no food or water. If it is caught in kite string, don’t pull: let a trained rescuer cut it.",
  },
  {
    title: "Leave these to trained help",
    text: "Birds of prey such as kites, monkeys, snakes, cattle, and any dog or cat that is aggressive or behaving strangely.",
  },
  {
    title: "Babies are usually not lost",
    text: "Fledglings on the ground are normally fine: their parents are nearby. Watch kittens from far away for hours before deciding they are alone. Keep away from puppies with their mother.",
  },
  {
    title: "Several dead or sick birds",
    text: "Don’t touch them. Report them to the local veterinary or animal husbandry office.",
  },
  {
    title: "Cruelty",
    text: "Beating, poisoning or tying crackers to animals are offences under the PCA Act, s.11 and the BNS, s.325. Call the police. You can also tell AWBI or your district SPCA.",
  },
];

/** The four choices on /hurt-animal, and what to do for each, in order. */
export const HURT_ANIMAL_KINDS = [
  {
    id: "dog-cat",
    /** Which helplines come for it (./helplines.ts). */
    helplines: "any",
    steps: [
      "Stay a few steps back. A dog or cat in pain may bite, even a gentle one.",
      "Look from there. Can it stand? Is it bleeding? Is it breathing hard? The vet will ask.",
      "Call a vet, a rescue group or the number below. Say exactly where you are: a shop, a bus stop, a street name.",
      "If it is safe, stay nearby until help comes. Keep people and other dogs away.",
      "Don’t give food, water or medicine. Our painkillers can kill a dog or cat.",
      "Is a dog snapping at nothing, dribbling or staggering? Keep everyone far away and tell your city or town office. It may have rabies.",
    ],
  },
  {
    id: "bird",
    helplines: "any",
    steps: [
      "Is it a big bird with a hooked beak, like a kite, eagle or owl? Don’t touch it. Call the Forest Department.",
      "For a small bird, a grown-up can lay a light cloth over it and lift it gently into a cardboard box with small air holes.",
      "Keep the box warm, dark and quiet. Don’t give food or water.",
      "Caught in kite string? Never pull. Let a trained person cut it free.",
      "A baby bird with feathers, hopping on the ground, is usually fine. Its parents are near. Leave it, and keep cats and dogs away.",
      "Several dead or sick birds together? Don’t touch them. Tell the government animal hospital.",
    ],
  },
  {
    id: "farm",
    helplines: "farm",
    steps: [
      "Stay away from its head and back legs. A cow or buffalo in pain can push or kick hard.",
      "Is it on the road? Don’t stand in the traffic. If cars may hit it, call 112.",
      "Call 1962. Say what kind of animal it is, what is wrong, and exactly where.",
      "Look for the owner. The vet will want to talk to them.",
      "Don’t pull it, lift it or tie it. Don’t give anything unless the vet tells you to.",
    ],
  },
  {
    id: "wild",
    helplines: "wild",
    steps: [
      "Stay well back, and keep other people back. Don’t chase it, crowd it or take photos up close.",
      "A snake? Never try to catch or kill it. Keep children and pets indoors, and watch from far away where it goes.",
      "Call your State’s Forest Department. Trained people come for wild animals.",
      "No number for your State below? Ask the nearest police station for the Forest Department’s number. If a person is in danger, call 112.",
      "Don’t feed it, and never keep it. By law, you must tell the Forest Department or the police if you have a wild animal with you.",
    ],
  },
] as const satisfies readonly {
  id: string;
  helplines: HelplineAnimals;
  steps: readonly string[];
}[];

/** NCDC National Guidelines for Rabies Prophylaxis (2019) and WHO. */
export const BITE_FIRST_AID: readonly Step[] = [
  {
    title: "Wash",
    text: "Wash every bite or scratch at once with soap and plenty of running water for 15 minutes. No soap? Use water alone.",
  },
  {
    title: "Antiseptic",
    text: "Then apply povidone-iodine or another antiseptic. Don’t touch the wound with bare hands.",
  },
  {
    title: "Nothing else on it",
    text: "Never put chilli, oil, turmeric or lime on a bite, or soil, herbs or betel leaves.",
  },
  {
    title: "See a doctor",
    text: "Go the same day: even a small scratch can need the anti-rabies vaccine. Finish the full course. The vaccine is free at public health facilities; call ahead in case of a local shortage.",
  },
];

/**
 * AWBI does not run a rescue helpline. The telecom department gave 1962 to
 * every State and Union Territory for "animals in distress" (2016), but each
 * runs it its own way, and most for livestock only; the numbers we have
 * checked are in ./helplines.ts.
 */
export const SAVE_A_NUMBER_SOURCES: readonly Source[] = [
  {
    label: "AWBI, list of recognised animal welfare organisations",
    url: "https://www.awbi.gov.in/view/index/list-of-awo",
  },
  {
    label: "Animal husbandry ministry and telecom department on 1962, 2022",
    url: "https://megahvt.gov.in/notification/1962_AnimalInDistress.pdf",
  },
  {
    label: "Kerala AHD, 1962 call centre and mobile veterinary unit",
    url: "https://ahd.kerala.gov.in/en/mobile-veterinary-unit",
  },
];

export const RESCUE_SOURCES: readonly Source[] = [
  {
    label:
      "Tufts Wildlife Clinic, what to do if you find a sick or injured bird",
    url: "https://vet.tufts.edu/tufts-wildlife-clinic/found-wildlife/what-do-if-you-found-sick-or-injured-other-birds",
  },
  {
    label: "Cornell Lab, “I found a baby bird. What do I do?”",
    url: "https://www.allaboutbirds.org/news/i-found-a-baby-bird-what-do-i-do/",
  },
  {
    label: "NCDC, National Guidelines for Rabies Prophylaxis, 2019",
    url: "https://ncdc.mohfw.gov.in/uploads/pdf/COH14.pdf",
  },
  {
    label: "WHO, Rabies fact sheet",
    url: "https://www.who.int/news-room/fact-sheets/detail/rabies",
  },
  {
    label: "PIB, steps taken to strengthen rabies treatment, 19 Aug 2025",
    url: "https://www.pib.gov.in/PressReleasePage.aspx?PRID=2157880",
  },
  {
    label: "FDA, Get the facts about pain relievers for pets",
    url: "https://www.fda.gov/animal-veterinary/animal-health-literacy/get-facts-about-pain-relievers-pets",
  },
  {
    label: "Wild Life (Protection) Act, 1972, s.39",
    url: "https://forest.odisha.gov.in/sites/default/files/2020-01/6TWA_1972.pdf",
  },
  ...SAVE_A_NUMBER_SOURCES,
];

export const PCA_ACT_URL =
  "https://awbi.gov.in/uploads/regulations/175085130181Prevention%20of%20Cruelty%20to%20Animals%20Act,%201960.pdf";
