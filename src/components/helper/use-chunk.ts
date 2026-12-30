import { useEffect, useState, type ComponentType } from "react";

/**
 * A part of the helper, fetched when it is first needed. Not React.lazy: a
 * lost connection should leave the page as it is, not show its error page.
 * `failed` lasts until it is needed again. Pass `load` from module scope.
 */
export function useChunk<Props>(
  load: () => Promise<{ default: ComponentType<Props> }>,
  needed: boolean
): { Part: ComponentType<Props> | null; failed: boolean } {
  const [Part, setPart] = useState<ComponentType<Props> | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!needed || Part) return;
    let current = true;
    load().then(
      (part) => {
        if (current) setPart(() => part.default);
      },
      () => {
        if (current) setFailed(true);
      }
    );
    return () => {
      current = false;
      setFailed(false);
    };
  }, [load, needed, Part]);
  return { Part, failed };
}
