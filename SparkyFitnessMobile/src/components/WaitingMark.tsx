import { Text } from 'react-native';
import { useTranslation } from 'react-i18next';
import { isPendingEntryId } from '../offline/foodEntryHandOver';

/** Says a log is still only on this phone; nothing for a stored one. */
export default function WaitingMark({ id }: { id: string }) {
  const { t } = useTranslation();
  if (!isPendingEntryId(id)) return null;
  return (
    <Text className="text-xs text-text-muted">
      {t('offline.status.pending', { defaultValue: 'Waiting to upload' })}
    </Text>
  );
}
