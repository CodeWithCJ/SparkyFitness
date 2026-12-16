export type CopyTimeTool = 'date' | 'yesterday';

// Keep the existing key for the shortcut so previously saved prompts survive.
export function copyTimeStorageKey(
  tool: CopyTimeTool,
  accountId: string | null | undefined
): string {
  const prefix =
    tool === 'date'
      ? 'diary.copyToDateAtCurrentTime.'
      : 'diary.copyAtCurrentTime.';
  return prefix + accountId;
}

// The first version stored just the toggle as 'true' or 'false'.
export function readCopyTimeChoice(value: string | null) {
  return {
    enabled: value === 'true' || value === 'always-now',
    skipPrompt: value === 'always-now' || value === 'always-original',
  };
}

export function storeCopyTimeChoice(enabled: boolean, skipPrompt: boolean) {
  if (!skipPrompt) return String(enabled);
  return enabled ? 'always-now' : 'always-original';
}
