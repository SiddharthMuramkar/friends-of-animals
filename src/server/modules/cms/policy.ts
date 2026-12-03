// Who may run the CMS use cases (#111). Content managers with a global
// grant read drafts, save them and publish; as a staff role, theirs also
// needs the session's second factor (#60). The privacy notice and the
// terms are the exception (#370): publishing either also publishes a
// Consent document Version that can never change, so only a super admin
// publishes them, after Step-up; a super admin may read every Draft so
// they can check what they publish. Super admin is not a wildcard:
// a super admin who edits content grants themselves the role, which the
// audit log records (who holds it in production: HR-17). Published
// documents are public: the site's pages show them.
//
// Loads under plain Node: relative imports only.

import {
  role,
  stepUp,
  type Policy,
  type Rule,
} from "../../access/domain/policy";

/** Allows everyone, signed in or not. */
const anyone: Rule = () => ({ allowed: true, role: null });

export const CMS_POLICY = {
  /** The document list, revisions and draft previews. */
  "cms.read_drafts": role("content_manager", "super_admin"),
  "cms.save_draft": role("content_manager"),
  /** Every document but the two below. */
  "cms.publish": role("content_manager"),
  /** The privacy notice and the terms: their Consent document too (#370). */
  "cms.publish_consent_page": stepUp(role("super_admin")),
  "cms.read_published": anyone,
  /** Which policy pages FOA's lawyer has reviewed, and where it's recorded (#370). */
  "cms.legal_review.read": role("content_manager", "super_admin"),
  /** Recording or withdrawing the lawyer's approval of a page's text. */
  "cms.legal_review.record": stepUp(role("super_admin")),
  /**
   * Which organisation facts are still missing, by name: staff who enter
   * them or ask for them. The public health check only says "incomplete".
   */
  "cms.read_facts_readiness": role(
    "staff_admin",
    "super_admin",
    "content_manager"
  ),
  /** Blog posts and stories (#112): every status, as their editors see them. */
  "cms.post.read_drafts": role("content_manager"),
  /** Write drafts and edit posts, and upload their images. */
  "cms.post.write": role("content_manager"),
  /** Schedule, publish, unschedule, archive and restore. */
  "cms.post.publish": role("content_manager"),
  /** Published posts, and scheduled ones whose instant has come (#112b). */
  "cms.post.read_published": anyone,
} satisfies Policy<string>;

export type CmsAction = keyof typeof CMS_POLICY;
