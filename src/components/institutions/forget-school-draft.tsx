"use client";

import { useEffect } from "react";

import { clearSchoolDraft } from "@/lib/school-draft";

/** On the page a sent registration opens: its draft has done its work. */
export function ForgetSchoolDraft() {
  useEffect(clearSchoolDraft, []);
  return null;
}
