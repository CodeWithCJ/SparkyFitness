import { useTranslation } from 'react-i18next';
import { Modal, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import {
  JOURNAL_PHOTO_PATH_PREFIX,
  journalEntryPhotoIds,
  type JournalEntryResponse,
} from '@workspace/shared';
import FullScreenModalBody from '../FullScreenModalBody';
import SafeImage from '../SafeImage';
import { JournalMarkdown } from './JournalMarkdown';
import { JournalYourDay } from './JournalYourDay';
import {
  formatTime12,
  journalCategoryLabel,
  longDateLabel,
} from './journalConfig';
import { useAuthedImageSource } from '../../hooks/useAuthedImageSource';

interface JournalViewModalProps {
  entry: JournalEntryResponse | null;
  onClose: () => void;
  onEdit: (entry: JournalEntryResponse) => void;
  onDelete: (entry: JournalEntryResponse) => void;
  onTag: (tag: string) => void;
}

export function JournalViewModal({
  entry,
  onClose,
  onEdit,
  onDelete,
  onTag,
}: JournalViewModalProps) {
  const { t } = useTranslation();
  const { getPhotoSource } = useAuthedImageSource(JOURNAL_PHOTO_PATH_PREFIX);
  if (!entry) return null;
  const referenced = new Set(journalEntryPhotoIds(entry.entry_text));
  const extraPhotos = entry.photos.filter((photo) => !referenced.has(photo.id));

  return (
    <Modal
      visible={Boolean(entry)}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <FullScreenModalBody>
        <View className="flex-row items-center justify-between border-b border-border-subtle px-4 py-3">
          <Text className="text-xs text-text-muted">
            {journalCategoryLabel(t, entry.category)}
            {entry.is_draft
              ? ` · ${t('journal.draft', { defaultValue: 'Draft' })}`
              : ''}
          </Text>
          <TouchableOpacity
            accessibilityRole="button"
            onPress={onClose}
            hitSlop={8}
          >
            <Text className="text-base font-medium text-accent-primary">
              {t('journal.close', { defaultValue: 'Close' })}
            </Text>
          </TouchableOpacity>
        </View>

        <ScrollView
          className="flex-1"
          contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
        >
          <Text className="text-2xl font-bold text-text-primary">
            {entry.title.trim() ||
              t('journal.untitled', { defaultValue: 'Untitled entry' })}
          </Text>
          <Text className="mt-1 text-sm text-text-muted">
            {longDateLabel(entry.entry_date)} · {formatTime12(entry.entry_time)}
          </Text>

          <View className="mt-4">
            {entry.entry_text.trim() ? (
              <JournalMarkdown text={entry.entry_text} photos={entry.photos} />
            ) : (
              <Text className="text-sm text-text-muted">
                {t('journal.editor.nothingWritten', {
                  defaultValue: 'Nothing written yet.',
                })}
              </Text>
            )}
          </View>

          {extraPhotos.length > 0 && (
            <View className="mt-4 gap-3">
              {extraPhotos.map((photo) => {
                const source = getPhotoSource(photo.id);
                if (!source) return null;
                return (
                  <SafeImage
                    key={photo.id}
                    source={source}
                    style={{ width: '100%', height: 220, borderRadius: 8 }}
                    contentFit="contain"
                  />
                );
              })}
            </View>
          )}

          {entry.tags.length > 0 && (
            <View className="mt-4 flex-row flex-wrap gap-1.5">
              {entry.tags.map((tag) => (
                <TouchableOpacity
                  key={tag}
                  accessibilityRole="button"
                  onPress={() => onTag(tag)}
                  className="rounded-full bg-raised px-2.5 py-1"
                >
                  <Text className="text-xs font-medium text-text-primary">
                    {tag}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          )}

          <View className="mt-5">
            <JournalYourDay entry={entry} />
          </View>
        </ScrollView>

        <View className="flex-row gap-2 border-t border-border-subtle px-4 py-3">
          <TouchableOpacity
            accessibilityRole="button"
            onPress={() => onEdit(entry)}
            className="flex-1 items-center rounded-lg border border-border-subtle py-3"
          >
            <Text className="text-sm font-medium text-text-primary">
              {t('journal.editEntry', { defaultValue: 'Edit entry' })}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityRole="button"
            onPress={() => onDelete(entry)}
            className="flex-1 items-center rounded-lg border border-red-500/40 py-3"
          >
            <Text className="text-sm font-medium text-red-500">
              {t('journal.delete', { defaultValue: 'Delete' })}
            </Text>
          </TouchableOpacity>
        </View>
      </FullScreenModalBody>
    </Modal>
  );
}
