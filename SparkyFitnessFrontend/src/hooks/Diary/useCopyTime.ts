import {
  type CopyTimeTool,
  copyTimeStorageKey,
  readCopyTimeChoice,
  storeCopyTimeChoice,
} from '@workspace/shared';
import { useMemo, useState } from 'react';

function readChoice(key: string) {
  try {
    return readCopyTimeChoice(localStorage.getItem(key));
  } catch {
    return null;
  }
}

export function useCopyTime(
  userId: string | null,
  tool: CopyTimeTool = 'yesterday'
) {
  const key = copyTimeStorageKey(tool, userId);
  const [choice, setChoice] = useState(() => ({
    key,
    value: readChoice(key),
  }));
  if (choice.key !== key) setChoice({ key, value: readChoice(key) });
  return useMemo(
    () => ({
      enabled: choice.value?.enabled ?? false,
      skipPrompt: choice.value?.skipPrompt ?? false,
      retry:
        choice.value === null
          ? () => setChoice({ key, value: readChoice(key) })
          : undefined,
      change: (
        enabled: boolean,
        skipPrompt = choice.value?.skipPrompt ?? false
      ) => {
        if (!choice.value) return;
        setChoice({ key, value: { enabled, skipPrompt } });
        try {
          localStorage.setItem(key, storeCopyTimeChoice(enabled, skipPrompt));
        } catch {
          /* Keep the choice for this visit when storage is unavailable. */
        }
      },
    }),
    [choice.value, key]
  );
}
