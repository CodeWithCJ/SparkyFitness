import React, { useState } from 'react';
import { Image, Pressable, Text, TextInput, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useCSSVariable } from 'uniwind';
import {
  SOCIAL_AUDIENCES,
  SOCIAL_MAX_PHOTOS,
  SOCIAL_POST_MAX_LENGTH,
  type SocialAudience,
} from '@workspace/shared';
import Icon from '../components/Icon';
import Switch from '../components/ui/Switch';
import DiaryPicker from '../components/social/DiaryPicker';
import { AUDIENCE_ICONS, audienceLabel } from '../components/social/socialText';
import { useScreenHeader } from '../hooks/useScreenHeader';
import {
  useSocialMutation,
  useSocialPost,
  useSocialStatus,
} from '../hooks/useSocial';
import * as socialApi from '../services/api/socialApi';
import { newUuid } from '../utils/ids';
import {
  defaultShowChoices,
  toAttachmentRequest,
  type SocialShowChoices,
  type SocialShowKey,
} from '../utils/socialAttachment';
import type { SocialShareSource } from '../types/social';
import type { RootStackScreenProps } from '../types/navigation';

type Props = RootStackScreenProps<'SocialComposer'>;

const SocialComposerScreen: React.FC<Props> = ({ navigation, route }) => {
  const { share, repostOf } = route.params ?? {};
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [muted, accent] = useCSSVariable([
    '--color-text-muted',
    '--color-accent-primary',
  ]) as [string, string];
  const { status } = useSocialStatus();
  const profile = status?.profile;
  const original = useSocialPost(repostOf ?? '', !!repostOf);

  const [chosenAudience, setAudience] = useState<SocialAudience | null>(null);
  const [text, setText] = useState('');
  const [place, setPlace] = useState<string | null>(null);
  const [photos, setPhotos] = useState<string[]>([]);
  const [source, setSource] = useState<SocialShareSource | null>(share ?? null);
  const [show, setShow] = useState<SocialShowChoices>(() =>
    share ? defaultShowChoices(share.kind) : {}
  );
  const [picking, setPicking] = useState(false);
  // One id per composer, so a retry after a lost answer is not a second post.
  const [clientId] = useState(newUuid);

  const audiences: SocialAudience[] = status?.is_child
    ? ['family', 'private']
    : [...SOCIAL_AUDIENCES];
  const preferred = chosenAudience ?? profile?.default_audience ?? 'followers';
  const audience = audiences.includes(preferred) ? preferred : audiences[0]!;
  const hasContent =
    !!text.trim() || photos.length > 0 || !!source || !!repostOf;

  const create = useSocialMutation(
    () =>
      socialApi.createSocialPost(
        {
          client_id: clientId,
          audience,
          body: text.trim(),
          place: place?.trim() ? { name: place.trim() } : null,
          attachments: source ? [toAttachmentRequest(source, show)] : [],
          photo_alt_texts: photos.map(() => null),
          repost_of: repostOf,
        },
        photos
      ),
    () => navigation.goBack()
  );
  const post = () => {
    if (hasContent && !create.isPending) create.mutate(undefined);
  };

  const header = useScreenHeader({
    title: repostOf
      ? t('social.composer.repostTitle', { defaultValue: 'Re-share' })
      : t('social.composer.title', { defaultValue: 'New post' }),
    left: { kind: 'back' },
    right: {
      kind: 'text',
      label: t('social.composer.post', { defaultValue: 'Post' }),
      role: 'primary',
      disabled: !hasContent || create.isPending,
      onPress: post,
    },
  });

  const addPhotos = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: 'images',
      quality: 0.8,
      allowsMultipleSelection: true,
      selectionLimit: SOCIAL_MAX_PHOTOS - photos.length,
    });
    if (result.canceled) return;
    setPhotos((current) =>
      [...current, ...result.assets.map((a) => a.uri)].slice(
        0,
        SOCIAL_MAX_PHOTOS
      )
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
    show_calories: t('social.composer.showCalories', {
      defaultValue: 'Calories burned',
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

        <TextInput
          className="min-h-28 rounded-xl bg-surface px-3 py-3 text-base text-text-primary"
          style={{ textAlignVertical: 'top' }}
          value={text}
          onChangeText={setText}
          multiline
          maxLength={SOCIAL_POST_MAX_LENGTH}
          placeholder={t('social.prompt', {
            defaultValue: 'Share a workout, a meal or a thought',
          })}
          placeholderTextColor={muted}
          testID="social-composer-input"
        />

        {repostOf && original.data ? (
          <View className="rounded-xl border border-border-subtle p-3">
            <Text className="text-sm font-semibold text-text-primary">
              {original.data.author.display_name}
            </Text>
            <Text className="text-sm text-text-secondary" numberOfLines={3}>
              {original.data.body}
            </Text>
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
              autoFocus
              placeholder={t('social.composer.placePlaceholder', {
                defaultValue: 'Where were you?',
              })}
              placeholderTextColor={muted}
              testID="social-composer-place"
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

        {photos.length > 0 ? (
          <View className="flex-row flex-wrap gap-2">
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

        {!repostOf ? (
          <View className="flex-row gap-2">
            {action(
              'photo-library',
              t('social.composer.photo', { defaultValue: 'Photo' }),
              () => void addPhotos()
            )}
            {action(
              'calendar',
              t('social.composer.fromDiary', { defaultValue: 'From diary' }),
              () => setPicking((open) => !open)
            )}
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
