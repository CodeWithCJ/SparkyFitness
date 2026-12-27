import { useLayoutEffect, useRef, useState } from 'react';
import { Image, ScrollView, Text, View } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  RECIPE_SOURCE_LIMITS,
  type ImportedRecipe,
  type RecipeSourceErrorCode,
  type RecipeSourceRequest,
} from '@workspace/shared';
import {
  readRecipeSource,
  recipeSourceErrorCode,
} from '../services/api/recipeImportApi';
import {
  observeRecipeImportOwner,
  useRecipeImportAccess,
} from '../hooks/useRecipeImport';
import { useMobileFeatures } from '../hooks/useMobileFeatures';
import RecipeBookOffView from '../components/recipes/RecipeBookOffView';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import SegmentedControl from '../components/SegmentedControl';
import FormInput from '../components/FormInput';
import Button from '../components/ui/Button';
import { pickRecipePhoto, type PickedRecipePhoto } from '../utils/pickImage';
import type { RootStackScreenProps } from '../types/navigation';

type SourceKind = 'url' | 'text' | 'image';

/**
 * Reads a recipe from a web link, pasted text or a photo through the server.
 * Nothing is saved here: the recipe opens the meal editor, where each
 * ingredient line is matched to a food.
 */
export default function RecipeSourceImportScreen(
  props: RootStackScreenProps<'RecipeSourceImport'>
) {
  const scope = useRecipeImportAccess();
  return <RecipeSourceDraft key={scope} {...props} scope={scope} />;
}

function useSourceDraft() {
  const [kind, setKind] = useState<SourceKind>('url');
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState<PickedRecipePhoto | null>(null);
  return { kind, setKind, url, setUrl, text, setText, photo, setPhoto };
}

type SourceProps = RootStackScreenProps<'RecipeSourceImport'> & {
  scope: string | null;
};

// Keep the input for this owner. Unmount the reader on pause so a late
// result cannot navigate to an editor after a different read has started.
function RecipeSourceDraft(props: SourceProps) {
  const draft = useSourceDraft();
  return useMobileFeatures().isEnabled('recipeBook') ? (
    <RecipeSourceImportContent {...props} draft={draft} />
  ) : (
    <RecipeBookOffView paused={!!(draft.url || draft.text || draft.photo)} />
  );
}

