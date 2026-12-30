import type { LegalDoc } from "./model";

// Covers personal data, consent and rights. Periods are the published
// defaults: FOA aims to reply to a grievance in 48 hours and to resolve it
// in 30 days (an aim, not a guarantee: counsel question A11). took out what the pilot can't keep (analytics, SMS,
// a promised reply time, a fixed breach-report deadline); names Razorpay
// and Resend for one-time online donations, and Resend for WorkOS's
// sign-in email; the rest waits for FOA's lawyer. Agents
// may draft wording here; the owner approves it before it merges, and
// counsel before it is published.
export const privacy: LegalDoc = {
  // Its own date: what WorkOS gets, and the helper's section, are newer than
  // the other policies.
  updated: "2026-12-30",
  short: [
    [
      "If you only visit this website, we collect nothing about you: no tracking cookies, no ads, no pixels.",
    ],
    [
      "When someone takes part, we collect only what a competition needs: a name, date of birth, place and school, and a guardian’s contact for anyone under 18.",
    ],
    [
      "A parent or guardian must agree before we use a child’s details. Nothing is shown publicly unless you choose it, and then only a first name and initial, an age group and a state.",
    ],
    [
      "We never sell personal data, and we never track or advertise to children.",
    ],
    [
      "You can see, correct or delete your data, and change your choices at any time. Ask our grievance officer; we aim to reply within 48 hours, and aim to resolve within 30 days.",
    ],
  ],
  sections: [
    {
      id: "who-we-are",
      title: "Who we are",
      blocks: [
        {
          p: [
            "Friends of Animals",
            { clause: [" (registered name: ", { fact: "legalName" }, ")"] },
            " runs this website and its programmes. We decide why and how your personal data is used, which makes us the “data fiduciary” under India’s Digital Personal Data Protection Act, 2023.",
            { clause: [" Our postal address is ", { fact: "address" }, "."] },
          ],
        },
        {
          p: [
            "We built our systems to the standard of that Act and its Rules from the first day, including the parts that come into force later.",
          ],
        },
      ],
    },
    {
      id: "visitors",
      title: "If you are just visiting",
      blocks: [
        {
          p: [
            "Reading this website needs no account and no personal data. We use no advertising or tracking cookies, no third-party pixels, no session recording and no fingerprinting.",
          ],
        },
        {
          p: [
            "Our servers keep short technical logs (such as the time of a request and an IP address) to keep the site secure, as the law requires. These logs are kept for 365 days and then deleted.",
          ],
        },
        {
          p: [
            "Some features, like the drawing pad and the pledge card, run only in your browser. What you draw or type there never reaches us.",
          ],
        },
      ],
    },
    {
      id: "what-we-collect",
      title: "What we collect when you take part",
      blocks: [
        { p: ["We collect only what each activity needs."] },
        {
          list: [
            [
              { strong: "Participants (any route):" },
              " full name, a display name, date of birth, PIN code, city, state and country, and school or institution.",
            ],
            [
              { strong: "Adult participants:" },
              " a phone number, and an email address if you choose to give one.",
            ],
            [
              { strong: "Parents and guardians of participants under 18:" },
              " name, relationship to the child, phone number, email if given, year of birth, and a declaration that you are an adult and the child’s parent or lawful guardian.",
            ],
            [
              { strong: "Schools and institutions:" },
              " the institution’s details and address, and the names and work contact details of the principal and the coordinator.",
            ],
            [
              { strong: "Donors:" },
              " your name and email address, or for a company its name and a contact person’s name and email; whether a company may be named in public; whether to show the gift on the donor wall, and under what name; and your declarations that you are 18 or over and are giving your own money from India.",
            ],
            [
              { strong: "Judges and volunteers:" },
              " name, contact details, declarations of any conflict of interest, and the safeguarding checks described in our ",
              {
                link: "child protection policy",
                href: "/child-protection-policy",
              },
              ".",
            ],
          ],
        },
        {
          p: [
            "We never collect a child’s photograph, Aadhaar or any identity document, or a full home address, and we don’t ask for gender unless a competition truly needs it.",
          ],
        },
      ],
    },
    {
      // The helper opens to everyone only while the published notice has a
      // section with this id (src/server/modules/assistant/readiness.ts).
      id: "helper",
      title: "Myna, our AI helper",
      // All about her is in here, so nothing says she is in use before then.
      whenPublished: true,
      blocks: [
        {
          p: [
            "Myna is a computer program that answers questions about this website. She is not a person, and she can be wrong. You never have to use her: the same help is on our help page, and you can always write to us.",
          ],
        },
        {
          p: [
            "Anyone who is signed in can use Myna, including people under 18 who have an account. We do not ask your age before you use her.",
          ],
        },
        { p: ["When you ask something, we send the AI model:"] },
        {
          list: [
            [
              "your question, and the last few things you and Myna said in this chat;",
            ],
            [
              "which page of the site you are on, your role (such as school coordinator), and what is waiting for you, such as a fee to pay;",
            ],
            [
              "if your question needs it, how far things have got for you: your school’s name, its competitions, student numbers and fees; your own and your children’s registrations, entries and results, with each child shown only as a number; and your events, volunteering and monthly donation;",
            ],
            [
              "a code that stands for your account, which is not your name or email, so that one person can’t use up everyone’s share.",
            ],
          ],
        },
        {
          p: [
            "We do not send your name, email address or phone number, or any child’s name, date of birth, contact details or work. If you type these yourself, they are sent with your question, so please leave them out.",
          ],
        },
        {
          p: [
            "Vercel passes your question to Wafer, in the United States, which runs the AI model. Neither keeps it, and it is not used to train AI.",
          ],
        },
        {
          p: [
            "Sometimes Myna searches the web. We take email addresses and phone numbers out of the search words first, and we do not say who is asking. Parallel receives the search words, on its servers in the European Union.",
          ],
        },
        {
          p: [
            "Your chat closes 30 minutes after your last question, and is deleted within a day. It is deleted at once if you sign out or start again. We keep what each answer cost, and when, until your account is deleted, and then without your name. It holds none of your words.",
          ],
        },
        {
          p: [
            "Your chat is encrypted. Our staff do not read chats. We count which topics people ask about and whether an answer helped, with no names. Myna makes no decisions about you, your entries or your school, and she cannot change anything in your account.",
          ],
        },
      ],
    },
    {
      id: "why",
      title: "Why we use it",
      blocks: [
        {
          list: [
            [
              "To check that an entry is eligible and place it in the right age group.",
            ],
            ["To run judging, publish results and issue certificates."],
            [
              "To contact a participant, or the guardian of a participant under 18, about their entry.",
            ],
            ["To verify schools and coordinators."],
            ["To take donations and send their receipts."],
            ["To keep the financial records the law requires."],
            ["To keep children safe and respond to safeguarding concerns."],
            [
              "To send news about future competitions, only if you agree to it.",
            ],
          ],
        },
      ],
    },
    {
      id: "children",
      title: "Children’s data",
      blocks: [
        {
          p: [
            "Under the Act, anyone under 18 is a child. We need the verifiable consent of a parent or lawful guardian before we use a child’s data. On the individual route, the guardian confirms using their own verified email when the route is open. How consent works on the school route is pending legal review.",
          ],
        },
        {
          p: [
            "We never track children, monitor their behaviour or show them targeted advertising, even if a guardian agrees.",
          ],
        },
        {
          p: [
            "If a child’s work is shown in public, we show only a first name and last initial (for example “Aarav S.”), the age group and the state. We never show a child’s date of birth, exact age, address, PIN code, phone, email or photograph. School and city appear only if the guardian chooses. Judges see an entry code, never a name, school or city.",
          ],
        },
        {
          p: [
            "When a participant turns 18, we invite them to take over their own account and confirm their choices themselves.",
          ],
        },
      ],
    },
    {
      id: "choices",
      title: "Your choices and consent",
      blocks: [
        {
          p: [
            "Each optional use has its own tick box. None is ticked for you, saying no is as easy as saying yes, and saying no never stops anyone taking part or being judged. Optional uses are: showing work in the public gallery or results, sharing it on social media, photos or video at an event, and news by message or email.",
          ],
        },
        {
          p: [
            "You can withdraw a choice at any time, as easily as you gave it. If you withdraw permission to show work in public, we take it down within 24 hours. Withdrawing doesn’t undo what was done lawfully before, and we can’t recall copies other people have already shared.",
          ],
        },
      ],
    },
    {
      id: "sharing",
      title: "Who we share it with",
      blocks: [
        {
          p: [
            "We do not sell or rent personal data. We share it only with service providers who help us run the platform, under contracts that let them use it only on our instructions, and with authorities when the law requires it, for example to report harm to a child.",
          ],
        },
        { p: ["Our service providers, and where they keep data:"] },
        {
          list: [
            [
              "Vercel runs the website. Our code runs in Singapore; Vercel’s main processing facilities are in the United States.",
            ],
            [
              "Neon is the planned pilot database in Singapore. The production move is pending.",
            ],
            [
              "WorkOS handles sign-in codes and invitations, and sends them through Resend. When you sign in, it also gets your IP address and your browser’s name and version, to stop abuse. Its processing is in the United States.",
            ],
            ["Sentry receives error reports, stored in the European Union."],
            [
              "Razorpay processes donation payments, and keeps payment data in India. The card, UPI or bank details you enter go to Razorpay; we don’t keep them.",
            ],
            [
              "Resend sends our donation emails, such as a donor’s thank-you and receipt link, and WorkOS’s sign-in codes and invitations. It stores email data in the United States.",
            ],
            [
              "The private log archive provider and location are pending legal review.",
            ],
            [
              "Other app email is unavailable during setup. How we handle required notices is pending legal review.",
            ],
            [
              "Where uploaded files are stored and processed: pending legal review.",
            ],
          ],
        },
      ],
    },
    {
      id: "security",
      title: "How we keep it safe",
      blocks: [
        {
          p: [
            "Sensitive details such as dates of birth and guardians’ phone numbers are encrypted. Access is limited to the people who need it, and is logged. Photos and documents are stripped of hidden location and device data before anything is shown publicly.",
          ],
        },
        {
          p: [
            "If a data breach ever affects you, we will tell you and the Data Protection Board of India without delay, explain what happened and what you can do, and send the Board a full report as the law requires.",
          ],
        },
      ],
    },
    {
      id: "retention",
      title: "How long we keep it",
      blocks: [
        {
          list: [
            ["Unfinished sign-ups: 7 days."],
            [
              "Entries that were not shown in public: 12 months after results, keeping only what a certificate needs.",
            ],
            [
              "Entries shown in public: 5 years after results, and in public only while consent lasts.",
            ],
            [
              "Accounts with no activity: 3 years, with a warning before we delete them.",
            ],
            [
              "Payments, donations and receipts: 8 years from the end of the financial year, as tax law requires.",
            ],
            [
              "Records of consent: 7 years after the data they cover is deleted, as proof.",
            ],
            [
              "Safeguarding records: 7 years after a case closes, or until the child turns 25, whichever is later.",
            ],
            [
              "Certificate records: kept in minimal form, so certificates can always be verified.",
            ],
          ],
        },
      ],
    },
    {
      id: "rights",
      title: "Your rights",
      blocks: [
        {
          p: [
            "You can ask for a summary of the data we hold about you and who we shared it with, ask us to correct, complete, update or delete it, nominate someone to act for you, and complain. A parent or guardian exercises these rights for a child.",
          ],
        },
        {
          p: [
            {
              clause: ["Write to our grievance officer (details below)."],
              needs: ["grievanceOfficerEmail"],
              otherwise: ["Our grievance officer handles these requests."],
            },
            " We aim to reply within 48 hours to every request, and aim to resolve it within 30 days. Every reply names the person you can contact. If you are not satisfied, you can complain to the Data Protection Board of India.",
          ],
        },
      ],
    },
    {
      id: "grievance-officer",
      title: "Grievance officer",
      blocks: [
        {
          list: [
            [{ clause: ["Name: ", { fact: "grievanceOfficerName" }] }],
            [{ clause: ["Email: ", { fact: "grievanceOfficerEmail" }] }],
            [{ clause: ["Post: ", { fact: "address" }] }],
          ],
        },
      ],
    },
    {
      id: "changes",
      title: "Changes to this policy",
      blocks: [
        {
          p: [
            "When we change this policy, we update the date at the top. If a change affects what you agreed to, we ask for your consent again before any new use.",
          ],
        },
      ],
    },
  ],
};
