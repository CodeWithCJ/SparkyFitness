import { useMemo, useState } from 'react';

function readChoice(key: string) {
  try {
    return localStorage.getItem(key) === 'true';
  } catch {
    return false;
  }
}

export function useCopyTime(userId: string | null) {
  const key = 'diary.copyAtCurrentTime.' + userId;
  const [choice, setChoice] = useState(() => ({
    key,
    enabled: readChoice(key),
  }));
  if (choice.key !== key) setChoice({ key, enabled: readChoice(key) });
  return useMemo(
    () => ({
      enabled: choice.enabled,
      change: (enabled: boolean) => {
        setChoice({ key, enabled });
        try {
          localStorage.setItem(key, String(enabled));
        } catch {
          /* Keep the choice for this visit when storage is unavailable. */
        }
      },
    }),
    [choice.enabled, key]
  );
}
