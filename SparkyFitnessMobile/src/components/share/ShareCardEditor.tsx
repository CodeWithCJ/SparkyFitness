import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Image,
  Pressable,
  ScrollView,
  Share,
  Text,
  View,
  useWindowDimensions,
  type ViewInstance,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Clipboard from '@react-native-clipboard/clipboard';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { parse, SvgAst, type Middleware } from 'react-native-svg';
import Toast from 'react-native-toast-message';
import {
  initialShareChoices,
  rememberableShareChoices,
  renderShareCardSvg,
  shareCardToText,
  SHARE_CARD_BACKGROUNDS,
  SHARE_COLOR_PRESETS,
  SHARE_GRADIENT_PRESETS,
  withShareBrand,
  normalizeHexColor,
  SHARE_CARD_FIELDS,
  SHARE_CARD_SIZES,
  unescapeXml,
  type ShareCardBackground,
  type ShareCardKind,
  type ShareCardModel,
  type ShareCardSize,
  type ShareContext,
  type ShareField,
} from '@workspace/shared';
import FormInput from '../FormInput';
import Button from '../ui/Button';
import Switch from '../ui/Switch';
import { useSocialStatus } from '../../hooks/useSocial';
import {
  cardImageUri,
  saveCardImage,
  shareActivityImage,
} from '../../services/activityShareImage';
import { addLog } from '../../services/LogService';
import type { RootStackParamList } from '../../types/navigation';
import type { SocialShareSource } from '../../types/social';
import {
  pickImageFromCamera,
  pickImagesFromLibrary,
} from '../../utils/pickImage';
import { useShareUnits, useShareWords } from './useShareWords';

export interface ShareCardEditorProps {
  kind: ShareCardKind;
  /** null while the data loads or when there is nothing to share. */
  build: ((context: ShareContext) => ShareCardModel) | null;
  loading?: boolean;
  /** Set when a needed request failed: offers to read it again. */
  onRetry?: () => void;
  fileName: string;
  /** A diary entry Social can attach itself; other cards post the picture. */
  social?: SocialShareSource;
  /** The workout's full text, in place of the card's short text. */
  text?: (choices: Record<string, boolean>) => string;
  /** Fields that do not apply here (a feature that is off). */
  hiddenFields?: string[];
  controls?: React.ReactNode;
  /** Pictures drawn inside the card: export waits until they are decoded. */
  pictures?: string[];
  /** A card that must not be posted to other people on the server. */
  noSocial?: boolean;
}

const MAX_PREVIEW_WIDTH = 360;
const storageKey = (kind: ShareCardKind) => `@Share:${kind}`;

interface Remembered {
  choices?: Record<string, boolean>;
  size?: ShareCardSize;
  background?: ShareCardBackground;
  color?: string;
  gradient?: [string, string];
}

type SvgNode = ReturnType<Middleware>;

// The parser keeps "&amp;" as typed, so names are turned back before drawing.
const decodeText = (node: SvgNode): SvgNode => {
  node.children = node.children.map((child) =>
    typeof child === 'string' ? unescapeXml(child) : decodeText(child)
  );
  return node;
};

