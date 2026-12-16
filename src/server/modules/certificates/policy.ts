import {
  anyOf,
  owner,
  role,
  signedIn,
  stepUp,
  system,
  type Policy,
} from "../../access/domain/policy";
const staff = role("competition_manager", "staff_admin", "super_admin");
const institutionStaff = role("institution_coordinator", "institution_admin");
export const CERTIFICATES_POLICY = {
  "certificates.correct_volunteer": stepUp(
    role("community_manager", "super_admin")
  ),
  "certificates.list_volunteer": role("community_manager", "super_admin"),
  "certificates.retry_volunteer_render": role(
    "community_manager",
    "super_admin"
  ),
  "certificates.correct": stepUp(role("competition_manager")),
  "certificates.institution_archive": institutionStaff,
  "certificates.list_institution": institutionStaff,
  "certificates.archive_jobs": system("worker"),
  "certificates.issue": system("worker", "seed"),
  "certificates.render": system("worker", "seed"),
  "certificates.list": staff,
  "certificates.retry_render": staff,
  "certificates.list_mine": signedIn,
  "certificate.download": anyOf(owner, institutionStaff),
  "certificate.request_share": owner,
  "certificate.download_share": owner,
  "certificates.verify": () => ({ allowed: true, role: null }),
} satisfies Policy<string>;
