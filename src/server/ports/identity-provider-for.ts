import "server-only";

import { productionSiteOrigin } from "@/lib/canonical-site";
import type { AppEnv } from "@/lib/site";
import type { IdentityProvider } from "./identity-provider";
import {
  workosIdentityProvider,
  type WorkosWebsiteConfig,
} from "./identity-provider-workos";
import {
  isWorkosRehearsal,
  workosApiKeyFor,
  workosStagingRecipients,
  type WorkosEnvironment,
} from "./workos-environment";

export type WorkosVariables = WorkosEnvironment & {
  APP_URL?: string | undefined;
  WORKOS_STAGING_RECIPIENTS?: string | undefined;
  WORKOS_CLIENT_ID?: string | undefined;
  WORKOS_COOKIE_PASSWORD?: string | undefined;
};

/** A partial configuration must never make the deployed UI offer sign-in. */
export function websiteWorkosConfig(
  env: WorkosVariables
): WorkosWebsiteConfig | null {
  const apiKey = workosApiKeyFor(env);
  const { WORKOS_CLIENT_ID: clientId, WORKOS_COOKIE_PASSWORD: cookiePassword } =
    env;
  if (
    !productionSiteOrigin(env.APP_URL) ||
    !apiKey ||
    !clientId?.trim() ||
    !cookiePassword?.trim() ||
    cookiePassword.length < 32
  )
    return null;
  const config = { apiKey, clientId: clientId.trim(), cookiePassword };
  if (!isWorkosRehearsal(env)) {
    return env.WORKOS_STAGING_RECIPIENTS === undefined ? config : null;
  }
  const rehearsalRecipients = workosStagingRecipients(
    env.WORKOS_STAGING_RECIPIENTS
  );
  return rehearsalRecipients ? { ...config, rehearsalRecipients } : null;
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
