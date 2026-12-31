"use server";

import { getTranslations } from "next-intl/server";
import { refresh, updateTag } from "next/cache";
import { redirect } from "next/navigation";

import { ROUTES } from "@/lib/routes";
import { as, currentActor } from "@/server/app";
import { errorSummaryForLogs } from "@/server/errors";
import { assistantTagsForSetting } from "@/server/modules/assistant/access";
import { capabilityTagsForSetting } from "@/server/modules/assistant/capabilities-tag";
import { tagsToRefreshForSetting } from "@/server/modules/cms/domain/org-facts";
import { contactFormTagsForSetting } from "@/server/modules/contact/domain/form-setting";
import { donationTagsForSetting } from "@/server/modules/donations/terms";
import { signInMethodsTagsForSetting } from "@/server/identity/sign-in-methods-tag";
import {
  isSettingKey,
  type SettingInput,
  SETTINGS,
  settingValueFromForm,
} from "@/server/modules/settings";

import {
  afterChange,
  afterError,
  secondFactorRedirect,
  type SettingFormState,
} from "./form-state";

/** Cached public reads to refresh when a setting changes. */
const SETTING_TAG_RESOLVERS = [
  // Organisation tax facts shown on public pages through one cached read.
  tagsToRefreshForSetting,
  // The donate page's terms.
  donationTagsForSetting,
  // The sign-in and sign-up pages' ways in.
  signInMethodsTagsForSetting,
  // The contact page's form availability.
  contactFormTagsForSetting,
  // Whether pages show the helper.
  assistantTagsForSetting,
  // Which parts of the help page say "closed".
  capabilityTagsForSetting,
] as const;

/** The form's state plus its words, translated here on the server. */
export type SettingFormView = SettingFormState & { message?: string };

async function withMessage(
  state: SettingFormState,
  kind: SettingInput["kind"]
): Promise<SettingFormView> {
  const t = await getTranslations("adminSettings");
  switch (state.status) {
    case "idle":
      return state;
    case "saved":
    case "unchanged":
      return { ...state, message: t(`result.${state.status}`) };
    case "invalid": {
      const { problem } = state;
      const message =
        problem.reason === "too_small"
          ? t("errors.too_small", { min: problem.min })
          : problem.reason === "too_big"
            ? t("errors.too_big", { max: problem.max })
            : problem.reason === "too_long"
              ? t("errors.too_long", { maxLength: problem.maxLength })
              : t("errors.wrong_type", { kind });
      return { ...state, message };
    }
    case "refused":
      return { ...state, message: t(`errors.${state.reason}`) };
  }
}

/**
 * Saves one setting from its form: `key`, and `value` as the form field
 * for the setting's input. changeSetting checks who may (a super admin,
 * with a fresh second factor) and the value; this only turns the field
 * into a typed value and the result into words. A stored value refreshes
 * the page, so every setting shows what applies now. A refusal for want of
 * a second factor sends the user to lift it, then back here.
 */
export async function changeSettingAction(
  _previous: SettingFormView,
  formData: FormData
): Promise<SettingFormView> {
  const actor = await currentActor();
  if (actor.kind !== "user") redirect(ROUTES.signIn.path);
  const key = formData.get("key");
  const field = formData.get("value");
  const entered = typeof field === "string" ? field : "";
  const known = typeof key === "string" && isSettingKey(key) ? key : null;
  const kind = known ? SETTINGS[known].input.kind : "integer";

  let state: SettingFormState;
  try {
    const result = await as(actor).changeSetting({
      key: typeof key === "string" ? key : "",
      value: known ? settingValueFromForm(known, field) : field,
      signOffIssue: formData.get("signOffIssue"),
    });
    state = afterChange(result, entered);
  } catch (error) {
    // redirect() throws; from the catch block, this try doesn't catch it.
    const lift = secondFactorRedirect(error);
    if (lift) redirect(lift);
    state = afterError(error);
    if (state.status === "refused" && state.reason === "failed") {
      console.error("changeSettingAction:", errorSummaryForLogs(error));
    }
  }
  if (state.status === "saved") {
    if (known) {
      for (const tagsForSetting of SETTING_TAG_RESOLVERS) {
        for (const tag of tagsForSetting(known)) updateTag(tag);
      }
    }
    refresh();
  }
  return withMessage(state, kind);
}

export type SignupAllowlistFormState = {
  tone: "success" | "danger";
  message: string;
} | null;

export async function changeSignupAllowlistAction(
  _previous: SignupAllowlistFormState,
  formData: FormData
): Promise<SignupAllowlistFormState> {
  const actor = await currentActor();
  if (actor.kind !== "user") redirect(ROUTES.signIn.path);
  const t = await getTranslations("adminSettings");
  const operation = formData.get("operation");
  try {
    const admin = as(actor);
    const result =
      operation === "add"
        ? await admin.addSignupAllowlistEntry(formData.get("email"))
        : operation === "remove"
          ? await admin.removeSignupAllowlistEntry(formData.get("entryId"))
          : null;
    if (!result) return { tone: "danger", message: t("errors.failed") };
    if (!result.ok)
      return { tone: "danger", message: t(`allowlist.${result.error}`) };
    if (result.changed) refresh();
    return {
      tone: "success",
      message: t(result.changed ? "allowlist.saved" : "result.unchanged"),
    };
  } catch (error) {
    const lift = secondFactorRedirect(error);
    if (lift) redirect(lift);
    const refusal = afterError(error);
    return {
      tone: "danger",
      message: t(
        `errors.${refusal.status === "refused" ? refusal.reason : "failed"}`
      ),
    };
  }
}
