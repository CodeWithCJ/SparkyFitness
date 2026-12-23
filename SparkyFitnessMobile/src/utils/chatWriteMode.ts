import type { TFunction } from 'i18next';
import type { ChatWriteMode } from '@workspace/shared';

export function chatWriteModeLabel(t: TFunction, mode: ChatWriteMode): string {
  switch (mode) {
    case 'auto':
      return t('aiSettings.chatWrite.modes.auto', {
        defaultValue: 'Ask before replacing or deleting',
      });
    case 'ask':
      return t('aiSettings.chatWrite.modes.ask', {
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
    case 'auto':
      return t('aiSettings.chatWrite.hints.auto', {
        defaultValue:
          'New entries save right away. Sparky asks before it changes or deletes something you already have.',
      });
    case 'ask':
      return t('aiSettings.chatWrite.hints.ask', {
        defaultValue:
          'Sparky also asks before adding anything new, such as food or water.',
      });
    case 'read_only':
      return t('aiSettings.chatWrite.hints.read_only', {
        defaultValue:
          "Sparky can look at your data and answer questions, but can't change anything.",
      });
  }
}
