import { z } from "zod";

import type { RequestMeta } from "../actor";
import { IdentityUnavailableError } from "../ports/identity-provider";
import type { UseCaseContext } from "../use-cases";
import { SIGN_IN_CODE } from "./settings";

export const codeInput = z
  .string()
  .trim()
  .regex(new RegExp(`^\\d{${SIGN_IN_CODE.length}}$`));

export const nameInput = z.string().trim().min(1).max(100);

/** The visitor's request details; authorize() has ruled out other actors. */
export function visitorMeta(ctx: UseCaseContext): RequestMeta {
  if (ctx.actor.kind !== "visitor") throw new Error("unreachable");
  return ctx.actor.meta;
}

export function reportIdentityUnavailable(
  ctx: Pick<UseCaseContext, "errors">,
  where: string
): void {
  ctx.errors.report(new IdentityUnavailableError(), { where });
}
