import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import {
  JOURNAL_PHOTO_PATH_PREFIX,
  journalPhotoIdFromSrc,
  type JournalPhotoResponse,
} from '@workspace/shared';
import MarkdownMessage from '../chat/MarkdownMessage';
import SafeImage from '../SafeImage';
import { useAuthedImageSource } from '../../hooks/useAuthedImageSource';

const JOURNAL_IMAGE_RE = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

type JournalSegment =
  | { kind: 'text'; value: string }
  | { kind: 'image'; photoId: string; alt: string };

function splitJournalMarkdown(
  markdown: string,
  photoIds: ReadonlySet<string>
): JournalSegment[] {
  const segments: JournalSegment[] = [];
  let cursor = 0;
  const pushText = (value: string) => {
    if (value.trim()) segments.push({ kind: 'text', value });
  };
  for (const match of markdown.matchAll(JOURNAL_IMAGE_RE)) {
    const [full, alt, target] = match;
    const photoId = journalPhotoIdFromSrc(target);
    if (!photoId || !photoIds.has(photoId)) continue;
    const index = match.index ?? 0;
    pushText(markdown.slice(cursor, index));
    segments.push({ kind: 'image', photoId, alt: alt ?? '' });
    cursor = index + full.length;
  }
  pushText(markdown.slice(cursor));
  return segments;
}

/**
 * Renders a journal entry: Markdown text through the native renderer, and the
 * entry's own stored pictures as authenticated RN images (same-origin auth
 * headers, never a bare public URL).
 */
export function JournalMarkdown({
  text,
  photos,
}: {
  text: string;
  photos: JournalPhotoResponse[];
}) {
  const { t } = useTranslation();
  const { getPhotoSource } = useAuthedImageSource(JOURNAL_PHOTO_PATH_PREFIX);
  const photoIds = useMemo(
    () => new Set(photos.map((photo) => photo.id)),
    [photos]
  );
  const segments = useMemo(
    () => splitJournalMarkdown(text, photoIds),
    [text, photoIds]
  );

  if (segments.length === 0) return null;

  return (
    <View className="gap-2">
      {segments.map((segment, index) => {
        if (segment.kind === 'text') {
          return (
            <MarkdownMessage
              key={`text-${index}`}
              text={segment.value}
              streaming={false}
            />
          );
        }
        const photo = photos.find((item) => item.id === segment.photoId);
        const source = getPhotoSource(segment.photoId);
        if (!source) {
          return (
            <Text
              key={`missing-${index}`}
              className="text-sm italic text-text-muted"
            >
              {t('journal.photoUnavailable', {
                defaultValue: 'Picture unavailable',
              })}
            </Text>
          );
        }
        return (
          <View key={`image-${index}`} className="my-1">
            <SafeImage
              source={source}
              style={{ width: '100%', height: 220, borderRadius: 8 }}
              contentFit="contain"
              fallback={
                <Text className="text-sm italic text-text-muted">
                  {t('journal.photoUnavailable', {
                    defaultValue: 'Picture unavailable',
                  })}
                </Text>
              }
            />
            {photo?.width && photo.height && (
              <Text className="mt-1 text-xs text-text-muted">
                {t('journal.pictureAlt', { defaultValue: 'Journal picture' })}
              </Text>
            )}
          </View>
        );
      })}
    </View>
  );
}
