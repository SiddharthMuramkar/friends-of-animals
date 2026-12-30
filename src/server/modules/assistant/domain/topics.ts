// What a question can be about, for counts that name nobody. The model
// picks one; anything else it writes counts as "other".

export const TOPICS = [
  "register_school",
  "students",
  "enter_competition",
  "entries",
  "dates",
  "fees",
  "judging",
  "results",
  "certificates",
  "guardians",
  "hurt_animal",
  "find_ngo",
  "adoption",
  "animal_care",
  "donations",
  "volunteering",
  "events",
  "clubs",
  "auctions",
  "account",
  "privacy",
  "safety",
  "contact",
  "about_us",
  "the_helper",
  "other",
] as const;

export type Topic = (typeof TOPICS)[number];

export function topicOf(value: string | undefined): Topic {
  return TOPICS.find((topic) => topic === value) ?? "other";
}
