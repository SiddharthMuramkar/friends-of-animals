import { adminCompetitionResultsPath } from "@/lib/app-routes";
import {
  isPrizeFulfillmentStatus,
  type PrizeFulfillmentStatus,
} from "@/server/modules/results/domain/prize-fulfillment";

export function parsePrizeStatusFilter(
  value: string | string[] | undefined
): PrizeFulfillmentStatus | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw || !isPrizeFulfillmentStatus(raw)) return undefined;
  return raw;
}

export function resultsFilterHref(
  competitionId: string,
  prizeStatus?: PrizeFulfillmentStatus,
  done?: string
): string {
  const base = adminCompetitionResultsPath(competitionId);
  const params = new URLSearchParams();
  if (done) params.set("done", done);
  if (prizeStatus) params.set("prizeStatus", prizeStatus);
  const query = params.toString();
  return query ? `${base}?${query}` : base;
}
