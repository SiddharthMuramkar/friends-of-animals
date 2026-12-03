import "server-only";

import type { AppEnv } from "@/lib/site";
import type { IdentityProvider } from "./identity-provider";
import {
  workosIdentityProvider,
  type WorkosWebsiteConfig,
} from "./identity-provider-workos";

export type WorkosVariables = {
  WORKOS_API_KEY?: string | undefined;
  WORKOS_CLIENT_ID?: string | undefined;
  WORKOS_COOKIE_PASSWORD?: string | undefined;
};

/** A partial configuration must never make the deployed UI offer sign-in. */
export function websiteWorkosConfig(
  env: WorkosVariables
): WorkosWebsiteConfig | null {
  const {
    WORKOS_API_KEY: apiKey,
    WORKOS_CLIENT_ID: clientId,
    WORKOS_COOKIE_PASSWORD: cookiePassword,
  } = env;
  if (
    !apiKey?.trim() ||
    !clientId?.trim() ||
    !cookiePassword?.trim() ||
    cookiePassword.length < 32
  )
    return null;
  return { apiKey: apiKey.trim(), clientId: clientId.trim(), cookiePassword };
}

export function identityProviderFor({
  appEnv,
  workos,
  fake,
}: {
  appEnv: AppEnv;
  workos: WorkosWebsiteConfig | null;
  fake: () => IdentityProvider;
}): IdentityProvider | null {
  if (appEnv === "production") {
    return workos ? workosIdentityProvider(workos) : null;
  }
  return fake();
}
