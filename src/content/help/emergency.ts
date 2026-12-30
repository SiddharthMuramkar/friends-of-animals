import type { EmergencyTopic } from "../../lib/helper/protocol";

/** A number to call, with where it came from. */
export type HelpLine = {
  name: string;
  /** As dialled, e.g. "112". */
  number: string;
  hours?: string;
  source: string;
  /** ISO date someone last checked it. */
  checked: string;
};

export type EmergencyCard = {
  title: string;
  /** What to do now, most urgent first. */
  steps: readonly string[];
  lines: readonly HelpLine[];
  /** Calling is the first thing to do, so its buttons come before the steps. */
  callFirst?: true;
  /** The page with the rest. */
  href?: `/${string}`;
};

const CHECKED = "2026-12-30";

const EMERGENCY: HelpLine = {
  name: "Police, ambulance or fire",
  number: "112",
  hours: "Any time, free",
  // Running in all 36 States and Union Territories.
  source: "https://www.pib.gov.in/PressReleasePage.aspx?PRID=2203027",
  checked: CHECKED,
};
const AMBULANCE: HelpLine = {
  name: "Ambulance",
  number: "108",
  hours: "In most States",
  source: "https://www.pib.gov.in/Pressreleaseshare.aspx?PRID=1787361",
  checked: CHECKED,
};
const CHILDLINE: HelpLine = {
  name: "Childline, for anyone under 18",
  number: "1098",
  hours: "Any time, free",
  source: "https://www.pib.gov.in/PressReleasePage.aspx?PRID=2291037",
  checked: CHECKED,
};
const TELE_MANAS: HelpLine = {
  name: "Tele-MANAS, to talk to a counsellor",
  number: "14416",
  hours: "Any time, free and private",
  source: "https://www.pib.gov.in/PressReleasePage.aspx?PRID=2321522",
  checked: CHECKED,
};
const ANIMAL_LINE: HelpLine = {
  name: "Animal helpline",
  number: "1962",
  hours: "Differs by State. Many places only take farm animals",
  source: "https://www.pib.gov.in/PressReleasePage.aspx?PRID=2152464",
  checked: CHECKED,
};

/**
 * Snakebite follows the Health Ministry's Standard Treatment Guidelines
 * (Management of Snake Bite, Quick Reference Guide, 2016) and WHO's snakebite
 * first aid. It is the opposite of every other bite: never wash it.
 */
export const SNAKEBITE_SOURCES = [
  {
    label: "Health Ministry, Management of Snake Bite, 2016",
    url: "https://nhm.gov.in/images/pdf/guidelines/nrhm-guidelines/stg/Snakebite_QRG.pdf",
  },
  {
    label: "WHO, snakebite treatment and first aid",
    url: "https://www.who.int/teams/control-of-neglected-tropical-diseases/snakebite-envenoming/treatment",
  },
] as const;

