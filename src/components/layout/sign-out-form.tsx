"use client";

import type { ComponentProps } from "react";

import { clearSchoolDraft } from "@/lib/school-draft";

/** A form that signs this browser out: what it kept for the person goes too. */
export function SignOutForm(props: ComponentProps<"form">) {
  return <form {...props} onSubmit={clearSchoolDraft} />;
}
