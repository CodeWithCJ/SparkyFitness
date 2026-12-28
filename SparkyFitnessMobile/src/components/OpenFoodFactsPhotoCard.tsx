import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useMutation } from '@tanstack/react-query';
import Toast from 'react-native-toast-message';
import type { FoodPhotoLookupStatus } from '@workspace/shared';
import Button from './ui/Button';
import SafeImage from './SafeImage';
import { findOpenFoodFactsPhoto, updateFood } from '../services/api/foodsApi';

interface OpenFoodFactsPhotoCardProps {
  foodId: string;
  /** Called with the food's saved photos once a picture has been added. */
  onPhotoAdded: (images: string[]) => void;
}

/**
 * For one of the person's own foods with no picture but a barcode (#3287):
 * looks the product up on Open Food Facts when asked and offers its picture.
 * Nothing is saved until the picture is accepted.
 */
const OpenFoodFactsPhotoCard: React.FC<OpenFoodFactsPhotoCardProps> = ({
  foodId,
  onPhotoAdded,
}) => {
  const { t } = useTranslation();
  const [offered, setOffered] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<FoodPhotoLookupStatus | null>(null);

  const lookup = useMutation({
    mutationFn: () => findOpenFoodFactsPhoto(foodId),
    onSuccess: (result) => {
      setOutcome(result.status);
      setOffered(result.status === 'found' ? result.image_url : null);
    },
    onError: () => {
      Toast.show({
        type: 'error',
        text1: t('foodDetail.offPhoto.failed', {
          defaultValue: 'Could not look up a photo',
        }),
        text2: t('common.tryAgain', { defaultValue: 'Please try again.' }),
      });
    },
  });

  // The offer can be old: a photo may have been added elsewhere, or the
  // barcode changed. Ask again at the moment of saving and use that answer,
  // so a newer photo is never replaced and the picture matches the product.
  const save = useMutation({
    mutationFn: async (acceptedUrl: string) => {
      const fresh = await findOpenFoodFactsPhoto(foodId);
      if (fresh.status !== 'found' || !fresh.image_url) {
        return { saved: false as const, status: fresh.status, nextUrl: null };
      }
      // A different picture than the one shown was not accepted: show it.
      if (fresh.image_url !== acceptedUrl) {
        return {
          saved: false as const,
          status: fresh.status,
          nextUrl: fresh.image_url,
        };
      }
      const updated = await updateFood(foodId, { images: [acceptedUrl] });
      return {
        saved: true as const,
        updated,
        imageUrl: acceptedUrl,
      };
    },
    onSuccess: (result) => {
      if (!result.saved) {
        setOffered(result.nextUrl);
        setOutcome(result.status);
        return;
      }
      setOffered(null);
      const { updated, imageUrl } = result;
      onPhotoAdded(
        Array.isArray(updated.images) && updated.images.length > 0
          ? updated.images
          : [imageUrl]
      );
      Toast.show({
        type: 'success',
        text1: t('foodDetail.offPhoto.added', {
          defaultValue: 'Photo added',
        }),
      });
    },
    onError: () => {
      Toast.show({
        type: 'error',
        text1: t('foodDetail.offPhoto.saveFailed', {
          defaultValue: 'Could not save the photo',
        }),
        text2: t('common.tryAgain', { defaultValue: 'Please try again.' }),
      });
    },
  });

  const message =
    outcome === 'not_found'
      ? t('foodDetail.offPhoto.notFound', {
          defaultValue: 'Open Food Facts has no photo of this product.',
        })
      : outcome === 'has_photo'
        ? t('foodDetail.offPhoto.hasPhoto', {
            defaultValue:
              'This food already has a photo. Reopen it to see the photo.',
          })
        : outcome === 'unavailable'
          ? t('foodDetail.offPhoto.unavailable', {
              defaultValue:
                'Open Food Facts could not be asked. Check that it is switched on in your food providers.',
            })
          : null;

  return (
    <View className="bg-surface rounded-xl p-4 gap-3" testID="off-photo-card">
      <Text className="text-text-secondary text-sm">
        {t('foodDetail.offPhoto.title', {
          defaultValue: 'This food has no photo',
        })}
      </Text>

      {offered ? (
        <>
          <SafeImage
            source={{ uri: offered, headers: {} }}
            style={{ width: '100%', height: 200, borderRadius: 12 }}
            contentFit="contain"
          />
          <View className="flex-row gap-2">
            <Button
              variant="outline"
              className="flex-1"
              onPress={() => setOffered(null)}
              disabled={save.isPending}
            >
              {t('foodDetail.offPhoto.skip', { defaultValue: 'No thanks' })}
            </Button>
            <Button
              variant="primary"
              className="flex-1"
              onPress={() => save.mutate(offered)}
              disabled={save.isPending}
              testID="off-photo-use"
            >
              {save.isPending
                ? t('common.saving', { defaultValue: 'Saving…' })
                : t('foodDetail.offPhoto.use', {
                    defaultValue: 'Use this photo',
                  })}
            </Button>
          </View>
        </>
      ) : (
        <>
          {message ? (
            <Text className="text-text-secondary text-sm">{message}</Text>
          ) : null}
          <Button
            variant="outline"
            onPress={() => lookup.mutate()}
            disabled={lookup.isPending}
            testID="off-photo-find"
          >
            {lookup.isPending
              ? t('foodDetail.offPhoto.finding', {
                  defaultValue: 'Looking...',
                })
              : t('foodDetail.offPhoto.find', {
                  defaultValue: 'Find a photo on Open Food Facts',
                })}
          </Button>
        </>
      )}
    </View>
  );
};

export default OpenFoodFactsPhotoCard;
