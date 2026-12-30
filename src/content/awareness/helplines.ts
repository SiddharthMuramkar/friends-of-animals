import type { IndianState } from "../../server/modules/adoption/domain/details";

/** Which animals the people on the line come for. */
export type HelplineAnimals = "any" | "farm" | "wild";

/** An animal helpline, as an official page gives it. */
export type AnimalHelpline = {
  state: IndianState;
  /** Only this part of the State. */
  place?: string;
  animals: HelplineAnimals;
  /** Who answers. */
  name: string;
  /** As printed; `contactHref` makes it dial. */
  number: string;
  hours?: string;
  source: string;
  /** ISO date someone last read the number on that page. */
  checked: string;
};

const CHECKED = "2026-12-30";

/**
 * 1962 is the short code the telecom department gave to every State and
 * Union Territory in 2016 for "animals in distress". Each runs it its own
 * way, or not at all: most send a vet to farm animals only. The letter:
 * megahvt.gov.in/notification/1962_AnimalInDistress.pdf
 */
export const ANIMAL_SHORT_CODE = {
  number: "1962",
  source: "https://www.pib.gov.in/PressReleasePage.aspx?PRID=2152464",
  checked: CHECKED,
} as const;

/**
 * States and Union Territories whose mobile vets answer 1962, by the animal
 * husbandry ministry's list (PIB, 5 August 2025). Its review of 16 December
 * 2026 still counts 29 (PRID 2350248). The ones with a page of their own
 * below aren't repeated here.
 */
const FARM_VETS_ON_1962: readonly IndianState[] = [
  "andhra_pradesh",
  "arunachal_pradesh",
  "assam",
  "bihar",
  "chhattisgarh",
  "delhi",
  "goa",
  "haryana",
  "jammu_and_kashmir",
  "jharkhand",
  "karnataka",
  "ladakh",
  "madhya_pradesh",
  "manipur",
  "meghalaya",
  "mizoram",
  "nagaland",
  "puducherry",
  "rajasthan",
  "sikkim",
  "tripura",
  "uttar_pradesh",
  "uttarakhand",
  "west_bengal",
];

/**
 * Only numbers read on an official page on `checked`: a wrong number costs
 * the animal the time it has. A State left out had none we could read, and
 * the pages say so. Read every source again each quarter.
 */
