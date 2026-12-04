import {
  anyOf,
  signedIn,
  signedOut,
  type Policy,
} from "../../access/domain/policy";

// Anyone on the site: the emailed code, not an account, proves the guardian.
const bearer = anyOf(signedOut, signedIn);

export const GUARDIAN_WITHDRAWAL_POLICY = {
  "guardian_withdrawal.request_code": bearer,
  "guardian_withdrawal.verify": bearer,
  "guardian_withdrawal.view": bearer,
  "guardian_withdrawal.withdraw": bearer,
} satisfies Policy<string>;
