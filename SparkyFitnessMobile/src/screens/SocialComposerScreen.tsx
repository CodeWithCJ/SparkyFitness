import React, { useState, useRef } from 'react';
import {
  Alert,
  Image,
  Platform,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';
import Clipboard from '@react-native-clipboard/clipboard';
import Toast from 'react-native-toast-message';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useCSSVariable } from 'uniwind';
import {
  SOCIAL_AUDIENCES,
  SOCIAL_MAX_ATTACHMENTS,
  SOCIAL_MAX_PHOTOS,
  SOCIAL_POST_MAX_LENGTH,
  type SocialAudience,
} from '@workspace/shared';
import Icon from '../components/Icon';
import SafeImage from '../components/SafeImage';
import Switch from '../components/ui/Switch';
import AttachmentCard from '../components/social/AttachmentCard';
import DiaryPicker from '../components/social/DiaryPicker';
import SocialMarkdown from '../components/social/SocialMarkdown';
import SocialTextField from '../components/social/SocialTextField';
import { AUDIENCE_ICONS, audienceLabel } from '../components/social/socialText';
import { useAuthedImageSource } from '../hooks/useAuthedImageSource';
import { useScreenHeader } from '../hooks/useScreenHeader';
import {
  useSocialMutation,
  useSocialPost,
  useSocialStatus,
} from '../hooks/useSocial';
import * as socialApi from '../services/api/socialApi';
import { newUuid } from '../utils/ids';
import {
  pasteImage,
  pickImageFromCamera,
  pickImagesFromLibrary,
} from '../utils/pickImage';
import {
  defaultShowChoices,
  toAttachmentRequest,
  type SocialShowChoices,
  type SocialShowKey,
} from '../utils/socialAttachment';
import type { SocialShareSource } from '../types/social';
import type { RootStackScreenProps } from '../types/navigation';

type Props = RootStackScreenProps<'SocialComposer'>;

