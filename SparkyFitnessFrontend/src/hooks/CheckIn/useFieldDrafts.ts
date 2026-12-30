import { useCallback, useState } from 'react';

type Values = Record<string, string>;

interface Draft {
  value: string;
  /** The stored value the person was editing; null while the day loads. */
  base: string | null;
  /** The value last sent to be saved. */
  sent?: string;
}

type Drafts = Record<string, Draft>;

const NO_DRAFTS: Drafts = {};

/** "30.50" is stored as "30.5". */
const isSame = (a: string, b: string) =>
  a === b || (a !== '' && b !== '' && Number(a) === Number(b));

/**
 * The draft after its field's stored value was read, or null once it is over:
 * the value changed under it (a save, a scan, a sync). An edit made while the
 * earlier value was being saved carries on from the saved one.
 */
function reconcile(draft: Draft, stored: string): Draft | null {
  if (draft.base === null) return { ...draft, base: stored };
  if (stored === draft.base) return draft;
  const isNewerEdit =
    draft.sent !== undefined &&
    isSame(stored, draft.sent) &&
    !isSame(draft.value, draft.sent);
  return isNewerEdit ? { value: draft.value, base: stored } : null;
}

/**
 * Stored field values with the person's unsaved edits over them, kept per day.
 * Only edited fields are held, so Save never writes an old value back. Call
 * `markSent` as a save starts, and `dropSent` for a field whose save will not
 * show as a new stored value.
 */
export function useFieldDrafts(
  stored: Values,
  day: string,
  isLoaded: boolean
): [
  Values,
  (next: React.SetStateAction<Values>) => void,
  () => void,
  (key: string) => void,
] {
  const [byDay, setByDay] = useState<Record<string, Drafts>>({});
  const drafts = byDay[day] ?? NO_DRAFTS;

  // While the day is loading, its stored values are not known yet.
  if (isLoaded) {
    let isOutdated = false;
    const kept: Drafts = {};
    for (const [key, draft] of Object.entries(drafts)) {
      const next = reconcile(draft, stored[key] ?? '');
      if (next) kept[key] = next;
      if (next !== draft) isOutdated = true;
    }
    if (isOutdated) setByDay((prev) => ({ ...prev, [day]: kept }));
  }

  const merge = useCallback(
    (from: Drafts): Values => {
      const values = { ...stored };
      for (const [key, draft] of Object.entries(from)) {
        values[key] = draft.value;
      }
      return values;
    },
    [stored]
  );

  const setValues = useCallback(
    (next: React.SetStateAction<Values>) => {
      setByDay((prev) => {
        const current = prev[day] ?? NO_DRAFTS;
        const values = typeof next === 'function' ? next(merge(current)) : next;
        const edited: Drafts = {};
        for (const [key, value] of Object.entries(values)) {
          const earlier = current[key];
          if (earlier?.value === value) edited[key] = earlier;
          else if (earlier?.sent !== undefined) {
            // Typing the stored value back is an edit while a save is out.
            edited[key] = { ...earlier, value };
          } else if (!isLoaded) edited[key] = { value, base: null };
          else if (value !== (stored[key] ?? '')) {
            edited[key] = { value, base: stored[key] ?? '' };
          }
        }
        return { ...prev, [day]: edited };
      });
    },
    [day, isLoaded, merge, stored]
  );

  const markSent = useCallback(() => {
    setByDay((prev) => ({
      ...prev,
      [day]: Object.fromEntries(
        Object.entries(prev[day] ?? NO_DRAFTS).map(([key, draft]) => [
          key,
          { ...draft, sent: draft.value },
        ])
      ),
    }));
  }, [day]);

  // An edit made since the save started is kept.
  const dropSent = useCallback(
    (key: string) => {
      setByDay((prev) => {
        const draft = prev[day]?.[key];
        if (!draft || draft.value !== draft.sent) return prev;
        const kept = { ...prev[day] };
        delete kept[key];
        return { ...prev, [day]: kept };
      });
    },
    [day]
  );

  return [merge(drafts), setValues, markSent, dropSent];
}
