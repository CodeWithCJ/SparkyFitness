import type { TFunction } from 'i18next';
import type { ChatWriteMode } from '@workspace/shared';

export function chatWriteModeLabel(t: TFunction, mode: ChatWriteMode): string {
  switch (mode) {
    case 'always_allow':
      return t('aiSettings.chatWrite.modes.always_allow', {
        defaultValue: 'Always allow',
      });
    case 'ask_for_edit_delete':
      return t('aiSettings.chatWrite.modes.ask_for_edit_delete', {
        defaultValue: 'Ask before replacing or deleting',
      });
    case 'always_ask':
      return t('aiSettings.chatWrite.modes.always_ask', {
        defaultValue: 'Ask before every change',
      });
    case 'read_only':
      return t('aiSettings.chatWrite.modes.read_only', {
        defaultValue: 'Read only',
      });
  }
}

export function chatWriteModeHint(t: TFunction, mode: ChatWriteMode): string {
  switch (mode) {
    case 'always_allow':
      return t('aiSettings.chatWrite.hints.always_allow', {
        defaultValue:
          'Sparky adds, changes and deletes right away, without asking.',
      });
    case 'ask_for_edit_delete':
      return t('aiSettings.chatWrite.hints.ask_for_edit_delete', {
        defaultValue:
          'New food, water and workouts save right away. Changing or deleting something you already have waits for your Allow.',
      });
    case 'always_ask':
      return t('aiSettings.chatWrite.hints.always_ask', {
        defaultValue:
          'Every change waits for your Allow, including new food and water.',
      });
    case 'read_only':
      return t('aiSettings.chatWrite.hints.read_only', {
        defaultValue: 'Sparky can look at your data and answer questions.',
      });
  }
}

export function chatWriteModeLimit(t: TFunction, mode: ChatWriteMode): string {
  switch (mode) {
    case 'always_allow':
      return t('aiSettings.chatWrite.limits.always_allow', {
        defaultValue:
          "No Allow or Deny step for your data, and no undo button. It still asks before changing a family member's data you didn't name, or after reading the web or an outside tool.",
      });
    case 'ask_for_edit_delete':
      return t('aiSettings.chatWrite.limits.ask_for_edit_delete', {
        defaultValue:
          "Doesn't ask before adding. Habit ticks, favorites and workout ratings also save without asking.",
      });
    case 'always_ask':
      return t('aiSettings.chatWrite.limits.always_ask', {
        defaultValue: "Doesn't ask just to read your data or answer questions.",
      });
    case 'read_only':
      return t('aiSettings.chatWrite.limits.read_only', {
        defaultValue:
          "Can't add, change or delete anything. Buttons you tap yourself still work.",
      });
  }
}