export const ANIMAL_HELPLINES: readonly AnimalHelpline[] = [
  {
    state: "delhi",
    animals: "any",
    name: "Delhi Government animal care helpline",
    number: "011-23967555",
    hours: "24 hours",
    source: "https://development.delhi.gov.in/development/south-west-district",
    checked: CHECKED,
  },
  {
    state: "gujarat",
    animals: "any",
    name: "Karuna Animal Ambulance, for injured animals and birds with no owner",
    number: "1962",
    hours: "Ambulances run 8 am to 8 pm",
    source: "https://anand.nic.in/welcome-to-karuna-animal-ambulance-1962/",
    checked: CHECKED,
  },
  {
    state: "odisha",
    animals: "any",
    name: "Statewide animal helpline",
    number: "1962",
    source:
      "https://dahvs.odisha.gov.in/en/announcement/statewide-animal-helpline-toll-free-number-1962/",
    checked: CHECKED,
  },
  {
    state: "tamil_nadu",
    animals: "any",
    name: "Animal ambulance, in towns and villages",
    number: "1962",
    hours: "Calls 24 hours; ambulances run 8 am to 8 pm",
    source: "https://www.ahd.tn.gov.in/AnimalAmbulance.html",
    checked: CHECKED,
  },
  {
    state: "himachal_pradesh",
    animals: "farm",
    name: "Mobile vet",
    number: "1962",
    hours: "9 am to 5 pm on working days",
    source:
      "https://himachalpr.gov.in/OnePressRelease.aspx?Language=1&ID=34534",
    checked: CHECKED,
  },
  {
    state: "kerala",
    animals: "farm",
    name: "Mobile vet",
    number: "1962",
    hours: "Calls 24 hours",
    source: "https://ahd.kerala.gov.in/en/mobile-veterinary-unit/",
    checked: CHECKED,
  },
  {
    state: "maharashtra",
    animals: "farm",
    name: "Mobile vet",
    number: "1962",
    hours: "7 am to 6 pm, Monday to Saturday",
    source: "https://dahd.maharashtra.gov.in/en/",
    checked: CHECKED,
  },
  {
    state: "telangana",
    animals: "farm",
    name: "Mobile vet",
    number: "1962",
    hours: "Calls 24 hours",
    source: "https://mahabubabad.telangana.gov.in/animal-husbandry/",
    checked: CHECKED,
  },
  ...FARM_VETS_ON_1962.map((state): AnimalHelpline => ({
    state,
    animals: "farm",
    name: "Mobile vet",
    number: "1962",
    source: "https://www.pib.gov.in/PressReleasePage.aspx?PRID=2152464",
    checked: CHECKED,
  })),
  {
    state: "delhi",
    animals: "wild",
    name: "Delhi Forest and Wildlife Department",
    number: "1800-11-8600",
    hours: "24 hours",
    source: "https://eforest.delhi.gov.in/wildlife/rescue-ngos.html",
    checked: CHECKED,
  },
  {
    state: "goa",
    place: "North Goa",
    animals: "wild",
    name: "Forest Department wild animal rescue",
    number: "0832-2228772",
    hours: "24 hours",
    source: "https://forest.goa.gov.in/contact-us",
    checked: CHECKED,
  },
  {
    state: "goa",
    place: "South Goa",
    animals: "wild",
    name: "Forest Department wild animal rescue",
    number: "0832-2750246",
    hours: "24 hours",
    source: "https://forest.goa.gov.in/contact-us",
    checked: CHECKED,
  },
  {
    state: "gujarat",
    animals: "wild",
    name: "Gujarat Forest Department",
    number: "1926",
    hours: "24 hours",
    source: "https://forests.gujarat.gov.in/gujarat-forest-helpline-number.htm",
    checked: CHECKED,
  },
  {
    state: "jharkhand",
    animals: "wild",
    name: "Jharkhand Forest Department",
    number: "1800-88-92633",
    source: "https://forest.jharkhand.gov.in/",
    checked: CHECKED,
  },
  {
    state: "karnataka",
    animals: "wild",
    name: "Karnataka Forest Department",
    number: "1926",
    source: "https://aranya.gov.in/",
    checked: CHECKED,
  },
  {
    state: "maharashtra",
    animals: "wild",
    name: "Maharashtra Forest Department",
    number: "1926",
    source:
      "https://mahaforest.gov.in/index.php/contactdetails/index/RmVZb3EvWkZWUHhU/en",
    checked: CHECKED,
  },
  {
    state: "tamil_nadu",
    animals: "wild",
    name: "Tamil Nadu Forest Department",
    number: "1800-425-4409",
    hours: "24 hours",
    source: "https://www.forests.tn.gov.in/pages/contactus",
    checked: CHECKED,
  },
  {
    state: "telangana",
    animals: "wild",
    name: "Telangana Forest Department",
    number: "1800-425-5364",
    source: "https://forests.telangana.gov.in/",
    checked: CHECKED,
  },
  {
    state: "uttarakhand",
    animals: "wild",
    name: "Uttarakhand Forest Department",
    number: "1926",
    hours: "24 hours",
    source: "https://forest.uk.gov.in/",
    checked: CHECKED,
  },
  {
    state: "west_bengal",
    animals: "wild",
    name: "West Bengal wildlife control room",
    number: "1926",
    source: "https://wbil-wbforest.wb.gov.in/wbi/Home/Contact",
    checked: CHECKED,
  },
];