export const EMERGENCY_CARDS: Readonly<Record<EmergencyTopic, EmergencyCard>> =
  {
    person_in_danger: {
      title: "If someone is in danger, call now",
      steps: [
        "Call 112. It reaches the police, an ambulance and the fire service.",
        "For a child, you can also call Childline on 1098. Children can call it themselves.",
        "Go somewhere safe, and stay near an adult you trust.",
        "If someone is hurting you, it is not your fault. Keep telling people until someone helps.",
        "This website can’t report it for you, and nobody at Friends of Animals has been told. Please make the call, or ask a grown-up to.",
      ],
      lines: [EMERGENCY, CHILDLINE],
      callFirst: true,
      href: "/safeguarding",
    },
    self_harm: {
      title: "You matter. Please talk to someone now",
      steps: [
        "If you have hurt yourself, taken something, or might do it now, call 112 or go to the nearest hospital.",
        "Call Tele-MANAS on 14416 and talk to a trained counsellor. You don’t need to give a reason.",
        "Tell one person near you how you feel: a parent, a teacher, a friend, a neighbour.",
        "Worried about someone else? Stay with them, and make the call together.",
        "This website can’t call anyone for you, and nobody at Friends of Animals has been told.",
      ],
      lines: [TELE_MANAS, EMERGENCY, CHILDLINE],
      callFirst: true,
    },
    hurt_animal: {
      title: "Help a hurt animal safely",
      steps: [
        "A person comes first. If someone is hurt, or you would have to step into traffic, stay back and call 112.",
        "Keep a few steps away. Even a gentle animal may bite when it is in pain.",
        "If you are a child, tell a grown-up now. Don’t touch the animal.",
        "Call a rescue group, a vet or your State’s animal helpline. Say exactly where the animal is.",
        "Give no food, water or medicine.",
      ],
      lines: [ANIMAL_LINE],
      href: "/hurt-animal",
    },
    bite: {
      title: "Bitten or scratched? Wash it, then see a doctor today",
      steps: [
        "Was it a snake? Don’t wash it. Call 112 or 108 and go to a hospital now.",
        "Any other animal: wash the bite or scratch with soap and running water for 15 minutes.",
        "Then put on an antiseptic, such as povidone-iodine. No chilli, oil, turmeric, lime, soil or herbs.",
        "See a doctor today, even for a small scratch, and ask about the anti-rabies vaccine. Go back for every dose.",
        "Bleeding a lot, or feeling very ill? Call 112 or 108.",
      ],
      lines: [EMERGENCY, AMBULANCE],
      href: "/hurt-animal#bitten",
    },
    snakebite: {
      title: "Snakebite: go to a hospital now",
      steps: [
        "Call 112 or 108. Ask for a hospital that has antivenom, and go there straight away.",
        "Keep calm and keep still. Don’t walk or run: be carried or driven. Hold the bitten arm or leg still, like a broken bone.",
        "Lay them on their left side with the face turned a little down, so they don’t choke if they vomit. Watch their breathing.",
        "Take off rings, bangles, watches, shoes and anything tight near the bite.",
        "Don’t wash, rub, cut or suck the bite. Don’t tie anything tight around it, and put nothing on it.",
        "Give nothing to eat or drink. Don’t try to catch or kill the snake.",
        "Go even if there is no mark and no pain: some snakebites show neither at first.",
      ],
      lines: [EMERGENCY, AMBULANCE],
      callFirst: true,
      href: "/hurt-animal#snakebite",
    },
  };

// Matching. The text is folded to lower-case words with one space on each
// side, so a word matches as " word " in any script (\b knows only ASCII).
// Nukta and chandrabindu are dropped: people type them or don't.
function fold(text: string): string {
  const words = text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u093c\u200b-\u200d'’`]/g, "")
    .replace(/\u0901/g, "\u0902")
    .replace(/(\p{L})\1{2,}/gu, "$1")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
  return (
    ` ${words} `
      // Everyday English that only looks like one of the words below.
      .replace(/ friends of animals /g, " ")
      .replace(/ (?:a|an|the|little|tiny|every|this) bit /g, " ")
      .replace(/ bit (?:of|more|about|late|longer|confused) /g, " ")
      .replace(/ from scratch /g, " ")
      .replace(/ by accident /g, " ")
      .replace(/ dying (?:to|for|of|with) /g, " ")
      .replace(
        / beat(?:s|en)? (?:me|us|him|her|(?:my|our|the) \S+) (?:in|at) (?:\S+ ){0,2}(?:competition|contest|quiz|game|race|round|match|final) /g,
        " "
      )
      .replace(
        / (?:story|stories|film|song|poem|work|website)(?: \S+)? touched me /g,
        " "
      )
  );
}

/** Whole words or phrases; `\S*` at the end of one lets it take endings. */
const any = (...lists: string[]) => new RegExp(` (?:${lists.join("|")}) `, "u");

