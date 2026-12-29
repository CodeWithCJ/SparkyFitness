import { useCallback, useState } from 'react';

type Values = Record<string, string>;

interface Draft {
  value: string;
  /** The stored value the person was editing. */
  base: string;
}

type Drafts = Record<string, Draft>;

const NO_DRAFTS: Drafts = {};

/**
 * Stored field values with the person's unsaved edits over them, kept per day.
 * Only edited fields are held, and an edit is dropped once its stored value
 * changes (a save, a scan, a sync), so Save never writes an old value back.
 */
export function useFieldDrafts(
  stored: Values,
  day: string,
  isLoaded: boolean
): [Values, (next: React.SetStateAction<Values>) => void] {
  const [byDay, setByDay] = useState<Record<string, Drafts>>({});
  const drafts = byDay[day] ?? NO_DRAFTS;

  // While the day is loading, its stored values are not known yet.
  const outdated = isLoaded
    ? Object.keys(drafts).filter(
        (key) => (stored[key] ?? '') !== drafts[key]?.base
      )
    : [];
  if (outdated.length > 0) {
    const kept = { ...drafts };
    for (const key of outdated) delete kept[key];
    setByDay((prev) => ({ ...prev, [day]: kept }));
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
          else if (value !== (stored[key] ?? '')) {
            edited[key] = { value, base: stored[key] ?? '' };
          }
        }
        return { ...prev, [day]: edited };
      });
    },
    [day, merge, stored]
  );

  return [merge(drafts), setValues];
}
