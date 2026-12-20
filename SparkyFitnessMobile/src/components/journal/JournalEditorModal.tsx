import { useMemo, useRef, useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  FlatList,
  Image,
  Modal,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  type TextInputSelectionChangeEvent,
  type TextInputInstance,
} from 'react-native';
import {
  JOURNAL_CATEGORY_MAX_LENGTH,
  JOURNAL_ENTRY_TEXT_MAX_LENGTH,
  JOURNAL_ENTRY_TITLE_MAX_LENGTH,
  JOURNAL_MAX_PHOTOS,
  JOURNAL_MAX_TAGS,
  JOURNAL_TAG_MAX_LENGTH,
  NOTE_TOOLBAR_ACTIONS,
  applyToolbarAction,
  journalEntryPhotoIds,
  journalPhotoPath,
  journalWordCount,
  type JournalCategory,
  type JournalEntryResponse,
  type JournalPhotoResponse,
} from '@workspace/shared';
import FormInput from '../FormInput';
import FullScreenModalBody from '../FullScreenModalBody';
import { JournalMarkdown } from './JournalMarkdown';
import { JournalYourDay } from './JournalYourDay';
import { JournalPromptsModal } from './JournalPromptsModal';
import {
  JOURNAL_CATEGORIES_ORDER,
  effectiveJournalPrompts,
  isValidDayString,
  isValidTimeString,
  journalCategoryLabel,
  journalDefaultPrompts,
  resolveJournalCategoryInput,
} from './journalConfig';
import {
  useCreateJournalEntry,
  useDeleteJournalPhoto,
  useJournalPrompts,
  useUpdateJournalEntry,
  useUploadJournalPhoto,
} from '../../hooks/useJournal';
import {
  pickImageFromCamera,
  pickImagesFromLibrary,
} from '../../utils/pickImage';

export interface JournalEditorInitial {
  id?: string;
  entry_date: string;
  entry_time: string;
  category: JournalCategory;
  title: string;
  entry_text: string;
  tags: string[];
  is_draft: boolean;
  photos: JournalPhotoResponse[];
}

interface JournalEditorModalProps {
  visible: boolean;
  initial: JournalEditorInitial;
  onClose: () => void;
  onSaved: (entry: JournalEntryResponse) => void;
}

type JournalToolbarId =
  | 'bold'
  | 'italic'
  | 'strikethrough'
  | 'heading'
  | 'bulletList'
  | 'numberedList'
  | 'taskList'
  | 'quote';

const TOOLBAR_IDS: readonly JournalToolbarId[] = [
  'bold',
  'italic',
  'strikethrough',
  'heading',
  'bulletList',
  'numberedList',
  'taskList',
  'quote',
];

const TOOLBAR_GLYPHS: Record<JournalToolbarId, string> = {
  bold: 'B',
  italic: 'I',
  strikethrough: 'S',
  heading: 'H',
  bulletList: '•',
  numberedList: '1.',
  taskList: '☐',
  quote: '❝',
};

function toolbarLabel(t: TFunction, id: JournalToolbarId): string {
  switch (id) {
    case 'bold':
      return t('journal.editor.bold', { defaultValue: 'Bold' });
    case 'italic':
      return t('journal.editor.italic', { defaultValue: 'Italic' });
    case 'strikethrough':
      return t('journal.editor.strikethrough', {
        defaultValue: 'Strikethrough',
      });
    case 'heading':
      return t('journal.editor.heading', { defaultValue: 'Heading' });
    case 'bulletList':
      return t('journal.editor.bulletList', {
        defaultValue: 'Bulleted list',
      });
    case 'numberedList':
      return t('journal.editor.numberedList', {
        defaultValue: 'Numbered list',
      });
    case 'taskList':
      return t('journal.editor.taskList', { defaultValue: 'Checklist' });
    case 'quote':
      return t('journal.editor.quote', { defaultValue: 'Quote' });
  }
}

function readImageSize(
  uri: string
): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    Image.getSize(
      uri,
      (width, height) =>
        resolve(width > 0 && height > 0 ? { width, height } : null),
      () => resolve(null)
    );
  });
}