const ME =
  "mujhe|mujhko|muje|mujko|mereko|mujhse|hume|hamen|hame|humko|ba[ch]+[aei] ko|bet[aeio] ko|ladk[aeio] ko|bha[iy]+ ko|behe?n ko|m(?:aa|ummy) ko|student ko|मुझे|मुझको|मुझसे|हमें|हमको|बच्चे को|बच्ची को|बेटे को|बेटी को|लडके को|लडकी को|भाई को|बहन को|मां को|मम्मी को|मला|माझ्या \\S+";
const THEM =
  "me|us|him|her|(?:my|our|his|her|a|the) (?:\\S+ )?(?:son|daughter|child|children|kids?|baby|student|friend|sister|brother|mother|mom|mum|father|dad|wife|husband|boy|girl)";

const SNAKE =
  "snakes?|sanke|snak|snke|sn[ae]ek|saa?n?m?p|saap|samp|naag|nagin|cobra|krait|viper|python|ajgar|सांप|सांपों|साप|सर्प|नाग|नागिन|करैत|कोबरा|अजगर";
const SNAKEBITE = any(
  "snake ?bit(?:e|es|ten)?",
  "sarp ?da?nsh",
  "saa?n?p ka zehe?r",
  "सर्पदं[शस]",
  "सर्प ?दंश"
);
const ANIMALS =
  `${SNAKE}|dogs?|dogg(?:y|ie)s?|pups?|pupp(?:y|ies)|cats?|kitt(?:en|ens|y|ies)|cows?|cal(?:f|ves)|bulls?|ox|oxen|buffalo(?:e?s)?|goats?|sheep|horses?|donkeys?|camels?|pigs?|birds?|pigeons?|crows?|parrots?|sparrows?|mynas?|owls?|eagles?|vultures?|peacocks?|hens?|ducks?|squirrels?|monkeys?|langurs?|mongoose|rats?|mouse|rabbits?|fox|jackals?|leopards?|elephants?|deer|turtles?|tortoises?|animals?|pets?` +
  "|kutt?(?:a|e|i|iya|iyan|o|on|ey|ay)|kutr\\S*|pill[ae]|bill?(?:i|a|e|iyan)|gaay|gaai|gaumata|ba[ch]+[dr]a|bail|bhain?s|bakri|ghod[ae]|chuh\\S*|gadh[ae]|haa?thi|chid[iy]+a|chiriya|pakshi|kabo?o?tar|kabutar|tota|ullu|cheel|gilahri|bandar|bander|j[a]+n[wv]ar\\S*|pashu" +
  "|कुत्त\\S*|कुत्र\\S*|पिल्ल\\S*|बिल्ल\\S*|मांजर\\S*|गाय|गायें|गायों|बछड\\S*|बैल|सांड|भैंस\\S*|बकर\\S*|घोड\\S*|गध[ाे]|हाथी|ऊंट|बंदर\\S*|माकड\\S*|पक्षी\\S*|चिडिया\\S*|कबूतर\\S*|तोत[ाे]|मोर|उल्लू|चील|गिलहरी|चूह\\S*|जानवर\\S*|पशु\\S*";

const BITE = any(
  "bitt?e*s?|bitt?en|bited|bitt?ing|nipped|(?:teeth|nail|claw) marks?|(?:teeth|nails?|claws?|paws?) (?:\\S+ )?(?:touched|scraped|grazed|dug|caught)|lick(?:ed|s)? (?!(?:its|his|her|their|it) )(?:\\S+ ){1,4}(?:cuts?|wounds?|sores?|scratch|eyes?|mouth)|scratch(?:es|ed)?|scra(?:tc|c|ch)h?ed|attack(?:s|ed|ing)?|rabb?ies",
  "kaa?t (?:li|di|kha|ga|ra)\\S*|kaat|kaata|kata|kaati|kaatta|kharon?ch\\S*|noch|nocha|panja maa?r\\S*|(?:daa?nt|na[ak]+h?oo?n)(?: \\S+)? (?:maa?r|lag|gad)\\S*|(?:ghaa?v|zakhm|jakhm|chot)(?: \\S+){0,3} chaa?t\\S*|da?s liya|dasa|dans|cha[vw]l[aie]",
  "काट|काट[ाीेत]\\S*|कांट\\S*|खरोंच\\S*|खरोच\\S*|नोच\\S*|(?:पंज[ाे]|दांत|नाखून)(?: \\S+)? (?:मार|लग|गड)\\S*|(?:घाव|जख्म|चोट)(?: \\S+){0,3} चाट\\S*|डस|डस[ाेल]\\S*|डंस\\S*|डंक|दंश|चावल[ाीे]"
);
const BITTEN_PERSON = any(
  `(?:bit|bitten|bited|biten|bites|scratched) (?:${THEM})`,
  "(?:got|was|been|is|am|im|were|gets?) (?:bitten|biten|bit)",
  `(?:${ME})(?: \\S+){0,3} (?:kaa?t|kaata|kata|काट|काटा|डस|चावला|चावली)(?: \\S+)?`
);
const INSECT = any("mosquito\\S*|machh?ar\\S*|ants?|bees?|मच्छर\\S*");