/** Writes a new post, re-shares one, or edits one. */
const SocialComposerScreen: React.FC<Props> = ({ navigation, route }) => {
  const { share, repostOf, editing, initialPhotos } = route.params ?? {};
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [muted, accent] = useCSSVariable([
    '--color-text-muted',
    '--color-accent-primary',
  ]) as [string, string];
  const { status } = useSocialStatus();
  const profile = status?.profile;
  const reshared = useSocialPost(repostOf ?? '', !!repostOf);
  const original = editing ? editing.original : reshared.data;
  const isRepost = !!repostOf || !!editing?.is_repost;
  const { getPhotoSource } = useAuthedImageSource(
    '/api/v2/social/photos/file/'
  );

  const [chosenAudience, setAudience] = useState<SocialAudience | null>(
    editing?.audience ?? null
  );
  const [text, setText] = useState(editing?.body ?? '');
  const [place, setPlace] = useState<string | null>(
    editing?.place?.name ?? null
  );
  const [photos, setPhotos] = useState<string[]>(initialPhotos ?? []);
  const [source, setSource] = useState<SocialShareSource | null>(share ?? null);
  const [show, setShow] = useState<SocialShowChoices>(() =>
    share ? defaultShowChoices(share.kind) : {}
  );
  const [picking, setPicking] = useState(false);
  // What an edited post already has, less what was taken out of it.
  const [removed, setRemoved] = useState<string[]>([]);
  const remove = (id: string) => setRemoved((current) => [...current, id]);
  const keptCards = (editing?.attachments ?? []).filter(
    (card) => !removed.includes(card.id)
  );
  // A card's own picture goes with the card.
  const keptPhotos = (editing?.photos ?? []).filter(
    ({ id, attachment_id: card }) =>
      !removed.includes(id) && !(card && removed.includes(card))
  );
  const photoRoom =
    SOCIAL_MAX_PHOTOS -
    photos.length -
    keptPhotos.filter((photo) => !photo.attachment_id).length;
  // A retry after a lost answer keeps its id. A changed draft gets a new one,
  // or the first version would be returned.
  const sent = useRef<{ draft: string; id: string } | null>(null);

  const audiences: SocialAudience[] = status?.is_child
    ? ['family', 'private']
    : [...SOCIAL_AUDIENCES];
  const preferred = chosenAudience ?? profile?.default_audience ?? 'followers';
  const audience = audiences.includes(preferred) ? preferred : audiences[0]!;
  const hasContent =
    !!text.trim() ||
    photos.length + keptPhotos.length + keptCards.length > 0 ||
    !!source ||
    isRepost;

  const common = {
    audience,
    body: text.trim(),
    place: place?.trim() ? { name: place.trim() } : null,
    attachments: source ? [toAttachmentRequest(source, show)] : [],
    photo_alt_texts: photos.map(() => null),
  };
  const clientIdFor = () => {
    const draft = JSON.stringify([common, repostOf, photos]);
    if (sent.current?.draft !== draft) {
      sent.current = { draft, id: newUuid() };
    }
    return sent.current.id;
  };
  // Pictures still being made ready.
  const [preparing, setPreparing] = useState(0);
  const save = useSocialMutation(
    () =>
      editing
        ? socialApi.updateSocialPost(
            editing.id,
            {
              ...common,
              expected_edited_at: editing.edited_at,
              remove_attachment_ids: editing.attachments
                .map((card) => card.id)
                .filter((id) => removed.includes(id)),
              remove_photo_ids: editing.photos
                .map((photo) => photo.id)
                .filter((id) => removed.includes(id)),
            },
            photos
          )
        : socialApi.createSocialPost(
            { ...common, client_id: clientIdFor(), repost_of: repostOf },
            photos
          ),
    (saved) => {
      if (saved.picture_missing) {
        Toast.show({
          type: 'info',
          text1: t('social.composer.pictureMissing', {
            defaultValue:
              "Posted without the diary photo, which couldn't be copied.",
          }),
        });
      }
      navigation.goBack();
    }
  );
  const post = () => {
    if (hasContent && !save.isPending && preparing === 0) {
      save.mutate(undefined);
    }
  };

  const header = useScreenHeader({
    title: editing
      ? t('social.composer.editTitle', { defaultValue: 'Edit post' })
      : repostOf
        ? t('social.composer.repostTitle', { defaultValue: 'Re-share' })
        : t('social.composer.title', { defaultValue: 'New post' }),
    left: { kind: 'back' },
    right: {
      kind: 'text',
      label: editing
        ? t('common.save', { defaultValue: 'Save' })
        : t('social.composer.post', { defaultValue: 'Post' }),
      role: 'primary',
      disabled: !hasContent || save.isPending || preparing > 0,
      onPress: post,
    },
  });

  const addPictures = async (pick: () => Promise<{ uri: string }[]>) => {
    // The limit itself, not the room left now: two additions can overlap.
    const limit = photos.length + photoRoom;
    setPreparing((count) => count + 1);
    try {
      const added = await pick();
      setPhotos((current) =>
        [...current, ...added.map((a) => a.uri)].slice(0, limit)
      );
    } catch {
      Toast.show({
        type: 'error',
        text1: t('social.composer.pictureFailed', {
          defaultValue: 'That picture could not be added.',
        }),
      });
    } finally {
      setPreparing((count) => count - 1);
    }
  };
  const fromCamera = async () => {
    const taken = await pickImageFromCamera();
    if (taken.status === 'denied') {
      Alert.alert(
        t('social.composer.cameraDenied', {
          defaultValue: 'Allow camera access in Settings to take a picture.',
        })
      );
    }
    return taken.status === 'ok' ? [taken.image] : [];
  };
  const fromClipboard = async () => {
    const pasted = await pasteImage();
    return pasted ? [pasted] : [];
  };
  const addPhotos = async () => {
    if (photoRoom <= 0) {
      Alert.alert(
        t('social.composer.pictureCount', {
          defaultValue: 'A post can have up to {{max}} pictures.',
          max: SOCIAL_MAX_PHOTOS,
        })
      );
      return;
    }
    const canPaste = await Clipboard.hasImage().catch(() => false);
    // Android shows three buttons at most; Back cancels there.
    const options = [
      {
        text: t('social.composer.library', { defaultValue: 'Photo library' }),
        onPress: () => void addPictures(() => pickImagesFromLibrary(photoRoom)),
      },
      {
        text: t('social.composer.camera', { defaultValue: 'Camera' }),
        onPress: () => void addPictures(fromCamera),
      },
      canPaste
        ? {
            text: t('social.composer.paste', {
              defaultValue: 'Paste copied picture',
            }),
            onPress: () => void addPictures(fromClipboard),
          }
        : {
            text: t('common.cancel', { defaultValue: 'Cancel' }),
            style: 'cancel' as const,
          },
    ];
    Alert.alert(
      t('social.composer.addPicture', { defaultValue: 'Add a picture' }),
      undefined,
      canPaste && Platform.OS === 'ios'
        ? [
            ...options,
            {
              text: t('common.cancel', { defaultValue: 'Cancel' }),
              style: 'cancel',
            },
          ]
        : options,
      { cancelable: true }
    );
  };

  const toggleLabels: Record<SocialShowKey, string> = {
    show_nutrition: t('social.composer.showNutrition', {
      defaultValue: 'Calories and macros',
    }),
    show_photo: t('social.composer.showPhoto', { defaultValue: 'Food photo' }),
    show_items: t('social.composer.showItems', {
      defaultValue: 'Items in the meal',
    }),
    show_sets: t('social.composer.showSets', {
      defaultValue: 'Exercises and top sets',
    }),
    show_route: t('social.composer.showRoute', {
      defaultValue: 'Route map (ends trimmed)',
    }),
    // A day's calories are what was eaten; a workout's are what it burned.
    show_calories:
      source?.kind === 'day'
        ? t('social.composer.showCaloriesConsumed', {
            defaultValue: 'Calories consumed',
          })
        : t('social.composer.showCalories', {
            defaultValue: 'Calories burned',
          }),
    show_macros: t('social.composer.showMacros', { defaultValue: 'Macros' }),
    show_exercise: t('social.composer.showExercise', {
      defaultValue: 'Exercise',
    }),
    show_body_weight: t('social.composer.showBodyWeight', {
      defaultValue: 'Body weight',
    }),
    show_heart_rate: t('social.composer.showHeartRate', {
      defaultValue: 'Average heart rate',
    }),
    show_notes: t('social.composer.showNotes', { defaultValue: 'Notes' }),
  };

  const action = (
    icon: 'photo-library' | 'calendar' | 'location',
    label: string,
    onPress: () => void
  ) => (
    <Pressable
      className="min-h-11 flex-1 flex-row items-center justify-center gap-1.5 rounded-lg bg-surface"
      accessibilityRole="button"
      onPress={onPress}
    >
      <Icon name={icon} size={18} color={accent} />
      <Text className="text-sm font-medium text-text-primary">{label}</Text>
    </Pressable>
  );

  return (
    <View className="flex-1 bg-background">
      {header}
      <KeyboardAwareScrollView
        contentContainerStyle={{
          padding: 16,
          paddingBottom: insets.bottom + 24,
          gap: 12,
        }}
        keyboardShouldPersistTaps="handled"
        bottomOffset={24}
        // What is being sent is what is kept: no changes while saving.
        pointerEvents={save.isPending ? 'none' : 'auto'}
      >
        <View className="flex-row flex-wrap gap-2">
          {audiences.map((value) => {
            const selected = value === audience;
            return (
              <Pressable
                key={value}
                className={`min-h-9 flex-row items-center gap-1.5 rounded-full border px-3 ${
                  selected
                    ? 'border-accent-primary bg-surface'
                    : 'border-border-subtle'
                }`}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                onPress={() => setAudience(value)}
              >
                <Icon
                  name={AUDIENCE_ICONS[value]}
                  size={14}
                  color={selected ? accent : muted}
                />
                <Text className="text-sm text-text-primary">
                  {audienceLabel(t, value)}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <SocialTextField
          toolbar
          className="min-h-28 rounded-xl bg-surface px-3 py-3 text-base text-text-primary"
          value={text}
          onChange={setText}
          maxLength={SOCIAL_POST_MAX_LENGTH}
          placeholder={t('social.prompt', {
            defaultValue: 'Share a workout, a meal or a thought',
          })}
          testID="social-composer-input"
          editable={!save.isPending}
        />

        {isRepost && original ? (
          <View className="rounded-xl border border-border-subtle p-3">
            <Text className="text-sm font-semibold text-text-primary">
              {original.author.display_name}
            </Text>
            <View className="max-h-20 overflow-hidden">
              <SocialMarkdown text={original.body} fontSize={14} />
            </View>
          </View>
        ) : null}

        {place !== null ? (
          <View className="flex-row items-center gap-2 rounded-xl bg-surface px-3">
            <Icon name="location" size={18} color={accent} />
            <TextInput
              className="flex-1 py-3 text-base text-text-primary"
              value={place}
              onChangeText={setPlace}
              maxLength={120}
              autoFocus={!editing?.place}
              placeholder={t('social.composer.placePlaceholder', {
                defaultValue: 'Where were you?',
              })}
              placeholderTextColor={muted}
              testID="social-composer-place"
              editable={!save.isPending}
            />
            <Pressable
              hitSlop={12}
              accessibilityLabel={t('social.composer.removePlace', {
                defaultValue: 'Remove place',
              })}
              onPress={() => setPlace(null)}
            >
              <Icon name="close" size={16} color={muted} />
            </Pressable>
          </View>
        ) : null}

        {keptPhotos.length + photos.length > 0 ? (
          <View className="flex-row flex-wrap gap-2">
            {keptPhotos.map((photo) => (
              <View key={photo.id}>
                <SafeImage
                  source={getPhotoSource(photo.id)}
                  style={{ width: 80, height: 80, borderRadius: 8 }}
                  contentFit="cover"
                />
                <Pressable
                  className="absolute right-1 top-1 rounded-full bg-surface p-1"
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel={t('social.composer.removePhoto', {
                    defaultValue: 'Remove photo',
                  })}
                  onPress={() => remove(photo.id)}
                >
                  <Icon name="close" size={12} color={muted} />
                </Pressable>
              </View>
            ))}
            {photos.map((uri) => (
              <View key={uri}>
                <Image source={{ uri }} className="h-20 w-20 rounded-lg" />
                <Pressable
                  className="absolute right-1 top-1 rounded-full bg-surface p-1"
                  hitSlop={10}
                  accessibilityLabel={t('social.composer.removePhoto', {
                    defaultValue: 'Remove photo',
                  })}
                  onPress={() =>
                    setPhotos((current) => current.filter((p) => p !== uri))
                  }
                >
                  <Icon name="close" size={12} color={muted} />
                </Pressable>
              </View>
            ))}
          </View>
        ) : null}

        {keptCards.map((card) => (
          <View key={card.id}>
            <AttachmentCard snapshot={card.snapshot} />
            <Pressable
              className="absolute right-2 top-5 rounded-full bg-surface p-2"
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t('social.composer.removeAttachment', {
                defaultValue: 'Remove from post',
              })}
              onPress={() => remove(card.id)}
            >
              <Icon name="close" size={16} color={muted} />
            </Pressable>
          </View>
        ))}

        {source ? (
          <View className="rounded-xl bg-surface p-3">
            <View className="flex-row items-center gap-2">
              <Text className="flex-1 text-base font-semibold text-text-primary">
                {source.label}
              </Text>
              <Pressable
                hitSlop={12}
                accessibilityLabel={t('social.composer.removeAttachment', {
                  defaultValue: 'Remove from post',
                })}
                onPress={() => setSource(null)}
              >
                <Icon name="close" size={18} color={muted} />
              </Pressable>
            </View>
            <Text className="mt-2 text-xs font-semibold uppercase text-text-muted">
              {t('social.composer.whatPeopleSee', {
                defaultValue: 'What people see',
              })}
            </Text>
            {(Object.keys(show) as SocialShowKey[]).map((key) => (
              <View
                key={key}
                className="min-h-11 flex-row items-center justify-between gap-3"
              >
                <Text className="flex-1 text-sm text-text-primary">
                  {toggleLabels[key]}
                </Text>
                <Switch
                  value={show[key]}
                  onValueChange={(value) =>
                    setShow((current) => ({ ...current, [key]: value }))
                  }
                  testID={`social-show-${key}`}
                />
              </View>
            ))}
            <Text className="mt-1 text-xs text-text-muted">
              {t('social.composer.snapshotNote', {
                defaultValue:
                  'A copy is shared. Later diary changes do not update the post.',
              })}
            </Text>
          </View>
        ) : null}

        {!isRepost ? (
          <View className="flex-row gap-2">
            {action(
              'photo-library',
              t('social.composer.photo', { defaultValue: 'Photo' }),
              () => void addPhotos()
            )}
            {keptCards.length < SOCIAL_MAX_ATTACHMENTS
              ? action(
                  'calendar',
                  t('social.composer.fromDiary', {
                    defaultValue: 'From diary',
                  }),
                  () => setPicking((open) => !open)
                )
              : null}
            {action(
              'location',
              t('social.composer.checkIn', { defaultValue: 'Check in' }),
              () => setPlace((current) => current ?? '')
            )}
          </View>
        ) : null}
        {picking ? (
          <DiaryPicker
            onPick={(picked) => {
              setSource(picked);
              setShow(defaultShowChoices(picked.kind));
              setPicking(false);
            }}
          />
        ) : null}
      </KeyboardAwareScrollView>
    </View>
  );
};

export default SocialComposerScreen;
