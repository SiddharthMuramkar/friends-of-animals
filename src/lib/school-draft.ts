// What someone has typed into the school registration form, kept in this tab
// until it is sent: a teacher called away, or signed out while looking for
// the principal's number, finds it again. It is about the school and the
// adults who speak for it. Never keep anything about a child this way.
//
// Session storage, so it goes with the tab; signing out clears it, and
// another account finds nothing (`owner`).

const KEY = "foa.school-form";

export type SchoolDraft = Record<string, string>;

// Storage can be switched off or full: the form works without it.
function storage<T>(use: (store: Storage) => T): T | null {
  try {
    return use(window.sessionStorage);
  } catch {
    return null;
  }
}

export function saveSchoolDraft(owner: string, values: SchoolDraft): void {
  storage((store) => store.setItem(KEY, JSON.stringify({ owner, values })));
}

/** What `owner` typed before, or null. Someone else's is removed. */
export function readSchoolDraft(owner: string): SchoolDraft | null {
  const draft = storage((store) => {
    const saved: unknown = JSON.parse(store.getItem(KEY) ?? "null");
    return saved as { owner?: unknown; values?: SchoolDraft } | null;
  });
  if (draft?.owner === owner && draft.values) return draft.values;
  clearSchoolDraft();
  return null;
}

export function clearSchoolDraft(): void {
  storage((store) => store.removeItem(KEY));
}