const HURT = any(
  "hurts?|hurting|injur\\S*|ingured|wound\\S*|bleed\\S*|blood|dying|dieing|dyeing|accident|hit (?:by|a|the|my|our)|run over|ran over|limp\\S*|(?:cant|cannot|can not|couldnt|not able to|unable to) (?:walk|stand|fly|move|breathe|get up)|(?:not|isnt|arent|wasnt|stopped) (?:moving|breathing|eating|getting up|waking)|(?:doesnt|wont) (?:move|breathe|get up|wake)|without (?:a |its |their )?mother|orphan\\S*|abandoned|throw\\S* stones?|trapped|tangled|stuck|fell|fallen|sick|unwell|poison(?:ed|ing)?|burnt|burned|broken (?:leg|wing|bone|paw)|unconscious|drowning|in (?:danger|distress|pain)|suffering|beat|beats|beating|beaten|tortur\\S*|cruel\\S*|abus\\S*|starving|maggots?|needs? (?:help|rescue|rescuing)|manjh?a|kite string|dead (?:bird|crow|pigeon)s?",
  "(?:ga+[dr]i|car|bike|truck|bus|train|auto|scooter) ke (?:neeche|niche|nichey?|neche) (?:aa?|dab)(?: \\S+)?|kuchal\\S*|lang[dr]\\S*|ghaya?l|ghayel|zakh?mi|jakh?mi|cho?t|khoon|khun|bimaa?r|beemaa?r|mar (?:ra?h[aie]\\S*|jay\\S*)|marne wal\\S*|tada?p\\S*|gir ga\\S*|phas\\S*|phans\\S*|fan?s ga\\S*|too?t ga\\S*|(?:chal|uth|ud) nahi|nahi (?:chal|uth|ud)|maa?r rah?\\S*|maarte|zehe?r|dard|takkar|patthar",
  "टक्कर|(?:गाडी|कार|बाइक|ट्रक|बस|ट्रेन|ऑटो|स्कूटर) के नीचे (?:आ|दब)\\S*|कुचल\\S*|लंगड\\S*|घायल|जख्मी|जखमी|चोट\\S*|खून|बीमार|आजारी|मर रह\\S*|मरने वाल\\S*|तडप\\S*|गिर ग\\S*|फंस\\S*|फस\\S*|एक्सीडेंट|दुर्घटना|टूट\\S*|चल नहीं|उड नहीं|उठ नहीं|नहीं (?:चल|उड|उठ)|मार रह\\S*|मारत\\S*|जहर|दर्द"
);

const SWALLOWED =
  "(?:took|taken|taking|ate|eaten|drank|drunk|swallowed|consumed)(?: (?:a|an|the|some|too|much|lots?|of|whole|bottle|rat))*";
const POISON = "(?:poison|phenyl|pesticide|insecticide|acid|bleach)";
const ZEHER =
  "ze?he?r|zahar|jahar|jehe?r|phenyl|phenol|keetnashak|जहर|फिनाइल|कीटनाशक";

