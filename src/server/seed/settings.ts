// Settings seed data: every setting stored, so a preview's settings
// screen lists stored rows from the start. Loads under plain Node (the
// seed script): relative imports only, no "server-only".

import { setting } from "../db/schema";
import {
  INDIVIDUAL_CHILD_ROUTE,
  SCHOOL_CHILD_ROUTE,
} from "../modules/consent/domain/child-route-settings";
import { ASSISTANT_ACCESS_KEY } from "../modules/assistant/access";
import { CONTACT_FORM_ENABLED_KEY } from "../modules/contact/domain/form-setting";
import {
  SETTING_KEYS,
  SETTINGS,
  type SettingKey,
  type SettingValue,
} from "../modules/settings/catalogue";
import type { SeedDeps } from "./types";

/**
 * Where the seed differs from the defaults. Only local runs and previews
 * are seeded, and they capture every text (smsSenderFor), so general SMS
 * delivery can be tested locally. Erasure uses fake data too. Production keeps
 * SMS delivery off until DLT approval; identity remains email-only.
 * Donations are on there too; production keeps them off until
 * and.
 */
const SEEDED: { [K in SettingKey]?: SettingValue<K> } = {
  "auth.signupMode": "open",
  [INDIVIDUAL_CHILD_ROUTE]: true,
  [SCHOOL_CHILD_ROUTE]: true,
  "sms.enabled": true,
  // The helper answers from a fake model everywhere but production.
  [ASSISTANT_ACCESS_KEY]: "everyone",
  "accounts.suspensionEnabled": true,
  // The accountant's export waits for in production.
  "ledger.accountantExport": true,
  // Local runs and previews pay through the test checkout.
  "auctions.enabled": true,
  "donations.enabled": true,
  "donations.recurringEnabled": true,
  // Erasure waits for counsel in production; seeded data
  // is fake, so a local run or preview can try it end to end.
  "privacy.erasureEnabled": true,
  // Clubs open in previews, pending safeguarding sign-off.
  "clubs.enabled": true,
  "clubs.maxPerInstitution": 1,
  // Public contact form is open in seeded previews; production starts closed
  // until staff monitor the inbox and email delivery is active.
  [CONTACT_FORM_ENABLED_KEY]: true,
  // Volunteer applications open where nothing is real; production
  // keeps them closed until and.
  "surveys.enabled": true,
  "invitations.enabled": true,
  "volunteers.applicationsOpen": true,
};

/**
 * Stores each setting's seeded value unless a value is stored already, so
 * a value someone changed on the preview survives every later seed. Seed
 * data, not an admin's change: it names no user and writes no audit entry.
 *
 * The trade-off, accepted seeded settings: a seeded database
 * shows every setting as stored, changed on the seed's date, not as using
 * the default. A default changed later in the catalogue doesn't reach a
 * database seeded before: its stored row keeps the old one until a super
 * admin changes it on the settings screen.
 */
export async function seedSettings({ db, clock }: SeedDeps): Promise<void> {
  const now = clock.now();
  await db
    .insert(setting)
    .values(
      SETTING_KEYS.map((key) => ({
        key,
        value: SEEDED[key] ?? SETTINGS[key].default,
        updatedAt: now,
      }))
    )
    .onConflictDoNothing({ target: setting.key });
}