export function JournalEditorModal({
  visible,
  initial,
  onClose,
  onSaved,
}: JournalEditorModalProps) {
  const { t } = useTranslation();
  const [title, setTitle] = useState(initial.title);
  const [categoryInput, setCategoryInput] = useState(() =>
    journalCategoryLabel(t, initial.category)
  );
  const [promptsOpen, setPromptsOpen] = useState(false);
  const [date, setDate] = useState(initial.entry_date);
  const [time, setTime] = useState(initial.entry_time);
  const [tags, setTags] = useState<string[]>(initial.tags);
  const [tagInput, setTagInput] = useState('');
  const [content, setContent] = useState(initial.entry_text);
  const contentRef = useRef(initial.entry_text);
  const [photos, setPhotos] = useState<JournalPhotoResponse[]>(initial.photos);
  const photosRef = useRef<JournalPhotoResponse[]>(initial.photos);
  const allPhotosRef = useRef<Map<string, JournalPhotoResponse>>(
    new Map(initial.photos.map((photo) => [photo.id, photo]))
  );
  const uploadedPhotoIdsRef = useRef<Set<string>>(new Set());
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const dirtyRef = useRef(false);
  const inputRef = useRef<TextInputInstance>(null);
  const selectionRef = useRef({
    start: initial.entry_text.length,
    end: initial.entry_text.length,
  });
  const [pendingSelection, setPendingSelection] = useState<{
    start: number;
    end: number;
  } | null>(null);

  const createMutation = useCreateJournalEntry();
  const updateMutation = useUpdateJournalEntry();
  const uploadMutation = useUploadJournalPhoto();
  const deletePhotoMutation = useDeleteJournalPhoto();
  const promptsQuery = useJournalPrompts();
  const storedPrompts = promptsQuery.prompts ?? null;
  const defaultPrompts = useMemo(() => journalDefaultPrompts(t), [t]);
  const promptList = effectiveJournalPrompts(t, storedPrompts);
  const editingId = initial.id ?? null;
  const resolvedCategory = resolveJournalCategoryInput(categoryInput, t);

  const setContentText = (next: string) => {
    contentRef.current = next;
    setContent(next);
    dirtyRef.current = true;
  };

  const appendText = (snippet: string) => {
    const base = contentRef.current.trim();
    const next = base ? `${base}\n\n${snippet}` : snippet;
    setContentText(next);
    setPreview(false);
  };

  const runToolbarAction = (id: JournalToolbarId) => {
    const { start, end } = selectionRef.current;
    const result = applyToolbarAction(
      NOTE_TOOLBAR_ACTIONS[id],
      contentRef.current,
      start,
      end
    );
    if (result.text.length > JOURNAL_ENTRY_TEXT_MAX_LENGTH) return;
    setContentText(result.text);
    selectionRef.current = {
      start: result.selectionStart,
      end: result.selectionEnd,
    };
    setPendingSelection({
      start: result.selectionStart,
      end: result.selectionEnd,
    });
    inputRef.current?.focus();
  };

  const addTag = () => {
    const next = tagInput.trim();
    if (!next || tags.includes(next)) {
      setTagInput('');
      return;
    }
    if (next.length > JOURNAL_TAG_MAX_LENGTH) {
      setError(
        t('journal.tagTooLong', {
          defaultValue: 'Tags can have up to {{max}} characters.',
          max: JOURNAL_TAG_MAX_LENGTH,
        })
      );
      return;
    }
    if (tags.length >= JOURNAL_MAX_TAGS) {
      setError(
        t('journal.tooManyTags', {
          defaultValue: 'An entry can have up to {{max}} tags.',
          max: JOURNAL_MAX_TAGS,
        })
      );
      return;
    }
    setTags([...tags, next]);
    setTagInput('');
    setError('');
    dirtyRef.current = true;
  };

  const removeTag = (tag: string) => {
    setTags((current) => current.filter((item) => item !== tag));
    dirtyRef.current = true;
  };

  const discardUploadedPhotos = async () => {
    const ids = [...uploadedPhotoIdsRef.current];
    uploadedPhotoIdsRef.current.clear();
    await Promise.allSettled(
      ids.map((id) => deletePhotoMutation.mutateAsync(id))
    );
  };

  const requestClose = () => {
    if (saving) return;
    if (!dirtyRef.current) {
      onClose();
      return;
    }
    Alert.alert(
      t('journal.discardTitle', { defaultValue: 'Discard changes?' }),
      t('journal.discardConfirm', {
        defaultValue: 'Close this entry? Your unsaved changes will be lost.',
      }),
      [
        {
          text: t('journal.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('journal.discard', { defaultValue: 'Discard' }),
          style: 'destructive',
          onPress: () => {
            void discardUploadedPhotos();
            onClose();
          },
        },
      ]
    );
  };

  const uploadUris = async (uris: string[]) => {
    if (uploading) return;
    const room = Math.max(0, JOURNAL_MAX_PHOTOS - photosRef.current.length);
    if (uris.length > room) {
      setError(
        t('journal.maxPhotos', {
          defaultValue: 'An entry can hold up to {{max}} pictures.',
          max: JOURNAL_MAX_PHOTOS,
        })
      );
    }
    const allowed = uris.slice(0, room);
    if (allowed.length === 0) return;
    setUploading(true);
    try {
      for (const uri of allowed) {
        try {
          const size = await readImageSize(uri);
          const photo = await uploadMutation.mutateAsync({
            uri,
            width: size?.width ?? null,
            height: size?.height ?? null,
          });
          allPhotosRef.current.set(photo.id, photo);
          uploadedPhotoIdsRef.current.add(photo.id);
          photosRef.current = [...photosRef.current, photo];
          setPhotos([...photosRef.current]);
          appendText(`![Picture](${journalPhotoPath(photo.id)})`);
          setError('');
        } catch (uploadError) {
          setError(
            uploadError instanceof Error
              ? uploadError.message
              : t('journal.photoUploadError', {
                  defaultValue: 'Failed to upload the picture.',
                })
          );
        }
      }
    } finally {
      setUploading(false);
    }
  };

  const addPhoto = () => {
    if (photosRef.current.length >= JOURNAL_MAX_PHOTOS) {
      setError(
        t('journal.maxPhotos', {
          defaultValue: 'An entry can hold up to {{max}} pictures.',
          max: JOURNAL_MAX_PHOTOS,
        })
      );
      return;
    }
    const remaining = JOURNAL_MAX_PHOTOS - photosRef.current.length;
    Alert.alert(
      t('journal.editor.addPicture', { defaultValue: 'Add picture' }),
      undefined,
      [
        {
          text: t('journal.editor.photoLibrary', {
            defaultValue: 'Photo library',
          }),
          onPress: () => {
            void pickImagesFromLibrary(remaining).then((picked) => {
              if (picked.length > 0) void uploadUris(picked.map((p) => p.uri));
            });
          },
        },
        {
          text: t('journal.editor.camera', { defaultValue: 'Camera' }),
          onPress: () => {
            void pickImageFromCamera().then((result) => {
              if (result.status === 'ok') void uploadUris([result.image.uri]);
              if (result.status === 'denied') {
                setError(
                  t('journal.editor.cameraDenied', {
                    defaultValue: 'Allow camera access to take a picture.',
                  })
                );
              }
            });
          },
        },
        {
          text: t('journal.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
      ]
    );
  };

  const removePhoto = (photo: JournalPhotoResponse) => {
    const target = journalPhotoPath(photo.id);
    const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const next = contentRef.current
      .replace(new RegExp(`!\\[[^\\]]*\\]\\(${escaped}\\)\\s*`, 'g'), '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    setContentText(next);
    photosRef.current = photosRef.current.filter(
      (item) => item.id !== photo.id
    );
    setPhotos([...photosRef.current]);
  };

  const save = async (isDraft: boolean) => {
    if (saving || uploading) return;
    const entryText = contentRef.current.trim();
    const entryTitle = title.trim();
    if (!entryTitle && !entryText) {
      setError(
        t('journal.editor.emptyError', {
          defaultValue: 'Add a title or some text before saving.',
        })
      );
      return;
    }
    if (entryTitle.length > JOURNAL_ENTRY_TITLE_MAX_LENGTH) {
      setError(
        t('journal.editor.titleTooLong', {
          defaultValue: 'Titles can have up to {{max}} characters.',
          max: JOURNAL_ENTRY_TITLE_MAX_LENGTH,
        })
      );
      return;
    }
    if (entryText.length > JOURNAL_ENTRY_TEXT_MAX_LENGTH) {
      setError(
        t('journal.editor.textTooLong', {
          defaultValue:
            'Entry text is too long. Keep it under {{max}} characters.',
          max: JOURNAL_ENTRY_TEXT_MAX_LENGTH,
        })
      );
      return;
    }
    if (!isValidDayString(date) || !isValidTimeString(time)) {
      setError(
        t('journal.editor.dateError', {
          defaultValue: 'Choose a date and time for this entry.',
        })
      );
      return;
    }

    // Only keep pictures that the entry text still refers to.
    const referenced = new Set(journalEntryPhotoIds(entryText));
    const finalPhotos = photosRef.current
      .filter((photo) => referenced.has(photo.id))
      .map((photo) => {
        const stored = allPhotosRef.current.get(photo.id) ?? photo;
        return {
          id: stored.id,
          width: stored.width ?? null,
          height: stored.height ?? null,
        };
      });

    if (resolvedCategory.length > JOURNAL_CATEGORY_MAX_LENGTH) {
      setError(
        t('journal.editor.typeTooLong', {
          defaultValue: 'Entry types can have up to {{max}} characters.',
          max: JOURNAL_CATEGORY_MAX_LENGTH,
        })
      );
      return;
    }
    const payload = {
      entry_date: date,
      entry_time: time,
      category: resolvedCategory,
      title: entryTitle,
      entry_text: entryText,
      tags,
      is_draft: isDraft,
      photos: finalPhotos,
    };
    setSaving(true);
    setError('');
    try {
      const saved = editingId
        ? await updateMutation.mutateAsync({ id: editingId, patch: payload })
        : await createMutation.mutateAsync(payload);
      const savedIds = new Set(finalPhotos.map((photo) => photo.id));
      const orphanUploads = [...uploadedPhotoIdsRef.current].filter(
        (id) => !savedIds.has(id)
      );
      uploadedPhotoIdsRef.current.clear();
      if (orphanUploads.length > 0) {
        await Promise.allSettled(
          orphanUploads.map((id) => deletePhotoMutation.mutateAsync(id))
        );
      }
      dirtyRef.current = false;
      onSaved(saved);
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : t('journal.saveError', {
              defaultValue: 'Failed to save the journal entry.',
            })
      );
    } finally {
      setSaving(false);
    }
  };

  const words = journalWordCount(content);
  const isEditing = Boolean(editingId);
  const hasUnreferencedPhoto = photos.some(
    (photo) => !content.includes(journalPhotoPath(photo.id))
  );

  return (
    <>
      <Modal
        visible={visible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={requestClose}
      >
        <FullScreenModalBody>
          <View className="flex-row items-center justify-between border-b border-border-subtle px-4 py-3">
            <TouchableOpacity
              accessibilityRole="button"
              onPress={requestClose}
              hitSlop={8}
            >
              <Text className="text-base text-accent-primary">
                {t('journal.cancel', { defaultValue: 'Cancel' })}
              </Text>
            </TouchableOpacity>
            <Text className="text-base font-semibold text-text-primary">
              {isEditing
                ? t('journal.editor.editTitle', {
                    defaultValue: 'Edit your entry',
                  })
                : t('journal.editor.newTitle', {
                    defaultValue: 'New journal entry',
                  })}
            </Text>
            <View style={{ width: 56 }} />
          </View>

          <ScrollView
            className="flex-1"
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
          >
            {error ? (
              <Text
                accessibilityRole="alert"
                className="mb-3 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-500"
              >
                {error}
              </Text>
            ) : null}

            <FormInput
              accessibilityLabel={t('journal.editor.titleLabel', {
                defaultValue: 'Entry title',
              })}
              placeholder={t('journal.editor.titlePlaceholder', {
                defaultValue: 'Give your day a title...',
              })}
              value={title}
              maxLength={JOURNAL_ENTRY_TITLE_MAX_LENGTH}
              onChangeText={(value) => {
                setTitle(value);
                dirtyRef.current = true;
                setError('');
              }}
              className="mb-3 text-lg font-semibold"
            />

            <View className="mb-2 flex-row flex-wrap gap-1.5">
              <TouchableOpacity
                accessibilityRole="button"
                onPress={() => setPreview((current) => !current)}
                className="rounded-full border border-border-subtle px-3 py-1"
              >
                <Text className="text-xs font-medium text-text-primary">
                  {preview
                    ? t('journal.editor.keepWriting', {
                        defaultValue: 'Keep writing',
                      })
                    : t('journal.editor.preview', {
                        defaultValue: 'Preview',
                      })}
                </Text>
              </TouchableOpacity>
              {!preview &&
                TOOLBAR_IDS.map((id) => (
                  <TouchableOpacity
                    key={id}
                    accessibilityRole="button"
                    accessibilityLabel={toolbarLabel(t, id)}
                    onPress={() => runToolbarAction(id)}
                    className="h-8 min-w-8 items-center justify-center rounded-lg border border-border-subtle px-2"
                  >
                    <Text className="text-sm font-semibold text-text-primary">
                      {TOOLBAR_GLYPHS[id]}
                    </Text>
                  </TouchableOpacity>
                ))}
              <TouchableOpacity
                accessibilityRole="button"
                onPress={addPhoto}
                disabled={uploading}
                className="h-8 items-center justify-center rounded-lg border border-border-subtle px-3"
              >
                <Text className="text-xs font-medium text-accent-primary">
                  {uploading
                    ? t('journal.editor.uploading', {
                        defaultValue: 'Adding picture...',
                      })
                    : t('journal.editor.addPicture', {
                        defaultValue: 'Add picture',
                      })}
                </Text>
              </TouchableOpacity>
            </View>

            {preview ? (
              <View className="min-h-56 rounded-lg border border-border-subtle bg-raised p-3">
                {content.trim() ? (
                  <JournalMarkdown text={content} photos={photos} />
                ) : (
                  <Text className="text-sm text-text-muted">
                    {t('journal.editor.nothingWritten', {
                      defaultValue: 'Nothing written yet.',
                    })}
                  </Text>
                )}
              </View>
            ) : (
              <TextInput
                ref={inputRef}
                accessibilityLabel={t('journal.editor.contentLabel', {
                  defaultValue: 'Journal content',
                })}
                multiline
                textAlignVertical="top"
                placeholder={t('journal.editor.contentPlaceholder', {
                  defaultValue: 'What is on your mind today?',
                })}
                value={content}
                selection={pendingSelection ?? undefined}
                onChangeText={(value) => {
                  setContentText(value);
                  setError('');
                }}
                onSelectionChange={(event: TextInputSelectionChangeEvent) => {
                  selectionRef.current = event.nativeEvent.selection;
                  if (pendingSelection) setPendingSelection(null);
                }}
                className="min-h-56 rounded-lg border border-border-subtle bg-raised p-3 text-base text-text-primary"
              />
            )}

            {photos.length > 0 && (
              <View className="mt-3">
                <Text className="mb-1.5 text-xs font-semibold text-text-muted">
                  {t('journal.editor.picturesTitle', {
                    defaultValue: 'Pictures',
                  })}
                </Text>
                <FlatList
                  horizontal
                  data={photos}
                  keyExtractor={(photo) => photo.id}
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 8 }}
                  renderItem={({ item }) => (
                    <TouchableOpacity
                      accessibilityRole="button"
                      accessibilityLabel={t('journal.editor.removePicture', {
                        defaultValue: 'Remove picture',
                      })}
                      onPress={() => removePhoto(item)}
                      className="rounded-lg border border-border-subtle px-2 py-1"
                    >
                      <Text className="text-xs text-text-secondary">
                        {t('journal.editor.removePicture', {
                          defaultValue: 'Remove picture',
                        })}
                      </Text>
                    </TouchableOpacity>
                  )}
                />
              </View>
            )}

            <View className="mt-4 mb-1.5 flex-row items-center justify-between">
              <Text className="text-xs font-semibold text-text-muted">
                {t('journal.editor.promptsTitle', {
                  defaultValue: 'Reflection prompts',
                })}
              </Text>
              <TouchableOpacity
                accessibilityRole="button"
                onPress={() => setPromptsOpen(true)}
                hitSlop={6}
              >
                <Text className="text-xs font-medium text-accent-primary">
                  {t('journal.promptCustomize', { defaultValue: 'Customize' })}
                </Text>
              </TouchableOpacity>
            </View>
            {promptList.length > 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 8 }}
              >
                {promptList.map((prompt, index) => (
                  <TouchableOpacity
                    key={`${index}-${prompt}`}
                    accessibilityRole="button"
                    onPress={() => appendText(prompt)}
                    className="rounded-full border border-border-subtle px-3 py-1.5"
                  >
                    <Text className="text-xs text-text-primary">{prompt}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            ) : (
              <Text className="text-xs text-text-muted">
                {t('journal.editor.noPrompts', {
                  defaultValue: 'No prompts yet.',
                })}
              </Text>
            )}

            <Text className="mt-4 mb-1.5 text-xs font-semibold text-text-muted">
              {t('journal.editor.typeLabel', { defaultValue: 'Entry type' })}
            </Text>
            <FormInput
              accessibilityLabel={t('journal.editor.typeLabel', {
                defaultValue: 'Entry type',
              })}
              placeholder={t('journal.editor.typePlaceholder', {
                defaultValue: 'Pick a type or type your own...',
              })}
              value={categoryInput}
              maxLength={JOURNAL_CATEGORY_MAX_LENGTH}
              onChangeText={(value) => {
                setCategoryInput(value);
                dirtyRef.current = true;
                setError('');
              }}
            />
            <Text className="mt-1.5 text-[11px] text-text-muted">
              {t('journal.editor.typeHint', {
                defaultValue:
                  'Choose a standard type or type any name you like.',
              })}
            </Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 8, marginTop: 8 }}
            >
              {JOURNAL_CATEGORIES_ORDER.map((item) => {
                const selected = resolvedCategory === item;
                return (
                  <TouchableOpacity
                    key={item}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => {
                      setCategoryInput(journalCategoryLabel(t, item));
                      dirtyRef.current = true;
                      setError('');
                    }}
                    className={`rounded-full border px-3 py-1.5 ${
                      selected
                        ? 'border-accent-primary bg-accent-primary/15'
                        : 'border-border-subtle'
                    }`}
                  >
                    <Text
                      className={`text-xs font-medium ${
                        selected ? 'text-accent-primary' : 'text-text-secondary'
                      }`}
                    >
                      {journalCategoryLabel(t, item)}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            <View className="mt-4 flex-row gap-3">
              <View className="flex-1">
                <Text className="mb-1 text-xs font-semibold text-text-muted">
                  {t('journal.editor.dateLabel', { defaultValue: 'Date' })}
                </Text>
                <FormInput
                  accessibilityLabel={t('journal.editor.dateLabel', {
                    defaultValue: 'Date',
                  })}
                  placeholder={t('journal.editor.datePlaceholder', {
                    defaultValue: 'YYYY-MM-DD',
                  })}
                  value={date}
                  onChangeText={(value) => {
                    setDate(value);
                    dirtyRef.current = true;
                  }}
                />
              </View>
              <View className="flex-1">
                <Text className="mb-1 text-xs font-semibold text-text-muted">
                  {t('journal.editor.timeLabel', { defaultValue: 'Time' })}
                </Text>
                <FormInput
                  accessibilityLabel={t('journal.editor.timeLabel', {
                    defaultValue: 'Time',
                  })}
                  placeholder={t('journal.editor.timePlaceholder', {
                    defaultValue: 'HH:MM',
                  })}
                  value={time}
                  onChangeText={(value) => {
                    setTime(value);
                    dirtyRef.current = true;
                  }}
                />
              </View>
            </View>

            <Text className="mt-4 mb-1.5 text-xs font-semibold text-text-muted">
              {t('journal.editor.tagsTitle', { defaultValue: 'Tags' })}
            </Text>
            <View className="flex-row items-center gap-2">
              <FormInput
                accessibilityLabel={t('journal.editor.customTag', {
                  defaultValue: 'Custom tag',
                })}
                placeholder={t('journal.editor.addTag', {
                  defaultValue: 'Add a tag...',
                })}
                value={tagInput}
                maxLength={JOURNAL_TAG_MAX_LENGTH}
                onChangeText={setTagInput}
                onSubmitEditing={addTag}
                className="flex-1"
              />
              <TouchableOpacity
                accessibilityRole="button"
                onPress={addTag}
                className="rounded-lg border border-border-subtle px-3 py-3"
              >
                <Text className="text-sm font-medium text-accent-primary">
                  {t('journal.editor.add', { defaultValue: 'Add' })}
                </Text>
              </TouchableOpacity>
            </View>
            {tags.length > 0 && (
              <View className="mt-2 flex-row flex-wrap gap-1.5">
                {tags.map((tag) => (
                  <TouchableOpacity
                    key={tag}
                    accessibilityRole="button"
                    accessibilityLabel={t('journal.editor.removeTag', {
                      defaultValue: 'Remove tag {{tag}}',
                      tag,
                    })}
                    onPress={() => removeTag(tag)}
                    className="rounded-full bg-raised px-2.5 py-1"
                  >
                    <Text className="text-xs text-text-primary">{tag} ×</Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}

            {isValidDayString(date) && (
              <View className="mt-4">
                <JournalYourDay entry={{ entry_date: date }} />
              </View>
            )}

            {hasUnreferencedPhoto && (
              <Text className="mt-3 text-xs text-text-muted">
                {t('journal.editor.unreferencedPhotos', {
                  defaultValue:
                    'Pictures not placed in your writing will be removed when you save.',
                })}
              </Text>
            )}
          </ScrollView>

          <View className="border-t border-border-subtle px-4 py-3">
            <Text className="mb-2 text-xs text-text-muted">
              {t('journal.wordCount', {
                defaultValue: '{{count}} words',
                defaultValue_one: '{{count}} word',
                defaultValue_other: '{{count}} words',
                count: words,
              })}
            </Text>
            <View className="flex-row gap-2">
              <TouchableOpacity
                accessibilityRole="button"
                onPress={() => void save(true)}
                disabled={saving || uploading}
                className="flex-1 items-center rounded-lg border border-border-subtle py-3"
              >
                <Text className="text-sm font-medium text-text-primary">
                  {t('journal.editor.saveDraft', {
                    defaultValue: 'Save as Draft',
                  })}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                accessibilityRole="button"
                onPress={() => void save(false)}
                disabled={saving || uploading}
                className="flex-1 items-center rounded-lg bg-accent-primary py-3"
              >
                <Text className="text-sm font-semibold text-white">
                  {saving
                    ? t('journal.editor.saving', { defaultValue: 'Saving...' })
                    : t('journal.editor.saveEntry', {
                        defaultValue: 'Save Entry',
                      })}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </FullScreenModalBody>
      </Modal>
      {promptsOpen && (
        <JournalPromptsModal
          visible
          storedPrompts={storedPrompts}
          defaultPrompts={defaultPrompts}
          onClose={() => setPromptsOpen(false)}
        />
      )}
    </>
  );
}