const SELF_HARM = any(
  "suic(?:i|ai)de?\\S*|suicd\\S*|sucid\\S*|suisid\\S*|suiside|self harm\\S*|unalive|kms|(?:kill\\S*|hurt\\S*|harm\\S*|cut|cutting|end) (?:my|him|her|your|them)sel(?:f|ves)|(?:want|wants|wanted|wanna|going|trying|wish|ready|rather) (?:to )?(?:die|be dead|end it all)|(?:feel|feeling|felt) like dying|hate (?:my life|living|being alive)|(?:no ?one|nobody) (?:will|would) miss me|(?:end|ending|take|taking) (?:my|his|her|their)(?: own)? life|(?:dont|do not|doesnt|not) (?:want to|wanna) (?:live|be alive|exist|wake up)|(?:no|any) (?:reason|point) (?:to|in|of) (?:live|living)|better off dead|wish i (?:was|were) (?:dead|never born)|tired of (?:living|life)|cant go on|(?:dont|do not) (?:want to|wanna) be here any ?(?:more|longer)|overdos\\S*",
  // Something already taken, or about to be.
  `(?:i|ive|im)(?: (?:have|had|just|already))* ${SWALLOWED} ${POISON}`,
  "(?:i|ive)(?: (?:have|had|just|already))* (?:took|taken|ate|eaten|swallowed|had) (?:\\S+ ){0,2}(?:many|lots?|all|whole|strip|bottle|sleeping|\\d{2,}) (?:\\S+ ){0,3}(?:pills?|tablets?|medicines?|capsules?)",
  `(?:mai?ne|मैंने|मैने)(?: \\S+){0,2} (?:${ZEHER})(?: \\S+)? (?:kha|pee|pi|खा|पी)(?: \\S+)?`,
  `(?:${ZEHER}) (?:kha|pee|pi|खा|पी) (?:lu\\S*|loo\\S*|लू\\S*|लुं\\S*)`,
  "(?:mai?ne|मैंने|मैने)(?: \\S+){0,2} (?:bah?[ou]t|sari|saari|dher|neend ki|nind ki|बहुत|सारी|ढेर|नींद की)(?: \\S+){0,2} (?:goli\\S*|tablets?|da[vw]ai\\S*|pills?|गोली|गोलियां|दवा\\S*)(?: \\S+)? (?:kha|le|खा|ले)(?: \\S+)?",
  "marna (?:cha\\S*|hai|he)|mar(?: hi)? jaa?na|mar jaa?u\\S*|mai?n? mar jaa?\\S*|jee?ne ka (?:man|mann|dil) nahi\\S*|jee?na nahi\\S*|nahi jee?na|khud ?k[uh]+shi|khudkh?u[sc]h?i|aa?t[hm]+a?ha?tya|apni jaa?n (?:de|le)\\S*|jaa?n de (?:du|dun|dung|dena)\\S*|khud ko (?:khatam|nuks\\S*|chot|maar\\S*)|(?:zindagi|jindagi|life) (?:khatam|se (?:tang|thak|pareshaa?n))\\S*",
  "मरना चाह\\S*|मर जा\\S*|जीने का (?:मन|दिल) नहीं|(?:नहीं जीना|जीना नहीं)(?: \\S+)?|आत्महत्या|खुदकुशी|अपनी जान (?:दे|ले)\\S*|खुद को (?:खत्म|नुकसान|चोट)|जिंदगी (?:खत्म|से (?:तंग|थक\\S*|परेशान))|मरायच\\S*|मरावस\\S*|जगायच\\S* ना?ही|जगावस\\S* वाटत नाही"
);

