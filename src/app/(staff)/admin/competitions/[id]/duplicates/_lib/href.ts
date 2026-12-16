// Links to a competition's possible duplicate registrations report.

export function duplicatesHref(competitionId: string): string {
  return `/admin/competitions/${encodeURIComponent(competitionId)}/duplicates`;
}