export function Chips<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <View className="mb-4">
      <Text className="text-text-secondary text-xs mb-2">{label}</Text>
      <View className="flex-row flex-wrap gap-2">
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <Pressable
              key={option.value}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => onChange(option.value)}
              className={`px-4 py-2 rounded-full ${
                selected ? 'bg-accent-primary' : 'bg-raised'
              }`}
            >
              <Text
                className={`text-sm font-semibold ${
                  selected ? 'text-white' : 'text-text-primary'
                }`}
              >
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const ShareCardEditor: React.FC<ShareCardEditorProps> = ({
  kind,
  build,
  loading,
  onRetry,
  fileName,
  social,
  text,
  hiddenFields = [],
  controls,
  pictures,
  noSocial,
}) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { width: screenWidth } = useWindowDimensions();
  const cardRef = useRef<ViewInstance>(null);
  // Leaving the screen cancels a post still being captured.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const words = useShareWords();
  const units = useShareUnits();
  const { isAvailable, status } = useSocialStatus();

  const [choices, setChoices] = useState(() => initialShareChoices(kind));
  const [size, setSize] = useState<ShareCardSize>('post');
  const [background, setBackground] = useState<ShareCardBackground>('dark');
  const [color, setColor] = useState<string>(SHARE_COLOR_PRESETS[6]);
  const [hexText, setHexText] = useState<string>(SHARE_COLOR_PRESETS[6]);
  const [gradient, setGradient] = useState<[string, string]>([
    ...SHARE_GRADIENT_PRESETS[0],
  ]);
  const [gradientText, setGradientText] = useState<[string, string]>([
    ...SHARE_GRADIENT_PRESETS[0],
  ]);
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  // The photo behind the card is captured only once it has been drawn.
  const [drawnPhoto, setDrawnPhoto] = useState<string | null>(null);
  const [decoded, setDecoded] = useState<ReadonlySet<string>>(new Set());
  // A picture that does not decode blocks export until a retry loads it.
  const [decodeFailed, setDecodeFailed] = useState(false);
  const [decodeAttempt, setDecodeAttempt] = useState(0);
  // Off only while the picture for a post is being captured.
  const [branded, setBranded] = useState(true);
  const [busy, setBusy] = useState(false);
  // Saving before the stored choices are read would overwrite them.
  const [restored, setRestored] = useState(false);

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(storageKey(kind))
      .then((stored) => {
        if (!active || !stored) return;
        const saved: Remembered = JSON.parse(stored);
        setChoices(initialShareChoices(kind, saved.choices));
        if (saved.size) setSize(saved.size);
        const restoredColor = normalizeHexColor(saved.color ?? '');
        if (restoredColor) {
          setColor(restoredColor);
          setHexText(restoredColor);
        }
        const [from, to] = (saved.gradient ?? []).map((value) =>
          normalizeHexColor(value)
        );
        if (from && to) {
          setGradient([from, to]);
          setGradientText([from, to]);
        }
        if (saved.background && saved.background !== 'photo') {
          setBackground(saved.background);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setRestored(true);
      });
    return () => {
      active = false;
    };
  }, [kind]);

  useEffect(() => {
    if (!restored) return;
    AsyncStorage.setItem(
      storageKey(kind),
      JSON.stringify({
        choices: rememberableShareChoices(kind, choices),
        size,
        background,
        color,
        gradient,
      })
    ).catch(() => undefined);
  }, [restored, kind, choices, size, background, color, gradient]);

  const on = Object.fromEntries(
    Object.entries(choices).map(([id, value]) => [
      id,
      value && !hiddenFields.includes(id),
    ])
  );
  // Without branding it is being captured for Social, which always hides a
  // route's start and end, whatever the saved picture does.
  const model = build
    ? build({
        on: branded ? on : { ...on, trimRoute: true },
        units,
        words,
      })
    : null;
  const svg = model
    ? renderShareCardSvg(model, {
        size,
        background,
        color,
        gradient,
        branded,
      })
    : null;

  const fieldLabels: Record<string, string> = {
    percent: t('share.field.percent', { defaultValue: 'Show as percent' }),
    trend: t('share.field.trend', { defaultValue: 'Trend line' }),
    streak: t('share.field.streak', { defaultValue: 'Logging streak' }),
    weight: t('share.field.weight', { defaultValue: 'Actual weight' }),
    medication: t('share.field.medication', {
      defaultValue: 'Medication name',
    }),
    dose: t('share.field.dose', { defaultValue: 'Current dose' }),
    sets: t('share.field.sets', { defaultValue: 'Exercises and sets' }),
    volume: t('share.field.volume', { defaultValue: 'Total volume' }),
    records: t('share.field.records', { defaultValue: 'Personal records' }),
    calories: t('share.field.calories', { defaultValue: 'Calories' }),
    heartRate: t('share.field.heartRate', { defaultValue: 'Heart rate' }),
    notes: t('share.field.notes', { defaultValue: 'Notes' }),
    route: t('share.field.route', { defaultValue: 'Route' }),
    trimRoute: t('share.field.trimRoute', {
      defaultValue: 'Hide start and end',
    }),
    pace: t('share.field.pace', { defaultValue: 'Pace' }),
    elevation: t('share.field.elevation', { defaultValue: 'Elevation' }),
    previous: t('share.field.previous', { defaultValue: 'Previous best' }),
    oneRepMax: t('share.field.oneRepMax', { defaultValue: 'Estimated 1RM' }),
    bodyWeightRatio: t('share.field.bodyWeightRatio', {
      defaultValue: 'Body weight ratio',
    }),
    macros: t('share.field.macros', { defaultValue: 'Macros' }),
    items: t('share.field.items', { defaultValue: 'What was in it' }),
    steps: t('share.field.steps', { defaultValue: 'Steps' }),
    exercise: t('share.field.exercise', { defaultValue: 'Exercise time' }),
    scores: t('share.field.scores', {
      defaultValue: 'Recovery, sleep and strain',
    }),
    chart: t('share.field.chart', { defaultValue: 'Daily chart' }),
    workouts: t('share.field.workouts', { defaultValue: 'Workouts' }),
    protein: t('share.field.protein', { defaultValue: 'Average protein' }),
    weightChange: t('share.field.weightChange', {
      defaultValue: 'Weight change',
    }),
    calendar: t('share.field.calendar', { defaultValue: 'Calendar dots' }),
    best: t('share.field.best', { defaultValue: 'Best streak' }),
    dates: t('share.field.dates', { defaultValue: 'Dates' }),
    weights: t('share.field.weights', { defaultValue: 'Actual weights' }),
    distance: t('share.field.distance', { defaultValue: 'Distance' }),
    topExercise: t('share.field.topExercise', {
      defaultValue: 'Top exercise',
    }),
    ring: t('share.field.ring', {
      defaultValue: 'Cycle ring (needs cycle length)',
    }),
    phase: t('share.field.phase', { defaultValue: 'Current phase' }),
    cycleLength: t('share.field.cycleLength', {
      defaultValue: 'Average cycle length',
    }),
    periodLength: t('share.field.periodLength', {
      defaultValue: 'Average period length',
    }),
    cycleDay: t('share.field.cycleDay', { defaultValue: 'Current cycle day' }),
    nextPeriod: t('share.field.nextPeriod', {
      defaultValue: 'Estimated next period',
    }),
    date: t('share.field.date', { defaultValue: 'Date' }),
    level: t('share.field.level', { defaultValue: 'Level' }),
    activeWeeks: t('share.field.activeWeeks', {
      defaultValue: 'Active weeks in a row',
    }),
    xp: t('share.field.xp', { defaultValue: 'Total XP' }),
  };
  const sizeLabels: Record<ShareCardSize, string> = {
    story: t('share.size.story', { defaultValue: 'Story' }),
    post: t('share.size.post', { defaultValue: 'Post' }),
    square: t('share.size.square', { defaultValue: 'Square' }),
    wide: t('share.size.wide', { defaultValue: 'Wide' }),
  };
  const backgroundLabels: Record<ShareCardBackground, string> = {
    dark: t('share.background.dark', { defaultValue: 'Dark' }),
    light: t('share.background.light', { defaultValue: 'Light' }),
    color: t('share.background.color', { defaultValue: 'Color' }),
    gradient: t('share.background.gradient', { defaultValue: 'Gradient' }),
    photo: t('share.background.photo', { defaultValue: 'My photo' }),
    transparent: t('share.background.transparent', {
      defaultValue: 'Transparent',
    }),
  };

  const ratio = SHARE_CARD_SIZES[size].width / SHARE_CARD_SIZES[size].height;
  // Tall cards are narrowed so the whole card stays on screen.
  const previewWidth = Math.min(
    screenWidth - 32,
    ratio < 0.7 ? 280 : MAX_PREVIEW_WIDTH
  );
  const previewHeight = previewWidth / ratio;

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (error: unknown) {
      addLog('Failed to share a card', 'WARNING', [String(error)]);
      Toast.show({
        type: 'error',
        text1: t('share.failed', { defaultValue: 'Could not share' }),
      });
    } finally {
      setBusy(false);
    }
  };
  const image = { cardRef, name: fileName };
  // A card of only private details is empty until one is chosen.
  const nothingChosen =
    (SHARE_CARD_FIELDS[kind] as readonly ShareField[]).every(
      (field) => field.private
    ) && !Object.values(on).some(Boolean);
  const unready = !svg || nothingChosen;
  const photoPending =
    (background === 'photo' && photoUri !== null && drawnPhoto !== photoUri) ||
    (pictures ?? []).some((uri) => !decoded.has(uri));
  const cardText = () =>
    withShareBrand(text ? text(on) : shareCardToText(model!));

  const save = async () => {
    if (await saveCardImage(image)) {
      Toast.show({
        type: 'success',
        text1: t('share.saved', { defaultValue: 'Saved to your photos' }),
      });
    } else {
      Toast.show({
        type: 'error',
        text1: t('share.photosDenied', {
          defaultValue: 'Allow photo access in Settings to save the image',
        }),
      });
    }
  };
  // Social draws its own card from the diary, with the reader's settings.
  const postDetails = () => {
    if (social) navigation.navigate('SocialComposer', { share: social });
  };
  // The picture as made here: its background, photo and chosen details.
  const post = async () => {
    // The web feed crops a picture taller than it is wide, so Social gets the
    // square card whatever size is picked for saving.
    const chosen = size;
    // Inside the app the card needs no logo or name.
    setSize('square');
    setBranded(false);
    await new Promise((resolve) => setTimeout(resolve, 200));
    try {
      const uri = await cardImageUri(image);
      if (!mounted.current) return;
      navigation.navigate('SocialComposer', { initialPhotos: [uri] });
    } finally {
      setSize(chosen);
      setBranded(true);
    }
  };
  const choosePhoto = async () => {
    const [picked] = await pickImagesFromLibrary(1);
    if (picked) setPhotoUri(picked.uri);
  };
  const takePhoto = async () => {
    const result = await pickImageFromCamera();
    if (result.status === 'ok') {
      setPhotoUri(result.image.uri);
    } else if (result.status === 'denied') {
      Toast.show({
        type: 'error',
        text1: t('activityShare.cameraDenied', {
          defaultValue: 'Allow camera access in Settings to take a photo',
        }),
      });
    }
  };

  const fields = (SHARE_CARD_FIELDS[kind] as readonly ShareField[]).filter(
    (field) => !hiddenFields.includes(field.id)
  );
  const toggle = (
    id: string,
    label: string,
    value: boolean,
    onChange: (next: boolean) => void,
    isPrivate?: boolean
  ) => (
    <View key={id} className="min-h-11 flex-row items-center justify-between">
      <Text className="flex-1 text-sm text-text-primary">
        {label}
        {isPrivate ? ' 🔒' : ''}
      </Text>
      <Switch
        testID={`share-field-${id}`}
        accessibilityLabel={label}
        value={value}
        onValueChange={onChange}
      />
    </View>
  );

  return (
    <ScrollView
      className="flex-1"
      contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 24 }}
      showsVerticalScrollIndicator={false}
    >
      {svg ? (
        // The gray backing is only a preview aid: the captured card is the
        // inner view, so a transparent card exports as a transparent PNG.
        <View
          className="self-center rounded-xl overflow-hidden mb-4"
          style={{
            width: previewWidth,
            height: previewHeight,
            backgroundColor:
              background === 'transparent' || background === 'photo'
                ? '#3a3a3c'
                : undefined,
          }}
        >
          <View
            ref={cardRef}
            collapsable={false}
            testID="share-preview"
            accessible
            accessibilityLabel={shareCardToText(model!)}
            style={{ width: previewWidth, height: previewHeight }}
          >
            {background === 'photo' && photoUri ? (
              <Image
                source={{ uri: photoUri }}
                resizeMode="cover"
                onLoad={() => setDrawnPhoto(photoUri)}
                onError={() => {
                  setPhotoUri(null);
                  Toast.show({
                    type: 'error',
                    text1: t('share.photoFailed', {
                      defaultValue: 'Could not load that photo',
                    }),
                  });
                }}
                style={{
                  position: 'absolute',
                  width: previewWidth,
                  height: previewHeight,
                }}
              />
            ) : null}
            <SvgAst
              ast={parse(svg, decodeText)}
              override={{ width: previewWidth, height: previewHeight }}
            />
          </View>
        </View>
      ) : (
        <View className="items-center py-16 gap-3">
          <Text className="text-text-secondary text-center">
            {loading
              ? t('share.loading', { defaultValue: 'Loading…' })
              : onRetry
                ? t('share.loadFailed', {
                    defaultValue: 'Could not load the card.',
                  })
                : t('share.nothing', {
                    defaultValue: 'There is nothing to share yet.',
                  })}
          </Text>
          {onRetry && !loading ? (
            <Button variant="secondary" className="py-2 px-4" onPress={onRetry}>
              {t('share.retry', { defaultValue: 'Try again' })}
            </Button>
          ) : null}
        </View>
      )}

      {/* The SVG reports no image load, so decode the same pictures here. */}
      {pictures?.map((uri, index) => (
        <Image
          key={`${decodeAttempt}-${index}`}
          testID={`share-picture-${index}`}
          source={{ uri }}
          onLoad={() => setDecoded((current) => new Set(current).add(uri))}
          onError={() => {
            // It may have decoded before, so it no longer counts as ready.
            setDecoded((current) => {
              const next = new Set(current);
              next.delete(uri);
              return next;
            });
            setDecodeFailed(true);
          }}
          style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }}
        />
      ))}
      {decodeFailed ? (
        <View className="items-center gap-2 mb-3">
          <Text className="text-text-secondary text-center">
            {t('share.photoFailed', {
              defaultValue: 'Could not load that photo',
            })}
          </Text>
          <Button
            variant="secondary"
            className="py-2 px-4"
            onPress={() => {
              setDecodeFailed(false);
              setDecodeAttempt((attempt) => attempt + 1);
            }}
          >
            {t('share.retry', { defaultValue: 'Try again' })}
          </Button>
        </View>
      ) : null}
      {controls}
      <Chips
        label={t('share.size.label', { defaultValue: 'Size' })}
        value={size}
        onChange={setSize}
        options={(Object.keys(SHARE_CARD_SIZES) as ShareCardSize[]).map(
          (value) => ({ value, label: sizeLabels[value] })
        )}
      />
      <Chips
        label={t('share.background.label', { defaultValue: 'Background' })}
        value={background}
        onChange={setBackground}
        options={SHARE_CARD_BACKGROUNDS.map((value) => ({
          value,
          label: backgroundLabels[value],
        }))}
      />
      {background === 'color' ? (
        <View className="flex-row flex-wrap items-center gap-2 mb-4">
          {SHARE_COLOR_PRESETS.map((preset) => (
            <Pressable
              key={preset}
              testID={`share-color-${preset}`}
              accessibilityRole="button"
              accessibilityLabel={preset}
              accessibilityState={{ selected: preset === color }}
              onPress={() => {
                setColor(preset);
                setHexText(preset);
              }}
              className={`h-9 w-9 rounded-full border-2 ${
                preset === color
                  ? 'border-accent-primary'
                  : 'border-transparent'
              }`}
            >
              <View
                className="flex-1 m-0.5 rounded-full border border-border-subtle"
                style={{ backgroundColor: preset }}
              />
            </Pressable>
          ))}
          <FormInput
            testID="share-color-hex"
            value={hexText}
            onChangeText={(next) => {
              setHexText(next);
              const normalized = normalizeHexColor(next);
              // Three digits are also valid, but would repaint mid-typing.
              if (normalized && next.replace('#', '').length === 6) {
                setColor(normalized);
              }
            }}
            onEndEditing={() => {
              const normalized = normalizeHexColor(hexText);
              if (normalized) setColor(normalized);
              setHexText(normalized ?? color);
            }}
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={7}
            accessibilityLabel={t('activityShare.customColor', {
              defaultValue: 'Custom color hex code',
            })}
            className="w-28"
          />
        </View>
      ) : null}
      {background === 'gradient' ? (
        <View className="flex-row flex-wrap items-center gap-2 mb-4">
          {SHARE_GRADIENT_PRESETS.map(([from, to]) => {
            const selected = from === gradient[0] && to === gradient[1];
            return (
              <Pressable
                key={from + to}
                testID={`share-gradient-${from}`}
                accessibilityRole="button"
                accessibilityLabel={`${from} ${to}`}
                accessibilityState={{ selected }}
                onPress={() => {
                  setGradient([from, to]);
                  setGradientText([from, to]);
                }}
                className={`h-9 w-9 rounded-full border-2 active:opacity-70 ${
                  selected ? 'border-accent-primary' : 'border-transparent'
                }`}
              >
                <View
                  className="flex-1 m-0.5 rounded-full overflow-hidden"
                  style={{ backgroundColor: from }}
                >
                  <View
                    className="self-end w-1/2 h-full"
                    style={{ backgroundColor: to }}
                  />
                </View>
              </Pressable>
            );
          })}
          {([0, 1] as const).map((end) => (
            <FormInput
              key={end}
              testID={`share-gradient-hex-${end}`}
              value={gradientText[end]}
              onChangeText={(next) => {
                const typed: [string, string] = [...gradientText];
                typed[end] = next;
                setGradientText(typed);
                const normalized = normalizeHexColor(next);
                if (normalized && next.replace('#', '').length === 6) {
                  const colors: [string, string] = [...gradient];
                  colors[end] = normalized;
                  setGradient(colors);
                }
              }}
              onEndEditing={() => {
                const colors: [string, string] = [...gradient];
                colors[end] =
                  normalizeHexColor(gradientText[end]) ?? gradient[end];
                setGradient(colors);
                setGradientText(colors);
              }}
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={7}
              accessibilityLabel={
                end === 0
                  ? t('share.gradientStart', {
                      defaultValue: 'Gradient start color',
                    })
                  : t('share.gradientEnd', {
                      defaultValue: 'Gradient end color',
                    })
              }
              className="w-28"
            />
          ))}
        </View>
      ) : null}
      {background === 'photo' ? (
        <View className="flex-row gap-2 mb-4">
          <Button
            variant="secondary"
            className="flex-1 py-3 items-center"
            onPress={() => void choosePhoto()}
          >
            {t('activityShare.choosePhoto', { defaultValue: 'Choose photo' })}
          </Button>
          <Button
            variant="secondary"
            className="flex-1 py-3 items-center"
            onPress={() => void takePhoto()}
          >
            {t('activityShare.takePhoto', { defaultValue: 'Take photo' })}
          </Button>
        </View>
      ) : null}

      <View className="mb-4">
        {/* Where every detail is private, one switch turns them all on. */}
        {fields.every((field) => field.private)
          ? toggle(
              'all',
              t('share.showAll', { defaultValue: 'Show all' }),
              fields.every((field) => choices[field.id]),
              (next) =>
                setChoices((current) => ({
                  ...current,
                  ...Object.fromEntries(
                    fields.map((field) => [field.id, next])
                  ),
                }))
            )
          : null}
        {fields.map((field) =>
          toggle(
            field.id,
            fieldLabels[field.id] ?? field.id,
            !!choices[field.id],
            (next) =>
              setChoices((current) => ({ ...current, [field.id]: next })),
            field.private
          )
        )}
      </View>

      {nothingChosen ? (
        <Text className="text-text-secondary text-center mb-3">
          {t('share.chooseDetail', {
            defaultValue: 'Turn on what you want to share.',
          })}
        </Text>
      ) : null}
      <Button
        variant="primary"
        className="py-3.5 items-center mb-2"
        testID="share-image"
        accessibilityRole="button"
        disabled={unready || busy || photoPending}
        onPress={() =>
          void run(async () => {
            await shareActivityImage(image);
          })
        }
      >
        {t('activityShare.share', { defaultValue: 'Share image' })}
      </Button>
      <View className="flex-row gap-2 mb-2">
        <Button
          variant="secondary"
          className="flex-1 py-3 items-center"
          testID="share-save"
          accessibilityRole="button"
          disabled={unready || busy || photoPending}
          onPress={() => void run(save)}
        >
          {t('share.save', { defaultValue: 'Save to photos' })}
        </Button>
        <Button
          variant="secondary"
          className="flex-1 py-3 items-center"
          testID="share-copy-text"
          accessibilityRole="button"
          disabled={unready}
          onPress={() => {
            Clipboard.setString(cardText());
            Toast.show({
              type: 'success',
              text1: t('share.textCopied', { defaultValue: 'Text copied' }),
            });
          }}
        >
          {t('share.copyText', { defaultValue: 'Copy text' })}
        </Button>
      </View>
      <View className="flex-row gap-2">
        <Button
          variant="secondary"
          className="flex-1 py-3 items-center"
          testID="share-text"
          accessibilityRole="button"
          disabled={unready}
          onPress={() =>
            void run(async () => {
              await Share.share({ message: cardText(), title: fileName });
            })
          }
        >
          {t('share.shareText', { defaultValue: 'Share text' })}
        </Button>
        {/* Posting needs a profile; joining happens on the Social tab. */}
        {!noSocial && isAvailable && status?.profile ? (
          <Button
            variant="secondary"
            className="flex-1 py-3 items-center"
            testID="share-post"
            accessibilityRole="button"
            disabled={unready || busy || photoPending}
            onPress={() => void run(post)}
          >
            {t('share.postToSocial', { defaultValue: 'Post to Social' })}
          </Button>
        ) : null}
      </View>
      {social && !noSocial && isAvailable && status?.profile ? (
        <Button
          variant="secondary"
          className="py-3 items-center mt-2"
          testID="share-post-details"
          accessibilityRole="button"
          disabled={busy}
          onPress={postDetails}
        >
          {t('share.postDetails', { defaultValue: 'Post diary details' })}
        </Button>
      ) : null}
    </ScrollView>
  );
};

export default ShareCardEditor;