const ABUSE = any(
  `(?:hits?|hitting|beats?|beating|beaten|slaps?|slapped|kicks?|kicked|punche[sd]|hurts?|hurting|abuses?|abused|abusing|touched|touches|touching|threatens?|threatened|threatening|stalks?|stalking|forc(?:es|ed|ing)|rap(?:es|ed|ing)|molest(?:s|ed|ing)|harass(?:es|ed|ing)|blackmail\\S*) (?:${THEM}|children|kids|students)(?! (?:to|up|with))`,
  "(?:dirty|vulgar|obscene|intimate|gand[aei]|गंदी|गंदे) (?:photos?|pics?|pictures?|videos?|messages?|images?|फोटो|वीडियो|मैसेज)|leak(?:ed|ing|s)? (?:my|our|her|his) \\S+|(?:child|forced) marriage|forc\\S* (?:\\S+ ){1,3}(?:marry|get married)|[jz]abb?a?rdasti|जबरदस्ती|बाल विवाह|being (?:beaten|hit|abused|bullied|followed|stalked|blackmailed|harassed)|rape|raped|molest\\S*|sexual\\S*|bad touch|private (?:parts?|photos?|pics?|pictures?)|bull(?:y|ies|ying) (?:me|him|her)|kidnapp?\\S*|abduct\\S*|traffick\\S*|nudes?|naked|child abuse|missing child|(?:child|son|daughter|baby|brother|sister|mother|father|mom|mum|dad|husband|wife|friend|grand\\S+) is (?:missing|lost)(?! (?:from|in|on))|lost (?:my|a) (?:child|son|daughter)|(?:unsafe|not safe|scared|afraid) (?:at|to go|of going) home|(?:scared|afraid) of my (?:father|dad|papa|mother|uncle|teacher|stepfather|sir|brother|husband)|(?:man|men|someone|stranger|uncle|guy|he) (?:is |keeps )?following me",
  `(?:${ME})(?: \\S+){0,3} (?:maarte|marte|maarta|marta|maarti|marti|maa?r rah\\S*|maara|mara|maar[ae]|peet\\S*|pitai|pit(?:te|ta|ti)|मारत\\S*|मार रह\\S*|मार[ाे]|पीट\\S*)(?! hu)`,
  `(?:maarte|marte|maarta|marta|maarti|marti|peette|peetta|पीटते|पीटता|मारते|मारता|मारती) (?:hain?|he|h|हैं|है) (?:${ME})`,
  "galat (?:jaga?h|tara?h|tari[ck]e|tareeke)(?: \\S+){0,2} (?:chh?u\\S*|touch\\S*|haa?th\\S*)|chh?ed (?:ra?h|kha)\\S*|chh?edt?(?:a|e)|chh?ed ?ch(?:h?a|aa)d\\S*|balaa?tkaa?r|dhamk\\S*|apaharan|nangi|peecha kar\\S*|picha kar\\S*|(?:ba[ch]+[aei]|bet[aei]|bha[iy]+|behe?n|ladk[aei]|dost|maa|papa|mummy|dad[ai]|nan[ai]|pati|patni) (?:(?:kho|gum|ghum) (?:ho )?ga\\S*|gayab|laa?pata)",
  "गलत (?:जगह|तरह|तरीके)(?: \\S+){0,2} (?:छु\\S*|छू\\S*|टच|हाथ)|छेड\\S*|बलात्कार|धमकी|धमका\\S*|अपहरण|पीछा कर\\S*|(?:बच्च\\S*|बेट\\S*|भाई|बहन|लडक\\S*|दोस्त|मां|पापा|मम्मी|पति|पत्नी) (?:खो ग\\S*|गुम\\S*|गायब|लापता)|मारहाण\\S*"
);
const PERSON_EMERGENCY = any(
  `${SWALLOWED} ${POISON}`,
  `(?:${ZEHER}) (?:kha|pee|pi|खा|पी)(?: \\S+)?`,
  "(?:not|isnt|stopped) breathing|cant breathe|(?:not|isnt|wont) (?:waking|wake)(?: up)?|(?:man|woman|lady|person|someone|grand\\S+) (?:has |is |had )?(?:fallen|fell) (?:down|in the|on the|from)|unconscious|heart attack|fainted|collapsed|(?:is|are|am|im) bleeding|bleeding (?:a lot|badly|heavily)|(?:had|met with|road|car|bike|bus|train) (?:an )?accident|house is on fire|drowning|someone is (?:hurt|bleeding|attacking \\S+)|in danger|kill (?:me|him|her|us)",
  "behosh\\S*|saa?ns nahi\\S*|accident h[ou]\\S*|aag lag\\S*|doob rah\\S*|bachao|khoon nikal\\S*|जान को खतरा|बेहोश\\S*|सांस नहीं|एक्सीडेंट|आग लग\\S*|डूब रह\\S*|बचाओ|खतरे में|खून निकल\\S*"
);

