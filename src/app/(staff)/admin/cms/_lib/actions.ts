"use server";

import { getTranslations } from "next-intl/server";
import { updateTag } from "next/cache";
import { draftMode } from "next/headers";
import { redirect, unstable_rethrow } from "next/navigation";

import { adminCmsDocumentPath } from "@/lib/app-routes";
import { ROUTES } from "@/lib/routes";
import { as, currentActor } from "@/server/app";
import {
  cmsDocumentKind,
  isCmsDocumentKey,
  type CmsDocumentKey,
} from "@/server/modules/cms/domain/documents";
import { parseConsentDocumentSource } from "@/server/modules/consent/domain/document-source";
import { DomainError, errorSummaryForLogs } from "@/server/errors";

import { adminCall } from "../../_lib/boundary";
import {
  afterSave,
  type EditorState,
  type EditorView,
  type FieldsEditorView,
  type RefusalReason,
} from "./editor-state";
import {
  bodyFrom,
  fieldsOf,
  type FieldProblem,
  type FormValues,
  issuesByField,
  kindForm,
  optionName,
  orderName,
} from "./kind-forms";

// The CMS editor's Server Actions (#111). Each one checks who is asking,
// validates its form and calls one use case, which authorises again: a
// Server Action can be called directly, whatever the page showed.

async function withText(state: EditorState): Promise<EditorView> {
  const [t, sourceText] = await Promise.all([
    getTranslations("adminCms.editor.form"),
    // The markup is #64's, and so are its error messages.
    getTranslations("consentAdmin.form"),
  ]);
  return {
    ...state,
    text: {
      alert: state.alert ? t(state.alert) : undefined,
      sourceErrors: (state.sourceErrors ?? []).map(({ line, code }) =>
        line === null
          ? sourceText(`errors.${code}`)
          : sourceText("lineError", {
              line,
              message: sourceText(`errors.${code}`),
            })
      ),
    },
  };
}

