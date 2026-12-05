# Questions for FOA's lawyer: the first competition pilot

Draft of 3 December 2026, for spec [#327](https://github.com/SiddharthMuramkar/friends-of-animals/issues/327). The owner sends it to counsel; answers are recorded under [#392](https://github.com/SiddharthMuramkar/friends-of-animals/issues/392).

**What this is.** A list of questions, each with what the platform does today and what decision waits on the answer. It is not legal advice and it proposes no legal wording: every document named below is still a draft or does not exist yet. Provider facts were checked against the providers' own pages on 3 December 2026 ([Sources](#sources)).

**How to answer.** Please answer in writing under each question, in the box "Counsel's answer". Where we ask for wording, please give the exact text you approve. "Not needed" or "decide later" are useful answers too. Part A blocks the launch; Part B does not.

## The pilot in short

- One free competition run by Friends of Animals (FOA), a non-profit in India: digital pictures and typed essays. No fees, donations, payments, SMS, paper forms, video, public gallery or physical collection of artwork.
- Three ways in, each switched on separately: adults entering themselves; children entered by their school; children entered by a parent or guardian. If a children's route is not approved, it stays closed and FOA agrees a smaller pilot.
- The pilot plans email-code sign-in with WorkOS, a US identity service. FOA approved WorkOS's shared sender for invitations and sign-in codes once controlled delivery tests pass; ADR-0011 then moved that email onto FOA's own Resend account and domain (WorkOS's custom email provider) [15]. Production sign-in and live email delivery still need verification. FOA's application keeps the accounts, permissions, consent records and audit log. [#418](https://github.com/SiddharthMuramkar/friends-of-animals/issues/418)
- Judges score entries; two different people approve the results; accepted entries receive a certificate PDF with a QR verification code; schools download a ZIP of their students' certificates.

## Where the pilot's data is processed

| Service                             | What it holds or handles                                                                                                                                          | Where                                                                                                                                                                                                                                                             |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Neon (database)                     | All application data: accounts, children's and guardians' details, entries, consent, audit                                                                        | Singapore (AWS `ap-southeast-1`) is planned for the production cutover [#323](https://github.com/SiddharthMuramkar/friends-of-animals/issues/323). A project's region is fixed at creation [1].                                                                   |
| Vercel (website and Worker)         | Runs the code that reads and writes that data; keeps request logs for 1 day                                                                                       | Code pinned to Singapore (`sin1`) in `vercel.json`. Vercel's DPA: its "primary processing facilities are in the United States" and data may be processed wherever Vercel or its subprocessors operate [2]                                                         |
| Vercel Queues                       | Wake-up messages for background work. They carry record IDs only, no personal details                                                                             | The selected region; during an outage Vercel "may temporarily store messages in a neighboring region"; strict residency "is not supported yet" [3]                                                                                                                |
| Vercel Sandbox                      | Short-lived machines that scan uploads for malware and render certificate PDFs; stopped after each job                                                            | Region chosen per job; FOA's tickets require Singapore or Mumbai with no fallback to other regions (the default would be the US) [4]                                                                                                                              |
| WorkOS (sign-in and invitations)    | Email address, opaque FOA ID, sign-in sessions and authentication email delivery                                                                                  | United States. AWS hosting in `us-east-1` and backups in `us-west-2` [5]. With a custom email provider, WorkOS sends all its email through it: FOA's Resend account (ADR-0011) [15]. Its own US subprocessors Postmark and SendGrid [6][8] send only without one. |
| Cloudflare R2 (files)               | Uploaded pictures, certificate PDFs, school ZIPs (private)                                                                                                        | Not yet created. R2 offers location _hints_ (Asia-Pacific is "best effort and not a guarantee") or guaranteed jurisdictions (EU, US, FedRAMP); there is no India option [7]                                                                                       |
| Razorpay (donation payments)        | Card, UPI or bank details the donor enters at its checkout; FOA keeps only order and payment IDs                                                                  | India. Razorpay Payments Private Limited (RBI-authorised payment aggregator) is the data fiduciary for the payer's data under its own notice [12]; RBI requires payment data to be stored only in India [13].                                                     |
| Resend (donation and sign-in email) | Donor's email address, name and message content (thank-you, Receipt link, refund notice); the email address and content of WorkOS's sign-in codes and invitations | United States. Plus Five Five, Inc.; the sending region does not move stored data: "Resend stores customer data in the United States" [14]. ADR-0011, #501.                                                                                                       |
| General app email                   | Confirmations, guardian/consent codes and other app notices                                                                                                       | Only donation messages go out (through Resend, ADR-0011). The rest stays unavailable until FOA agrees how to handle required messages [#388](https://github.com/SiddharthMuramkar/friends-of-animals/issues/388).                                                 |
| Sentry (error reports)              | Technical error reports, scrubbed of personal details                                                                                                             | EU organisation: events stored in Frankfurt; account and organisation metadata and cron check-ins may be stored in the US; uptime checks run from several countries [9]                                                                                           |
| Private log archive                 | Technical request logs (time, route and status only where allowed), with 365-day retention                                                                        | Provider and location pending approval and cutover verification in [#323](https://github.com/SiddharthMuramkar/friends-of-animals/issues/323).                                                                                                                    |

The research for [#299](https://github.com/SiddharthMuramkar/friends-of-animals/issues/299) found that neither Vercel's nor Neon's DPA has India-specific terms [2][10].

## Part A: needed before launch

### A1. Privacy notice and terms of use

- **Question:** Please approve, or give, the privacy notice and terms of use for the pilot. Must the notice name the processors above and say that data is stored and processed outside India (Singapore, the US, the EU)? The current draft says server logs are kept "for 365 days ... as the law requires": is that wording right?
- **Current practice:** Agent-written drafts in `src/content/legal/`; #370 marks them visibly as drafts on the site. A super admin can publish a version only after a fresh second-factor check, and the version records counsel's approval ([#370](https://github.com/SiddharthMuramkar/friends-of-animals/issues/370)).
- **Decision blocked:** Opening sign-up at all.
- **Counsel's answer:**

  > _(answer here)_

### A2. Competition terms

- **Question:** Please approve, or give, the pilot competition terms: eligibility, the free entry, typed essays and digital pictures, judging, how results are approved and published, certificates for accepted entries, and what FOA may do with entries (including any licence to display them).
- **Current practice:** A draft exists (`competition-terms-draft.ts`). Already published results stay unchanged after a later withdrawal until FOA sets a policy ([#362](https://github.com/SiddharthMuramkar/friends-of-animals/issues/362)).
- **Decision blocked:** Opening the competition for entries. Please tell FOA which acknowledgments and notices must reach people outside the app before those workflows can open.
- **Counsel's answer:**

  > _(answer here)_

### A3. Adults' consent

- **Question:** For adult participants, is consent the right basis for each of: taking part, showing their name and work publicly, and optional news emails? Does a click on a published version, recorded with time and method, meet the standard?
- **Current practice:** Each consent is an event (given or withdrawn) on an exact published version of a document. The planned WorkOS sign-in codes are separate from optional news consent. General app email, including required notices, remains paused (see A15).
- **Decision blocked:** Publishing the adult consent documents.
- **Counsel's answer:**

  > _(answer here)_

### A4. Children entered by their school

- **Question:** When a school enters a student, may FOA rely on the school's written participation declaration (the school states it has the guardians' agreement), instead of collecting each guardian's consent itself? Is that enough today, and from 13 May 2027, when the DPDP Rules' "verifiable consent of the parent" duty for children's data starts [11]? Who is responsible for what between FOA and the school? Please give the declaration wording.
- **Current practice:** School staff must record the exact current published declaration before confirming students, uploading or submitting; without it the entry cannot progress ([#362](https://github.com/SiddharthMuramkar/friends-of-animals/issues/362)). A guardian's email is optional at enrolment. A child's work is never shown publicly without a guardian's own consent given by email.
- **Decision blocked:** Switching on the school route ([#361](https://github.com/SiddharthMuramkar/friends-of-animals/issues/361)).
- **Counsel's answer:**

  > _(answer here)_

### A5. Children entered by a parent or guardian

- **Question:** Is FOA's guardian check enough? Rule 10 asks FOA to check that the person consenting is an identifiable adult, using details it holds or details provided by the person or through a token such as DigiLocker [11]. Please give the guardian consent wording (participation and public display).
- **Current practice:** The guardian signs in with a verified email, states they are an adult guardian, and gives consent per child on a published version. FOA does not check identity documents or DigiLocker.
- **Decision blocked:** Switching on the individual children's route ([#361](https://github.com/SiddharthMuramkar/friends-of-animals/issues/361)).
- **Counsel's answer:**

  > _(answer here)_

### A6. Teenagers' own logins

- **Question:** May a 13- to 17-year-old have their own login, linked to a guardian who has consented? If yes, under what conditions? If no, the pilot keeps it off.
- **Current practice:** Built, but off with the children's routes.
- **Decision blocked:** Whether teen logins are part of the pilot.
- **Counsel's answer:**

  > _(answer here)_

### A7. Showing children's work and names

- **Question:** On what terms may a child's work, name, school and city appear in published results or on certificates?
- **Current practice:** Public display needs a guardian's separate consent, given by email. A child's name shows as first name and surname initial; school and city only if separately agreed. A certificate is private to the participant, their guardian and their school coordinator.
- **Decision blocked:** Publishing results that include children.
- **Counsel's answer:**

  > _(answer here)_

### A8. Withdrawal

- **Question:** Are these withdrawal routes adequate? Is there a time within which FOA must act? What happens to results already published?
- **Current practice:** Withdrawal counts at once and stops the entry at every later stage (shortlist, verification, judging, results, certificates). The planned public withdrawal route for guardians without an account requires a one-time code sent through general app email, which is unavailable. Families recorded only by phone ask the school or FOA to record the withdrawal ([#408](https://github.com/SiddharthMuramkar/friends-of-animals/issues/408)). Please confirm which fallback FOA can use for people without an account.
- **Decision blocked:** The children's routes, and the withdrawal wording in the consent documents.
- **Counsel's answer:**

  > _(answer here)_

### A9. Data stored and processed outside India

- **Question:** Given the table above, may FOA keep children's and adults' data in Singapore and send emails and sign-in data to the US? Are the providers' standard DPAs enough as the "valid contract" with a processor (DPDP Act s. 8(2))? Has any country been restricted under s. 16? Should FOA prefer a particular R2 option (Asia-Pacific hint, or a guaranteed EU or US jurisdiction)?
- **Current practice:** As in the table. The #299 research found no restricted country and no location rule for children's data, but asked for a lawyer to confirm [10].
- **Decision blocked:** Creating the R2 buckets (their location cannot be changed later), and the processor section of the privacy notice.
- **Counsel's answer:**

  > _(answer here)_

### A10. Logs and CERT-In

- **Question:** Do CERT-In's 2022 directions bind FOA, given its legal form (trust, society or Section 8 company)? If so, what location and access requirements must the proposed private log archive meet, given that Vercel itself also keeps request logs for 1 day and processes primarily in the US [2]? Who must FOA report a cyber incident to, and within what time?
- **Current practice:** The new release calls for a private archive with 365-day retention. The archive's location and actual retention still need cutover verification. CERT-In's FAQ says logs "may be stored outside India" if produced in reasonable time; its directions say "within the Indian jurisdiction" [10].
- **Decision blocked:** The log promise in the privacy notice; FOA's incident-reporting contact.
- **Counsel's answer:**

  > _(answer here)_

### A11. Retention, erasure and privacy requests

- **Question:** Please confirm or change the retention periods in the [data inventory](data-inventory.md). When a person asks for erasure, may FOA keep the audit log and records needed as legal evidence? Are 30 days right for answering privacy requests and for erasures?
- **Current practice:** Every period is marked "to confirm" and automatic deletion is off. Erasure is off. The proposal is to delete unused WorkOS sign-in identities after 24 hours. Implementation and staging verification are pending ([#345](https://github.com/SiddharthMuramkar/friends-of-animals/issues/345)).
- **Decision blocked:** Turning on retention and erasure.
- **Counsel's answer:**

  > _(answer here)_

### A12. Safeguarding duties

- **Question:** What reporting duties do FOA, its staff, school coordinators and judges have if they learn of possible harm to a child through an entry or a report? What must FOA's safeguarding notice say about who reads reports?
- **Current practice:** The safeguarding report form stays closed until a named safeguarding lead, with a second sign-in factor, and a working email sender exist ([#410](https://github.com/SiddharthMuramkar/friends-of-animals/issues/410)). The closed page shows emergency and help contacts.
- **Decision blocked:** Opening the report form; the safeguarding sign-off for children's routes.
- **Counsel's answer:**

  > _(answer here)_

### A13. Judges

- **Question:** Please give the judges' code of conduct and confidentiality wording. Are background or police checks required for judges who see children's work?
- **Current practice:** A judge must accept the conduct and confidentiality terms, then declare conflicts, before seeing any entry.
- **Decision blocked:** Assigning judges.
- **Counsel's answer:**

  > _(answer here)_

### A14. Personal data breaches

- **Question:** If personal data is exposed, whom must FOA notify (people affected, CERT-In, later the Data Protection Board), and within what time?
- **Current practice:** Staff record breaches in a breach log. No authority address is set, so staff notify by hand and record the reference.
- **Decision blocked:** The breach procedure FOA staff follow at launch.
- **Counsel's answer:**

  > _(answer here)_

### A15. Messages sent without consent

- **Question:** Which messages may FOA send without news consent because they are needed for the service or required by law (for example: a competition cancelled, a result, a withdrawal confirmed)?
- **Current practice:** The app can mark a message route "required by law" to bypass news consent. Email for app confirmations, guardian codes and required notices remains paused. FOA and counsel still need to agree which affected workflows can open and which channels to use for required notices. [#388](https://github.com/SiddharthMuramkar/friends-of-animals/issues/388)
- **Decision blocked:** The final list of required messages and how FOA will deliver them.
- **Counsel's answer:**

  > _(answer here)_

## Part B: later, not blocking the pilot

- **Payments and donations:** refunds, 80G receipts, payment data rules (RBI) and books of account in India if FOA is a company.
- **SMS:** consent and DLT rules before phone messages return.
- **Section 16 recheck:** before 13 May 2027, confirm no country is restricted and that the notice and consent wording meet the Rules then in force.
- **Intermediary status:** whether hosting entries or community posts makes FOA an "intermediary" under the IT Rules 2021, and the grievance officer that follows.
- **Paper consent forms, the public gallery, social sharing and logo stamping.**
- **Volunteers, clubs and their checks.**
- **Auctions of children's work and any creator share.**
- **Off-site copy of files** to Backblaze B2 (outside India), when switched on.

## Sources

Read on 3 December 2026 unless stated.

1. Neon, Regions. https://neon.com/docs/introduction/regions
2. Vercel, Data Processing Addendum, section 13 ("Processing in the United States"). https://vercel.com/legal/dpa
3. Vercel, Queues concepts, "Regions and data residency" and "Failover". https://vercel.com/docs/queues/concepts
4. Vercel, Sandbox regions (19 regions incl. `bom1` and `sin1`; default `iad1`). https://vercel.com/docs/sandbox/concepts/regions
5. WorkOS, security review ("AWS in the United States, in the us-east-1 region, with backups replicated to us-west-2"). https://workos.com/blog/workos-security-review ; Data Processing Addendum, Exhibit B. https://workos.com/legal/data-processing-addendum
6. WorkOS Trust Center, subprocessors. https://trust.workos.com/subprocessors
7. Cloudflare, R2 data location (location hints; jurisdictions `eu`, `us`, `fedramp`). https://developers.cloudflare.com/r2/reference/data-location
8. WorkOS, Email delivery. https://workos.com/docs/email
9. Sentry, Data storage location (US or EU). https://docs.sentry.io/organization/data-storage-location/
10. #299 research note, read 2 December 2026, with its primary sources (DPDP Act, CERT-In directions of 28 April 2022 and FAQ, Neon and Vercel DPAs): branch `research/data-residency-latency`, `docs/research/data-residency-latency.md`.
11. Digital Personal Data Protection Rules, 2025, G.S.R. 846(E), 13 November 2025: rule 1(4) (rules 3, 5-16, 22 and 23 start "eighteen months after" publication, which MeitY's enforcement timeline gives as 13 May 2027) and rule 10. https://egazette.gov.in/WriteReadData/2025/267650.pdf (MeitY copy: https://www.meity.gov.in/static/uploads/2025/11/53450e6e5dc0bfa85ebd78686cadad39.pdf)
12. Razorpay, Privacy Notice for end customers (read 4 December 2026). https://razorpay.com/buyer-privacy-notice ; Privacy Policy, "Customer Information". https://razorpay.com/privacy-policy
13. Reserve Bank of India, FAQ on Storage of Payment System Data ("in respect of domestic payment transactions, the data shall be stored only in India"). https://www.rbi.org.in/scripts/FS_FAQs.aspx?Id=130
14. Resend, GDPR overview, "Where is Resend data stored?" (read 4 December 2026). https://resend.com/security/gdpr ; Choosing a Region. https://resend.com/docs/dashboard/domains/regions ; DPA (Plus Five Five, Inc.). https://resend.com/legal/dpa
15. WorkOS, Custom Email Providers (read 4 December 2026): Resend is a supported provider; "All transactional emails for your users will be sent through your custom email provider when configured. This includes AuthKit invitations and magic codes". https://workos.com/docs/authkit/custom-email-providers
