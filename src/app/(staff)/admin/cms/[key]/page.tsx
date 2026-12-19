import type { Metadata } from "next";
import { getFormatter, getTranslations } from "next-intl/server";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";

import { SubmitButton } from "@/components/form";
import {
  LegalSectionsText,
  LegalShortList,
} from "@/components/legal/legal-text";
import { ExplainState } from "@/components/site/explain-state";
import { PageHeader } from "@/components/site/heading";
import { Section } from "@/components/site/section";
import { SiteLink } from "@/components/site/site-link";
import { TableScroller } from "@/components/site/table-scroller";
import { APP_ROUTES } from "@/lib/app-routes";
import { ROUTES } from "@/lib/routes";
import { as, currentActor } from "@/server/app";
import { DomainError } from "@/server/errors";
import type {
  CmsDraftPreview,
  CmsRevisionSummary,
  PublishedCmsDocument,
} from "@/server/modules/cms";
import { getWorkspaceAccess } from "@/components/workspace/access";
import { decide } from "@/server/access/domain/policy";
import { POLICY } from "@/server/access/policies";
import {
  cmsDocumentKind,
  isCmsDocumentKey,
  mirroredConsentPurpose,
  type CmsDocumentKey,
} from "@/server/modules/cms/domain/documents";
import { legalKind } from "@/server/modules/cms/kinds/legal";
import { formatConsentDocumentSource } from "@/server/modules/consent/domain/document-source";

import { EditorNotice } from "../_components/editor-notice";
import { KindEditor } from "../_components/kind-editor";
import { LegalEditor } from "../_components/legal-editor";
import { publishRevisionAction, startPreviewAction } from "../_lib/actions";
import { noticeOf, type EditorNotice as Notice } from "../_lib/editor-state";
import { kindForm } from "../_lib/kind-forms";

// One CMS document's editor. A legal page is edited
// plain-text markup, and Save keeps it as the draft, which this page shows
// as it will read. Home, about, impact and site facts are edited as forms
// (../_lib/kind-forms.ts). Preview opens the public page in Draft Mode;
// Publish makes the draft the next version. The privacy notice and terms
// also publish a Consent document Version that can never change, so a
// super admin publishes those, after Step-up and a ticked confirmation;
// content managers see who does.

type Props = PageProps<"/admin/cms/[key]">;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const [{ key }, t] = await Promise.all([params, getTranslations("adminCms")]);
  return {
    title: isCmsDocumentKey(key)
      ? `${t(`documents.${key}`)} · ${t("meta.title")}`
      : t("meta.title"),
    description: t("meta.description"),
    robots: { index: false, follow: false },
  };
}

export default async function Page({ params, searchParams }: Props) {
  const t = await getTranslations("adminCms");
  return (
    <Section hue="neutral" tone="tint" className="pt-10 sm:pt-14">
      <Suspense fallback={<p className="text-ink-muted">{t("loading")}</p>}>
        <Editor params={params} searchParams={searchParams} />
      </Suspense>
    </Section>
  );
}

const CARD =
  "rounded-3xl border-2 border-border bg-surface p-5 shadow-warm sm:p-8";

const LINK =
  "font-semibold text-link underline decoration-1 underline-offset-2 hover:text-link-hover active:text-link-hover active:decoration-3";

type EditorData = {
  revisions: CmsRevisionSummary[];
  draft: CmsDraftPreview | null;
  published: PublishedCmsDocument | null;
};

/** Whether the actor may save drafts and publish this document. */
async function rightsFor(key: CmsDocumentKey) {
  const user = await getWorkspaceAccess();
  if (!user) return { save: false, publish: false };
  const subject = {
    kind: "user" as const,
    userId: user.actor.userId,
    grants: user.access.grants,
  };
  return {
    save: decide(POLICY, subject, "cms.save_draft").allowed,
    publish: decide(
      POLICY,
      subject,
      mirroredConsentPurpose(key) === null
        ? "cms.publish"
        : "cms.publish_consent_page"
    ).allowed,
  };
}

/** What the editor shows; null if the actor may not edit the site. */
async function editorDataFor(
  actor: Awaited<ReturnType<typeof currentActor>>,
  key: CmsDocumentKey
): Promise<EditorData | null> {
  try {
    const [revisions, draft, published] = await Promise.all([
      as(actor).listRevisions({ key }),
      as(actor).getDraftForPreview({ key }),
      as(actor).getPublishedDocument({ key }),
    ]);
    return {
      revisions: revisions.ok ? revisions.revisions : [],
      draft,
      published,
    };
  } catch (error) {
    if (error instanceof DomainError && error.code === "forbidden") return null;
    throw error;
  }
}

