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
    return readCopyTimeChoice(null);
  }
}

export function useCopyTime(
  userId: string | null,
  tool: CopyTimeTool = 'yesterday'
) {
  const key = copyTimeStorageKey(tool, userId);
  const [choice, setChoice] = useState(() => ({
    key,
    ...readChoice(key),
  }));
  if (choice.key !== key) setChoice({ key, ...readChoice(key) });
  return useMemo(
    () => ({
      enabled: choice.enabled,
      skipPrompt: choice.skipPrompt,
      change: (enabled: boolean, skipPrompt = choice.skipPrompt) => {
        setChoice({ key, enabled, skipPrompt });
        try {
          localStorage.setItem(key, storeCopyTimeChoice(enabled, skipPrompt));
        } catch {
          /* Keep the choice for this visit when storage is unavailable. */
        }
      },
    }),
    [choice.enabled, choice.skipPrompt, key]
  );
}