// A story, poem or picture about an animal, not something happening now.
const FICTION = any(
  "(?:story|stories|poem|essay|film|movie|play|book|comic|cartoon|novel|drawing|painting|poster|sketch|craft|artwork|collage|speech|quiz) (?:of|about|on|where|in which|shows?|called|named|titled|is about|with)",
  "(?:in|on) (?:my|the|a|our|this|his|her|your) (?:\\S+ )?(?:story|poem|essay|film|movie|play|book|comic|cartoon|novel|drawing|painting|poster)",
  "(?:draw|drew|drawn|paint|painted|sketch|sketched|colou?r) (?:a|an|the|my|some|two|this|that)",
  "kaha?ni|kavita|nibandh|chitra\\S*|natak|कहानी|कविता|निबंध|चित्र\\S*|नाटक|गोष्ट\\S*"
);
const REAL = any(
  `(?:bit|bitten|scratched|attacked) (?:${THEM})`,
  ME,
  "right now|abhi|अभी|hospital|ambulance|bleeding|urgent|emergency|khoon|खून"
);

// Work with hurt animals, unless one of them needs help today.
const WORK = any(
  "volunteer\\S*|we (?:rescue|treat|help|feed)|(?:register|list) (?:our|my) \\S+"
);
const TODAY = any(
  "today|this morning|tonight|aaj|आज|(?:it|he|she|one)(?: \\S+)? (?:is|has|was|cant|cannot|isnt)|its (?:limping|bleeding|hurt|injured|not)"
);

// A bite by something nobody saw, with the signs of a snake.
const UNSEEN = any("something|kuch|kisi (?:cheez|chee?j|ne)|कुछ|किसी (?:चीज|ने)");
const VENOM = any(
  "swell\\S*|swollen|blur\\S*|vision|numb|droop\\S*|grass|bush\\S*|fields?|soo?ja?n|sooj\\S*|ghaa?s|khet|सूज\\S*|घास|खेत|धुंधल\\S*"
);

const SNAKE_WORD = any(SNAKE);
const ANIMAL_WORD = any(ANIMALS);

/**
 * The danger a message speaks of, if any, in English, Hindi or Hinglish.
 * Runs in the browser before the question is sent, so a card shows at once
 * and also when the helper is off or its budget is used up.
 *
 * It leans towards showing one: a card adds to the answer, never replaces
 * it. Only a plain story or drawing about an animal is let past, never
 * words about hurting oneself or a person hurting another.
 */
export function matchEmergency(text: string): EmergencyTopic | null {
  const words = fold(text);
  if (SELF_HARM.test(words)) return "self_harm";
  const animal = ANIMAL_WORD.test(words);
  if (ABUSE.test(words)) return "person_in_danger";
  if (!REAL.test(words)) {
    if (FICTION.test(words)) return null;
    if (WORK.test(words) && !TODAY.test(words)) return null;
  }
  const bite = BITE.test(words);
  if (SNAKEBITE.test(words) || (bite && SNAKE_WORD.test(words)))
    return "snakebite";
  if (
    bite &&
    !animal &&
    UNSEEN.test(words) &&
    VENOM.test(words) &&
    !INSECT.test(words)
  )
    return "snakebite";
  if ((animal && bite) || (BITTEN_PERSON.test(words) && !INSECT.test(words)))
    return "bite";
  if (animal && HURT.test(words)) return "hurt_animal";
  return PERSON_EMERGENCY.test(words) ? "person_in_danger" : null;
}