function field(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

/** A fresh value per redirect, so the same notice shows again. */
function token(): string {
  return Date.now().toString(36);
}

async function signedInActor() {
  const actor = await currentActor();
  if (actor.kind !== "user") redirect(ROUTES.signIn.path);
  return actor;
}

function editorPath(key: CmsDocumentKey, query: string): string {
  return `${adminCmsDocumentPath(key)}?${query}`;
}

/**
 * Saves a legal page's draft from the editor's markup. Line errors come
 * back to the form; a saved draft reloads the page, which shows it.
 */
export async function saveLegalDraftAction(
  _previous: EditorView | null,
  formData: FormData
): Promise<EditorView> {
  const actor = await signedInActor();
  const key = field(formData, "key");
  const source = field(formData, "source");
  if (!isCmsDocumentKey(key)) return withText({ source, alert: "failed" });
  const parsed = parseConsentDocumentSource(source);
  if (!parsed.ok) return withText(afterSave(parsed, source));
  try {
    const result = await as(actor).saveDraft({ key, body: parsed.body });
    if (!result.ok) return withText(afterSave(result, source));
  } catch (error) {
    console.error(`CMS editor: saving failed: ${errorSummaryForLogs(error)}`);
    return withText({ source, alert: "failed" });
  }
  redirect(editorPath(key, `saved=${token()}`));
}

/** What was entered in a kind's form, to put back after it resets. */
function enteredValues(
  fields: ReturnType<typeof fieldsOf>,
  formData: FormData
): FormValues {
  const values: FormValues = {};
  for (const each of fields) {
    if (each.input === "toggles" || each.input === "counts") {
      values[orderName(each)] = field(formData, orderName(each));
      for (const option of each.options ?? []) {
        const name = optionName(each, option);
        values[name] =
          each.input === "toggles"
            ? formData.get(name) === "on"
            : field(formData, name);
      }
    } else {
      values[each.name] = field(formData, each.name);
    }
  }
  return values;
}

/** The words for a field's problems, translated here on the server. */
async function problemText(
  problems: Record<string, FieldProblem>
): Promise<Record<string, string[]>> {
  const [t, sourceText] = await Promise.all([
    getTranslations("adminCms.editor.fields"),
    getTranslations("consentAdmin.form"),
  ]);
  return Object.fromEntries(
    Object.entries(problems).map(([name, problem]) => [
      name,
      problem.kind === "count"
        ? [t("count")]
        : problem.errors.map(({ line, code }) =>
            line === null
              ? sourceText(`errors.${code}`)
              : sourceText("lineError", {
                  line,
                  message: sourceText(`errors.${code}`),
                })
          ),
    ])
  );
}

/**
 * Saves the draft of a home, about, impact or site facts document from
 * its form. Problems come back beside their fields, with what was typed;
 * a saved draft reloads the page, which shows it.
 */
export async function saveFieldsDraftAction(
  _previous: FieldsEditorView | null,
  formData: FormData
): Promise<FieldsEditorView> {
  const actor = await signedInActor();
  const key = field(formData, "key");
  const form = isCmsDocumentKey(key) ? kindForm(cmsDocumentKind(key)) : null;
  const t = await getTranslations("adminCms.editor.form");
  if (!isCmsDocumentKey(key) || !form) {
    return { values: {}, errors: {}, alert: t("failed") };
  }
  const values = enteredValues(fieldsOf(form), formData);
  const read = bodyFrom(
    form,
    (name) => field(formData, name),
    (name) => formData.get(name) === "on"
  );
  if (!read.ok) {
    return {
      values,
      errors: await problemText(read.problems),
      alert: t("fixFields"),
    };
  }
  try {
    const result = await as(actor).saveDraft({ key, body: read.body });
    if (!result.ok) {
      return result.error === "invalid_body"
        ? {
            values,
            errors: issuesByField(form, result.issues),
            alert: t("fixFields"),
          }
        : { values, errors: {}, alert: t("failed") };
    }
  } catch (error) {
    console.error(`CMS editor: saving failed: ${errorSummaryForLogs(error)}`);
    return { values, errors: {}, alert: t("failed") };
  }
  redirect(editorPath(key, `saved=${token()}`));
}

/** The Version a confirmed publish names, or undefined when not ticked. */
function confirmedVersion(formData: FormData): number | undefined {
  const value = Number(field(formData, "confirmVersion"));
  return Number.isInteger(value) && value > 0 ? value : undefined;
}

/**
 * Publishes the draft, refreshes every cached read the publish changed
 * (the page, and the consent document it mirrors), and goes back to the
 * editor, which says so. The privacy notice and terms need a super admin
 * who passed Step-up (a stale one is sent to pass it, then back) and the
 * ticked confirmation of the Version publishing creates (#370).
 */
export async function publishRevisionAction(formData: FormData) {
  const actor = await signedInActor();
  const key = field(formData, "key");
  if (!isCmsDocumentKey(key)) redirect(ROUTES.home.path);
  let outcome: { version: number; tags: string[] } | RefusalReason;
  try {
    const result = await adminCall(
      () =>
        as(actor).publishRevision({
          revisionId: field(formData, "revisionId"),
          confirmVersion: confirmedVersion(formData),
        }),
      adminCmsDocumentPath(key)
    );
    outcome = !result.ok
      ? "forbidden"
      : result.value.ok
        ? result.value
        : result.value.error === "invalid_input"
          ? "not_found"
          : result.value.error === "confirmation_required"
            ? "unconfirmed"
            : result.value.error;
  } catch (error) {
    unstable_rethrow(error);
    console.error(
      `CMS editor: publishing failed: ${errorSummaryForLogs(error)}`
    );
    outcome = "failed";
  }
  if (typeof outcome === "string") {
    redirect(editorPath(key, `refused=${outcome}`));
  }
  for (const tag of outcome.tags) updateTag(tag);
  redirect(editorPath(key, `published=${outcome.version}-${token()}`));
}

/**
 * Turns Draft Mode on for this browser and opens the document's public
 * page, which then shows the draft. startPreview authorises first: only a
 * content manager gets the cookie.
 */
export async function startPreviewAction(formData: FormData) {
  const actor = await signedInActor();
  const key = field(formData, "key");
  if (!isCmsDocumentKey(key)) redirect(ROUTES.home.path);
  let path: `/${string}`;
  try {
    const result = await as(actor).startPreview({ key });
    if (!result.ok) redirect(editorPath(key, "refused=failed"));
    path = result.path;
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    redirect(editorPath(key, "refused=failed"));
  }
  (await draftMode()).enable();
  redirect(path);
}