function RecipeSourceImportContent({
  navigation,
  scope,
  draft,
}: SourceProps & { draft: ReturnType<typeof useSourceDraft> }) {
  const { kind, setKind, url, setUrl, text, setText, photo, setPhoto } = draft;
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const padding = useActiveWorkoutBarPadding('stack');
  const header = useScreenHeader({
    title: t('recipes.import.title', { defaultValue: 'Import a recipe' }),
    left: { kind: 'back' },
  });
  const [photoError, setPhotoError] = useState<string | null>(null);
  // A screen left while the server reads must not open the editor later.
  const leftScreen = useRef(false);
  // The account and server a read was asked under: a result that comes back
  // after either changed belongs to the previous account and is dropped.
  const queryClient = useQueryClient();
  const ownerRef = useRef<ReturnType<typeof observeRecipeImportOwner> | null>(
    null
  );
  useLayoutEffect(() => {
    leftScreen.current = false;
    return () => {
      leftScreen.current = true;
      ownerRef.current?.unsubscribe();
    };
  }, []);

  const mutation = useMutation({
    mutationFn: (request: RecipeSourceRequest) => readRecipeSource(request),
    onSuccess: (recipe: ImportedRecipe) => {
      if (leftScreen.current || !ownerRef.current?.isCurrent()) return;
      navigation.replace('MealAdd', { importedRecipe: recipe });
    },
  });

  const errorMessages: Record<RecipeSourceErrorCode, string> = {
    INVALID_URL: t('recipes.import.errors.INVALID_URL', {
      defaultValue: 'Enter a web address starting with http:// or https://.',
    }),
    URL_BLOCKED: t('recipes.import.errors.URL_BLOCKED', {
      defaultValue: 'That address is on a private network and cannot be read.',
    }),
    FETCH_FAILED: t('recipes.import.errors.FETCH_FAILED', {
      defaultValue:
        'The page could not be reached. Check the address and try again.',
    }),
    NOT_HTML: t('recipes.import.errors.NOT_HTML', {
      defaultValue: 'That address is not a web page.',
    }),
    TOO_LARGE: t('recipes.import.errors.TOO_LARGE', {
      defaultValue: 'That page is too large to read.',
    }),
    NO_RECIPE_FOUND: t('recipes.import.errors.NO_RECIPE_FOUND', {
      defaultValue: 'No recipe could be found there.',
    }),
    AI_UNAVAILABLE: t('recipes.import.errors.AI_UNAVAILABLE', {
      defaultValue:
        'Set up an AI service in Settings to read recipes from text or photos.',
    }),
    AI_FAILED: t('recipes.import.errors.AI_FAILED', {
      defaultValue: 'The AI service could not read the recipe. Try again.',
    }),
    IMAGE_UNREADABLE: t('recipes.import.errors.IMAGE_UNREADABLE', {
      defaultValue:
        'That photo could not be read. Try a smaller JPEG, PNG or WebP.',
    }),
  };
  const errorCode = mutation.error
    ? recipeSourceErrorCode(mutation.error)
    : null;
  const errorText = mutation.error
    ? errorCode
      ? errorMessages[errorCode]
      : t('recipes.import.errors.generic', {
          defaultValue: 'The recipe could not be read. Try again.',
        })
    : null;

  const choosePhoto = async (source: 'camera' | 'library') => {
    setPhotoError(null);
    mutation.reset();
    try {
      const result = await pickRecipePhoto(source);
      if (result.status === 'denied') {
        setPhotoError(
          t('recipes.import.cameraDenied', {
            defaultValue: 'Allow camera access in Settings to take a photo.',
          })
        );
        return;
      }
      if (result.status !== 'ok') return;
      if (result.image.base64.length > RECIPE_SOURCE_LIMITS.imageMaxLength) {
        setPhotoError(
          t('recipes.import.photoTooLarge', {
            defaultValue: 'That photo is larger than 10 MB.',
          })
        );
        return;
      }
      setPhoto(result.image);
    } catch {
      setPhotoError(
        t('recipes.import.photoFailed', {
          defaultValue: 'That photo could not be opened.',
        })
      );
    }
  };

  const canSubmit =
    !mutation.isPending &&
    ((kind === 'url' && url.trim().length > 0) ||
      (kind === 'text' && text.trim().length > 0) ||
      (kind === 'image' && photo !== null));

  const send = (request: RecipeSourceRequest) => {
    ownerRef.current?.unsubscribe();
    ownerRef.current = observeRecipeImportOwner(queryClient);
    mutation.mutate(request);
  };

  const submit = () => {
    if (!canSubmit) return;
    if (kind === 'url') send({ kind: 'url', url: url.trim() });
    else if (kind === 'text') send({ kind: 'text', text: text.trim() });
    else if (photo)
      send({
        kind: 'image',
        image: photo.base64,
        mimeType: 'image/jpeg',
      });
  };

  return (
    <View className="flex-1 bg-background">
      {header}
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          padding: 16,
          gap: 16,
          paddingBottom: insets.bottom + padding + 24,
        }}
      >
        {!scope ? (
          <Text className="text-text-secondary">
            {t('recipeImport.ownerOnly', {
              defaultValue:
                'Switch to your own profile to import or sync recipes.',
            })}
          </Text>
        ) : (
          <>
            <Text className="text-sm text-text-secondary">
              {t('recipes.import.description', {
                defaultValue:
                  'Read a recipe from a web page, text or a photo. You then match each ingredient to a food before saving.',
              })}
            </Text>
            <SegmentedControl
              segments={[
                {
                  key: 'url',
                  label: t('recipes.import.tabUrl', {
                    defaultValue: 'Web link',
                  }),
                },
                {
                  key: 'text',
                  label: t('recipes.import.tabText', {
                    defaultValue: 'Paste text',
                  }),
                },
                {
                  key: 'image',
                  label: t('recipes.import.tabPhoto', {
                    defaultValue: 'Photo',
                  }),
                },
              ]}
              activeKey={kind}
              onSelect={(next) => {
                setKind(next);
                mutation.reset();
              }}
            />
            {kind === 'url' ? (
              <View className="gap-2">
                <FormInput
                  accessibilityLabel={t('recipes.import.urlLabel', {
                    defaultValue: 'Recipe web address',
                  })}
                  placeholder="https://"
                  value={url}
                  onChangeText={setUrl}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  maxLength={RECIPE_SOURCE_LIMITS.urlMaxLength}
                  returnKeyType="go"
                  onSubmitEditing={submit}
                />
                <Text className="text-xs text-text-muted">
                  {t('recipes.import.urlHint', {
                    defaultValue:
                      'Your server opens the page, so the recipe site sees your server rather than your browser. Pages without recipe data are read by your AI service, if one is set up.',
                  })}
                </Text>
              </View>
            ) : null}
            {kind === 'text' ? (
              <View className="gap-2">
                <FormInput
                  accessibilityLabel={t('recipes.import.textLabel', {
                    defaultValue: 'Recipe text',
                  })}
                  placeholder={t('recipes.import.textPlaceholder', {
                    defaultValue: 'Paste the ingredients and steps',
                  })}
                  value={text}
                  onChangeText={setText}
                  multiline
                  textAlignVertical="top"
                  style={{ minHeight: 180 }}
                  maxLength={RECIPE_SOURCE_LIMITS.textMaxLength}
                />
                <Text className="text-xs text-text-muted">
                  {t('recipes.import.aiHint', {
                    defaultValue: 'Read by your AI service.',
                  })}
                </Text>
              </View>
            ) : null}
            {kind === 'image' ? (
              <View className="gap-3">
                {photo ? (
                  <Image
                    source={{ uri: photo.uri }}
                    className="h-56 w-full rounded-lg"
                    resizeMode="cover"
                    accessibilityLabel={t('recipes.import.photoLabel', {
                      defaultValue: 'Photo of a recipe',
                    })}
                  />
                ) : null}
                <View className="flex-row gap-2">
                  <Button
                    variant="secondary"
                    className="flex-1"
                    onPress={() => void choosePhoto('camera')}
                  >
                    {t('recipes.import.takePhoto', {
                      defaultValue: 'Take photo',
                    })}
                  </Button>
                  <Button
                    variant="secondary"
                    className="flex-1"
                    onPress={() => void choosePhoto('library')}
                  >
                    {t('recipes.import.choosePhoto', {
                      defaultValue: 'Choose photo',
                    })}
                  </Button>
                </View>
                {photoError ? (
                  <Text className="text-sm text-text-danger">{photoError}</Text>
                ) : null}
                <Text className="text-xs text-text-muted">
                  {t('recipes.import.aiHint', {
                    defaultValue: 'Read by your AI service.',
                  })}
                </Text>
              </View>
            ) : null}
            {errorText ? (
              <Text
                className="text-sm text-text-danger"
                accessibilityRole="alert"
              >
                {errorText}
              </Text>
            ) : null}
            <Button
              onPress={submit}
              disabled={!canSubmit}
              loading={mutation.isPending}
            >
              {t('recipes.import.submit', { defaultValue: 'Read recipe' })}
            </Button>
          </>
        )}
      </ScrollView>
    </View>
  );
}
