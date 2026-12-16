// How an institution row stores its principal's email and phone, and its
// authorised person's phone: encrypted with the field cipher, each bound to
// its own column, so a raw query or a leaked backup shows none of them.
// Loads under plain Node (the seed script): relative imports only, no
// "server-only".

import type { E164Phone } from "../../../lib/phone";
import type { Ciphertext, FieldCipher } from "../../crypto/field-cipher";

/** The purposes the cipher binds each value to. */
export const PRINCIPAL_EMAIL = "institution.principal_email";
export const PRINCIPAL_PHONE = "institution.principal_phone";
export const AUTHORISED_PERSON_PHONE = "institution.authorised_person_phone";

export type PrincipalContact = {
  principalEmail: string;
  principalPhone: E164Phone;
};

export type StoredPrincipalContact = {
  principalEmailCiphertext: Ciphertext;
  principalPhoneCiphertext: Ciphertext;
};

/** The columns that store the principal's contact details. */
export function sealPrincipalContact(
  { cipher }: { cipher: FieldCipher },
  contact: PrincipalContact
): StoredPrincipalContact {
  return {
    principalEmailCiphertext: cipher.encrypt(
      PRINCIPAL_EMAIL,
      contact.principalEmail
    ),
    principalPhoneCiphertext: cipher.encrypt(
      PRINCIPAL_PHONE,
      contact.principalPhone
    ),
  };
}

/** The principal's contact details, read back. */
export function openPrincipalContact(
  { cipher }: { cipher: FieldCipher },
  stored: StoredPrincipalContact
): PrincipalContact {
  return {
    principalEmail: cipher.decrypt(
      PRINCIPAL_EMAIL,
      stored.principalEmailCiphertext
    ),
    principalPhone: cipher.decrypt(
      PRINCIPAL_PHONE,
      stored.principalPhoneCiphertext
    ) as E164Phone,
  };
}

/** The encrypted column storing the authorised person's phone. */
export function sealAuthorisedPersonPhone(
  { cipher }: { cipher: FieldCipher },
  phone: E164Phone
): Ciphertext {
  return cipher.encrypt(AUTHORISED_PERSON_PHONE, phone);
}

/** The authorised person's phone, read back (null on legacy rows). */
export function openAuthorisedPersonPhone(
  { cipher }: { cipher: FieldCipher },
  ciphertext: Ciphertext | null
): E164Phone | null {
  if (ciphertext === null) return null;
  return cipher.decrypt(AUTHORISED_PERSON_PHONE, ciphertext) as E164Phone;
}