async function Editor({ params, searchParams }: Props) {
  const [{ key }, query] = await Promise.all([params, searchParams]);
  if (!isCmsDocumentKey(key)) notFound();
  const actor = await currentActor();
  if (actor.kind !== "user") redirect(ROUTES.signIn.path);
  const [t, format, data, rights] = await Promise.all([
    getTranslations("adminCms"),
    getFormatter(),
    editorDataFor(actor, key),
    rightsFor(key),
  ]);
  const confirms = mirroredConsentPurpose(key) !== null;
  const name = t(`documents.${key}`);
  const back = (
    <p className="mb-6">
      <SiteLink href={APP_ROUTES.adminCms} className={LINK}>
        {t("editor.back")}
      </SiteLink>
    </p>
  );

  if (!data) {
    return (
      <>
        <PageHeader eyebrow={t("eyebrow")} tile="blue" title={name} />
        <ExplainState
          title={t("denied.title")}
          back={{ href: APP_ROUTES.accountSessions, label: t("denied.back") }}
          className="mt-8"
        >
          <p>{t("denied.body")}</p>
        </ExplainState>
      </>
    );
  }

  const { draft, published, revisions } = data;
  const date = (at: Date) => format.dateTime(at, "long");
  const notice = noticeOf(query);
  const kind = cmsDocumentKind(key);
  const form = kindForm(kind);
  const nextVersion = (published?.version ?? 0) + 1;
  // A form remounts after each save and publish (a new token), so it
  // starts again from what was saved, without its old errors.
  const formKey = `${draft?.revisionId ?? "none"}:${notice?.kind === "refused" ? "" : (notice?.key ?? "")}`;

  return (
    <>
      {back}
      <PageHeader eyebrow={t("eyebrow")} tile="blue" title={name} />
      <ul className="mt-5 flex flex-col gap-1 text-ink-muted">
        <li>
          {published
            ? t("editor.state.published", {
                version: published.version,
                date: date(published.publishedAt),
              })
            : t("editor.state.notPublished")}
        </li>
        <li>
          {draft
            ? t("editor.state.draft", { date: date(draft.updatedAt) })
            : t("editor.state.noDraft")}
        </li>
      </ul>

      {notice ? (
        <div className="mt-6">
          <NoticeOf notice={notice} />
        </div>
      ) : null}

      <div className="mt-8 flex flex-col gap-8">
        {rights.save ? (
          <section aria-labelledby="cms-edit" className={CARD}>
            <h2 id="cms-edit" className="text-h3">
              {t("editor.form.heading")}
            </h2>
            <div className="mt-5">
              {form ? (
                <KindEditor
                  key={formKey}
                  documentKey={key}
                  form={form}
                  stored={(draft ?? published)?.body}
                />
              ) : (
                <LegalEditor
                  key={formKey}
                  documentKey={key}
                  defaultSource={formatConsentDocumentSource(
                    legalBodyOf(key, data)
                  )}
                  labels={{
                    label: t("editor.form.label"),
                    hint: t("editor.form.hint"),
                    save: t("editor.form.save"),
                    saving: t("editor.form.saving"),
                    fixErrors: t("editor.form.fixErrors"),
                    problem: t("editor.form.problem"),
                  }}
                />
              )}
            </div>
          </section>
        ) : null}

        <section aria-labelledby="cms-draft" className={CARD}>
          <h2 id="cms-draft" className="text-h3">
            {t("editor.draft.heading")}
          </h2>
          {draft ? (
            <>
              <p className="mt-2 text-ink-muted">
                {form ? t("editor.draft.leadFields") : t("editor.draft.lead")}
              </p>
              <div className="mt-6 flex flex-wrap gap-3">
                <form action={startPreviewAction}>
                  <input type="hidden" name="key" value={key} />
                  <SubmitButton
                    variant="secondary"
                    pendingLabel={t("editor.draft.previewing")}
                  >
                    {t("editor.draft.preview")}
                  </SubmitButton>
                </form>
                {rights.publish && !confirms ? (
                  <form action={publishRevisionAction}>
                    <input type="hidden" name="key" value={key} />
                    <input
                      type="hidden"
                      name="revisionId"
                      value={draft.revisionId}
                    />
                    <SubmitButton pendingLabel={t("editor.draft.publishing")}>
                      {t("editor.draft.publish", { version: nextVersion })}
                    </SubmitButton>
                  </form>
                ) : null}
              </div>
              {confirms ? (
                rights.publish ? (
                  <form
                    action={publishRevisionAction}
                    className="mt-6 flex flex-col gap-4 border-t-2 border-border pt-6"
                  >
                    <input type="hidden" name="key" value={key} />
                    <input
                      type="hidden"
                      name="revisionId"
                      value={draft.revisionId}
                    />
                    <label className="flex items-start gap-3">
                      <input
                        type="checkbox"
                        name="confirmVersion"
                        value={nextVersion}
                        required
                        className="mt-1 size-5 shrink-0 accent-link"
                      />
                      <span>
                        {t("editor.draft.confirm", {
                          version: nextVersion,
                          document: name,
                        })}
                      </span>
                    </label>
                    <div>
                      <p className="mb-3 text-ink-muted">
                        {t("editor.draft.approvalRequired")}{" "}
                        <SiteLink
                          href={`${APP_ROUTES.adminCms}#legal-review`}
                          className={LINK}
                        >
                          {t("review.heading")}
                        </SiteLink>
                      </p>
                      <SubmitButton pendingLabel={t("editor.draft.publishing")}>
                        {t("editor.draft.publish", { version: nextVersion })}
                      </SubmitButton>
                    </div>
                  </form>
                ) : (
                  <p className="mt-6 border-t-2 border-border pt-6 text-ink">
                    {t("editor.draft.superAdminPublishes", {
                      version: nextVersion,
                      document: name,
                    })}
                  </p>
                )
              ) : null}
              {form ? null : (
                <LegalDraft body={legalKind.sanitize(draft.body)} />
              )}
            </>
          ) : (
            <p className="mt-2 text-ink-muted">{t("editor.draft.none")}</p>
          )}
        </section>

        {revisions.length > 0 ? (
          <section aria-labelledby="cms-revisions">
            <h2 id="cms-revisions" className="text-h3">
              {t("editor.revisions.heading")}
            </h2>
            <TableScroller captionId="cms-revisions-caption" className="mt-4">
              <table className="w-full text-left">
                <caption id="cms-revisions-caption" className="sr-only">
                  {t("editor.revisions.caption")}
                </caption>
                <thead className="bg-surface-muted text-sm">
                  <tr>
                    <th scope="col" className="px-5 py-3">
                      {t("editor.revisions.version")}
                    </th>
                    <th scope="col" className="px-5 py-3">
                      {t("editor.revisions.status")}
                    </th>
                    <th scope="col" className="px-5 py-3">
                      {t("editor.revisions.date")}
                    </th>
                    <th scope="col" className="px-5 py-3">
                      {t("editor.revisions.by")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {revisions.map((revision) => (
                    <tr
                      key={revision.id}
                      className="border-t border-border align-top"
                    >
                      <th scope="row" className="px-5 py-4 font-semibold">
                        {revision.version ?? t("editor.revisions.draftVersion")}
                      </th>
                      <td className="px-5 py-4">
                        {t(`editor.revisions.statuses.${revision.status}`)}
                      </td>
                      <td className="px-5 py-4">
                        {revision.publishedAt
                          ? t("editor.revisions.publishedOn", {
                              date: date(revision.publishedAt),
                            })
                          : t("editor.revisions.savedOn", {
                              date: date(revision.updatedAt),
                            })}
                      </td>
                      <td className="px-5 py-4">
                        {(revision.publishedBy ?? revision.createdBy)?.name ??
                          t("editor.revisions.seed")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroller>
          </section>
        ) : null}
      </div>
    </>
  );
}

/** The redirect's notice: what was saved or published, or why not. */
async function NoticeOf({ notice }: { notice: Notice }) {
  const t = await getTranslations("adminCms.editor.notices");
  if (notice.kind === "refused") {
    return (
      <EditorNotice
        key={notice.reason}
        tone="danger"
        label={t("problem")}
        message={t(notice.reason)}
      />
    );
  }
  return (
    <EditorNotice
      key={notice.key}
      tone="success"
      label={t("done")}
      message={
        notice.kind === "saved"
          ? t("saved")
          : t("published", { version: notice.version })
      }
    />
  );
}

/**
 * The body the legal editor starts from: the draft, else the published
 * text, else the repo's text that version 1 is seeded with.
 */
function legalBodyOf(key: CmsDocumentKey, data: EditorData) {
  const stored = data.draft ?? data.published;
  return stored ? legalKind.sanitize(stored.body) : legalKind.seedBody(key);
}

/** A legal draft as it will read. */
async function LegalDraft({
  body,
}: {
  body: ReturnType<typeof legalKind.sanitize>;
}) {
  const t = await getTranslations("adminCms.editor.draft");
  return (
    <div className="mt-8 border-t-2 border-border pt-6">
      {body.short.length > 0 ? (
        <>
          <h3 className="text-lead font-bold text-ink">{t("shortVersion")}</h3>
          <LegalShortList
            points={body.short}
            className="mt-3 list-disc space-y-1 pl-5"
          />
        </>
      ) : null}
      <div className="mt-6">
        <LegalSectionsText sections={body.sections} level="h3" />
      </div>
    </div>
  );
}
