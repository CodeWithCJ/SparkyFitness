import { Text } from 'react-native';
import { useTranslation } from 'react-i18next';
import { isPendingEntryId } from '../offline/foodEntryHandOver';

/**
 * Says a log, or a change to it, is still only on this phone; nothing for one
 * the server has as shown.
 */
export default function WaitingMark({ entry }: { entry: { id: string } }) {
  const { t } = useTranslation();
  const { waiting_upload: changed } = entry as { waiting_upload?: boolean };
  if (!changed && !isPendingEntryId(entry.id)) return null;
  return (
    <Text className="text-xs text-text-muted">
      {t('offline.status.pending', { defaultValue: 'Waiting to upload' })}
    </Text>
  );
}
