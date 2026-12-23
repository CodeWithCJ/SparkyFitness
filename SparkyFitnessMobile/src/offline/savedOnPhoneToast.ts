import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import Toast from 'react-native-toast-message';
import { queuedCount } from './wellnessQueue';

/**
 * Says a health log was kept on the phone, when the save that started at
 * `before` (`queuedCount()`) queued it. Answers whether it did.
 */
export function toastIfKeptOnPhone(before: number, t: TFunction): boolean {
  if (queuedCount() === before) return false;
  Toast.show({
    type: 'success',
    text1: t('offline.savedTitle', { defaultValue: 'Saved on this phone' }),
    text2: t('offline.savedMessage', {
      defaultValue: 'It uploads when the server can be reached.',
    }),
  });
  return true;
}

/** Mutation options that say a save was kept on the phone. */
export function useKeptOnPhone() {
  const { t } = useTranslation();
  return {
    onMutate: () => ({ queuedBefore: queuedCount() }),
    onSuccess: (context: { queuedBefore: number } | undefined) => {
      if (context) toastIfKeptOnPhone(context.queuedBefore, t);
    },
  };
}
