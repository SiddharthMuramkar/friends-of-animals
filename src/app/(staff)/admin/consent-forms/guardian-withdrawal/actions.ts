"use server";

import { orSecondFactor } from "@/app/(auth)/auth/_lib/refusal";
import { ADMIN_GUARDIAN_WITHDRAWAL } from "@/lib/app-routes";
import { as, currentActor } from "@/server/app";
import { DomainError } from "@/server/errors";

async function staffAction<T>(
  run: (useCases: ReturnType<typeof as>) => Promise<T>
) {
  return orSecondFactor(async () => {
    try {
      return await run(as(await currentActor()));
    } catch (error) {
      if (error instanceof DomainError && error.code === "forbidden") {
        return { ok: false, error: "forbidden" } as const;
      }
      throw error;
    }
  }, ADMIN_GUARDIAN_WITHDRAWAL);
}

function formText(data: FormData, name: string) {
  const value = data.get(name);
  return typeof value === "string" ? value : "";
}

export async function findStudentAction(_state: unknown, data: FormData) {
  return staffAction((useCases) =>
    useCases.findSchoolStudentsForWithdrawal({
      schoolReference: formText(data, "schoolReference"),
      studentName: formText(data, "studentName"),
    })
  );
}

export async function recordWithdrawalAction(
  schoolReference: string,
  _state: unknown,
  data: FormData
) {
  const purpose = formText(data, "purpose");
  const verification = formText(data, "verification");

  return staffAction(async (useCases) => {
    if (
      (purpose !== "participation" && purpose !== "public_display") ||
      (verification !== "school_confirmed" && verification !== "staff_verified")
    ) {
      return { ok: false, error: "invalid_input" } as const;
    }
    return useCases.recordSchoolGuardianWithdrawal({
      schoolReference,
      registrationId: formText(data, "registrationId"),
      purpose,
      verification,
    });
  });
}
