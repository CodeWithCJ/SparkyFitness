import { useTranslation } from 'react-i18next';
import {
  useMutation,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import Toast from 'react-native-toast-message';
import {
  createFoodVariant,
  fetchFoodVariants,
  applyExplicitSharing,
  type CreateFoodVariantPayload,
  saveFood,
  type SaveFoodPayload,
  updateFood,
} from '../services/api/foodsApi';
import {
  createFoodEntry,
  type CreateFoodEntryPayload,
} from '../services/api/foodEntriesApi';
import { setFoodEntryImages } from '../services/api/entryImagesApi';
import { addLog } from '../services/LogService';
import { MAX_IMAGES, type ImageUploadArgs } from '../utils/pickerImages';
import {
  invalidateFoodCache,
  invalidateFoodCaches,
} from './invalidateFoodCache';
import { foodDetailQueryKey, foodVariantsQueryKey } from './queryKeys';
import { invalidateMealUsageCaches } from './useMeals';
import type { FoodEntry } from '../types/foodEntries';
import type { ExternalFoodVariant } from '../types/externalFoods';
import type { FoodItem, FoodVariantDetail } from '../types/foods';
import {
  baseServingVariantKey,
  hasDistinctMetricServingContext,
  servingVariantKey,
} from '../utils/foodDetails';
import { persistExternalVariants } from '../utils/persistExternalVariants';
import { accountGeneration } from '../offline/accountGeneration';
import {
  isServerKnownUnreachable,
  notifyOfflineFallbackUsed,
} from '../offline/connection';
import { queueAfterConnectionFailure } from '../offline/queueAfterFailure';
import {
  isPendingEntryId,
  isQueueableFoodEntry,
  pendingEntryId,
  queueFoodEntry,
} from '../offline/foodEntryHandOver';
import {
  findWaitingFood,
  isPendingFoodId,
  isQueueableFoodCreate,
  sharingNeedsServer,
  pendingFoodClientId,
  queueFoodCreate,
} from '../offline/foodCreateHandOver';
import { newUuid } from '../utils/ids';
import { serverMayBeDown } from '../utils/serverErrors';
import { ApiError } from '../services/api/errors';
import { TimeoutError } from '../utils/concurrency';

/**
 * The server could not be reached (not a 5xx, not a timeout that may have
 * gone through). A save that cannot be kept on the phone, such as a food with
 * a new unit, fails this way offline.
 */
function isUnreachable(error: unknown): boolean {
  return (
    !(error instanceof ApiError) &&
    !(error instanceof TimeoutError) &&
    serverMayBeDown(error)
  );
}

/** True for an entry that is waiting on the phone, not yet on the server. */
export function isPendingEntry(entry: Pick<FoodEntry, 'id'>): boolean {
  return isPendingEntryId(entry.id);
}

/**
 * A diary entry as it will read once uploaded, for the screens that carry on
 * with the entry they were handed. Its id is the replay key, marked pending.
 */
function pendingEntryFrom(
  clientId: string,
  payload: CreateFoodEntryPayload
): FoodEntry {
  return {
    id: pendingEntryId(clientId),
    food_id: payload.food_id,
    variant_id: payload.variant_id,
    meal_type: '',
    meal_type_id: payload.meal_type_id,
    quantity: payload.quantity,
    unit: payload.unit,
    notes: payload.notes,
    food_name: payload.food_name,
    brand_name: payload.brand_name,
    entry_date: payload.entry_date,
    entry_time: payload.entry_time,
    serving_size: payload.serving_size ?? payload.quantity,
    serving_unit: payload.serving_unit ?? payload.unit,
    calories: payload.calories ?? 0,
  };
}

/**
 * Logs an entry that needs nothing created first. It carries a replay key
 * from the first request on, so a request that reached the server but lost
 * its answer is logged once when it is sent again. When the server cannot be
 * reached the entry is kept on the phone and uploads later, never after a
 * timeout (the server may have it already).
 */
async function createOrQueueFoodEntry(
  payload: CreateFoodEntryPayload
): Promise<FoodEntry> {
  const clientId = newUuid();
  const startedUnder = accountGeneration();
  // A food that is itself still waiting to upload has no id on the server
  // yet: the entry goes up with the food, which the server answers with the
  // food it already made when the key is repeated.
  if (payload.food_id && isPendingFoodId(payload.food_id)) {
    const waiting = await findWaitingFood(pendingFoodClientId(payload.food_id));
    if (!waiting) throw new Error('The new food has been uploaded; try again');
    const { food_id: _foodId, variant_id: _variantId, ...entry } = payload;
    if (
      !(await queueFoodCreate(
        waiting.foodClientId,
        clientId,
        waiting.food,
        entry,
        startedUnder
      ))
    ) {
      throw new Error('Could not keep the entry on the phone');
    }
    return pendingEntryFrom(clientId, {
      ...payload,
      food_name: waiting.food.name,
      calories: waiting.food.calories,
    });
  }
  if (isServerKnownUnreachable() && isQueueableFoodEntry(payload)) {
    if (
      accountGeneration() === startedUnder &&
      (await queueFoodEntry(clientId, payload, startedUnder))
    ) {
      notifyOfflineFallbackUsed();
      return pendingEntryFrom(clientId, payload);
    }
    if (accountGeneration() !== startedUnder) {
      throw new Error('The account changed. Nothing was saved.');
    }
  }
  try {
    return await createFoodEntry({ ...payload, client_id: clientId });
  } catch (error) {
    const queued =
      isQueueableFoodEntry(payload) &&
      (await queueAfterConnectionFailure(
        error,
        () => queueFoodEntry(clientId, payload, startedUnder),
        startedUnder
      ));
    if (queued) return pendingEntryFrom(clientId, payload);
    throw error;
  }
}

export interface AddFoodEntryInput {
  saveFoodPayload?: SaveFoodPayload;
  /** The form has equivalent servings to save after the food: that needs the server. */
  hasEquivalentServings?: boolean;
  /** Complete serving snapshots captured by the form when Add was pressed. */
  deferredEquivalentVariants?: Omit<CreateFoodVariantPayload, 'food_id'>[];
  /** Reuse the food saved by this form's earlier attempt without another POST. */
  savedFood?: FoodItem;
  /**
   * A share choice the person made for the new food (#2435). If the server matched an existing
   * food of theirs instead of creating one, that food keeps its own sharing, so the choice is
   * applied to it after the save.
   */
  explicitSharing?: boolean;
  /**
   * Photos to upload with the food being created. Without this, a food created
   * from the diary saves with no picture even though the user attached one.
   */
  saveFoodImages?: ImageUploadArgs;
  saveThenCreateVariantPayload?: Omit<CreateFoodVariantPayload, 'food_id'>;
  /**
   * All external provider variants for the food being added.
   * After persisting missing variants, the hook matches the user's selected
   * variant (saveThenCreateVariantPayload or saveFoodPayload.serving_size/unit)
   * against the persisted food_variants to pick the correct variant_id.
   */
  externalVariants?: ExternalFoodVariant[];
  createEntryPayload: CreateFoodEntryPayload;
  /**
   * Photos for the diary entry itself, uploaded once the entry exists. A
   * failed upload never fails the log.
   */
  entryImages?: ImageUploadArgs;
  /** Also put `entryImages` first among the food's own photos. */
  alsoSetFoodImages?: boolean;
}

export type PhotoOutcome =
  | 'none'
  | 'saved'
  | 'skippedOffline'
  | 'entryFailed'
  | 'foodFailed'
  | 'foodFull';

/**
 * Uploads the photos picked while logging: to the entry, then to its food
 * when asked. Never throws, so the entry that already exists is neither
 * failed nor created again.
 */
async function attachEntryPhotos(
  queryClient: QueryClient,
  entry: FoodEntry,
  input: AddFoodEntryInput
): Promise<PhotoOutcome> {
  const photos = input.entryImages;
  if (!photos || photos.newUris.length === 0) return 'none';
  if (isPendingEntry(entry)) return 'skippedOffline';

  // A new entry carries the food's photos as the server holds them. Read them
  // before the upload replaces them: any other copy may be out of date, and
  // the food update deletes every photo left out of its order.
  const foodImages = entry.images;

  try {
    await setFoodEntryImages(entry.id, photos.order, photos.newUris);
  } catch (error) {
    void addLog('Entry photo upload failed after logging food', 'ERROR', [
      error instanceof Error ? error.message : String(error),
    ]);
    return 'entryFailed';
  }

  if (!input.alsoSetFoodImages) return 'saved';
  if (!entry.food_id || !Array.isArray(foodImages)) {
    void addLog(
      "Food photo not updated: the entry did not return the food's photos",
      'WARNING'
    );
    return 'foodFailed';
  }

  // The server keeps MAX_IMAGES and deletes every photo left out of the
  // order, so a food with no room keeps its photos and gets none of these.
  if (photos.order.length + foodImages.length > MAX_IMAGES) return 'foodFull';
  try {
    await updateFood(
      entry.food_id,
      {},
      { order: [...photos.order, ...foodImages], newUris: photos.newUris }
    );
  } catch (error) {
    void addLog('Food photo upload failed after logging food', 'ERROR', [
      error instanceof Error ? error.message : String(error),
    ]);
    return 'foodFailed';
  }
  invalidateFoodCaches(queryClient, entry.food_id);
  return 'saved';
}

interface UseAddFoodEntryOptions {
  onFoodSaved?: (food: FoodItem) => void;
  onSuccess?: (entry: FoodEntry, photoOutcome: PhotoOutcome) => void;
}

type StoredServingReference = Pick<
  FoodVariantDetail,
  'id' | 'serving_size' | 'serving_unit'
>;

const SELECTED_VARIANT_RESOLUTION_ERROR =
  'Could not uniquely resolve the selected serving variant';

/**
 * Resolve the stored variant for the user's selected serving. Prefer one exact
 * encoded unit; only fall back to one legacy unencoded unit. The server-returned
 * default is safe only when its normalized identity exactly matches selection.
 */
export async function resolveSelectedVariant(
  foodId: string,
  selectedServingSize: number,
  selectedServingUnit: string,
  defaultVariant:
    | {
        id?: string;
        serving_size: number;
        serving_unit: string;
      }
    | null
    | undefined
): Promise<StoredServingReference> {
  const selectedIdentity = {
    serving_size: selectedServingSize,
    serving_unit: selectedServingUnit,
  };
  const exactKey = servingVariantKey(selectedIdentity);
  const exactDefault =
    defaultVariant?.id && servingVariantKey(defaultVariant) === exactKey
      ? {
          id: defaultVariant.id,
          serving_size: defaultVariant.serving_size,
          serving_unit: defaultVariant.serving_unit,
        }
      : undefined;

  let allVariants: FoodVariantDetail[];
  try {
    allVariants = await fetchFoodVariants(foodId);
  } catch {
    if (exactDefault) return exactDefault;
    throw new Error(SELECTED_VARIANT_RESOLUTION_ERROR);
  }

  const exactMatches = allVariants.filter(
    (variant) => servingVariantKey(variant) === exactKey
  );
  if (exactMatches.length === 1) return exactMatches[0];
  if (exactDefault) return exactDefault;
  if (exactMatches.length > 1) {
    throw new Error(SELECTED_VARIANT_RESOLUTION_ERROR);
  }

  const baseKey = baseServingVariantKey(selectedIdentity);
  const legacyMatches = allVariants.filter(
    (variant) =>
      !hasDistinctMetricServingContext(variant) &&
      baseServingVariantKey(variant) === baseKey
  );
  if (legacyMatches.length === 1) return legacyMatches[0];

  throw new Error(SELECTED_VARIANT_RESOLUTION_ERROR);
}

export function useAddFoodEntry(options?: UseAddFoodEntryOptions) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  const createEntry = async (input: AddFoodEntryInput): Promise<FoodEntry> => {
    if (input.saveFoodPayload) {
      const saveFoodPayload = input.saveFoodPayload;
      // A plain new food can be kept on the phone and uploaded later with
      // its entry. Both carry replay keys from the first request on.
      const foodClientId = newUuid();
      const entryClientId = newUuid();
      const startedUnder = accountGeneration();
      const queueable =
        !input.savedFood &&
        !sharingNeedsServer(saveFoodPayload, input.explicitSharing) &&
        isQueueableFoodCreate({
          food: saveFoodPayload,
          hasImages: Boolean(input.saveFoodImages),
          hasExtraServings: Boolean(
            input.saveThenCreateVariantPayload ||
            input.hasEquivalentServings ||
            input.deferredEquivalentVariants?.length ||
            (input.externalVariants && input.externalVariants.length > 0)
          ),
        });
      let saved: FoodItem;
      if (input.savedFood) {
        saved = input.savedFood;
      } else {
        if (isServerKnownUnreachable() && queueable) {
          if (
            accountGeneration() === startedUnder &&
            (await queueFoodCreate(
              foodClientId,
              entryClientId,
              saveFoodPayload,
              input.createEntryPayload,
              startedUnder
            ))
          ) {
            notifyOfflineFallbackUsed();
            return pendingEntryFrom(entryClientId, {
              ...input.createEntryPayload,
              food_name: saveFoodPayload.name,
              brand_name: saveFoodPayload.brand ?? undefined,
              serving_size: saveFoodPayload.serving_size,
              serving_unit: saveFoodPayload.serving_unit,
              calories: saveFoodPayload.calories,
            });
          }
          if (accountGeneration() !== startedUnder) {
            throw new Error('The account changed. Nothing was saved.');
          }
        }
        try {
          saved = await saveFood(
            queueable
              ? { ...saveFoodPayload, client_id: foodClientId }
              : saveFoodPayload,
            input.saveFoodImages
          );
        } catch (error) {
          const entry = input.createEntryPayload;
          const queued =
            queueable &&
            (await queueAfterConnectionFailure(
              error,
              () =>
                queueFoodCreate(
                  foodClientId,
                  entryClientId,
                  saveFoodPayload,
                  entry,
                  startedUnder
                ),
              startedUnder
            ));
          if (queued) {
            return pendingEntryFrom(entryClientId, {
              ...entry,
              food_name: saveFoodPayload.name,
              brand_name: saveFoodPayload.brand ?? undefined,
              serving_size: saveFoodPayload.serving_size,
              serving_unit: saveFoodPayload.serving_unit,
              calories: saveFoodPayload.calories,
            });
          }
          throw error;
        }
        const beforeSharing = saved;
        saved = await applyExplicitSharing(saved, input.explicitSharing);
        // The sharing of a matched food changed: search rows and the library show it.
        if (saved !== beforeSharing)
          invalidateFoodCaches(queryClient, saved.id);
        options?.onFoodSaved?.(saved);
      }

      let variantId = saved.default_variant?.id;
      let unit = input.createEntryPayload.unit;

      if (input.saveThenCreateVariantPayload) {
        const createdVariant = await createFoodVariant({
          food_id: saved.id,
          ...input.saveThenCreateVariantPayload,
        });
        variantId = createdVariant.id;
        unit = createdVariant.serving_unit;
      }

      // Persist any missing external provider variants.
      await persistExternalVariants(saved, input.externalVariants);

      // If the user selected a non-default external serving, resolve the
      // persisted row and use both its id and actual stored unit. This also
      // handles one unambiguous legacy row without metric context.
      if (!input.saveThenCreateVariantPayload) {
        const selectedServingSize = input.saveFoodPayload.serving_size;
        const selectedServingUnit = input.saveFoodPayload.serving_unit;
        const resolvedVariant = await resolveSelectedVariant(
          saved.id,
          selectedServingSize,
          selectedServingUnit,
          saved.default_variant
        );
        variantId = resolvedVariant.id;
        unit = resolvedVariant.serving_unit;
      }

      if (!variantId) {
        throw new Error(
          'Server did not return a variant ID for the saved food'
        );
      }

      // The food is on the server now; if only the entry cannot reach it,
      // the entry is kept on the phone like any other.
      return createOrQueueFoodEntry({
        ...input.createEntryPayload,
        food_id: saved.id,
        variant_id: variantId,
        unit,
      });
    }
    return createOrQueueFoodEntry(input.createEntryPayload);
  };

  const mutation = useMutation({
    mutationFn: async (input: AddFoodEntryInput) => {
      const entry = await createEntry(input);
      const photoOutcome = await attachEntryPhotos(queryClient, entry, input);
      return { entry, photoOutcome };
    },
    onMutate: () => accountGeneration(),
    onSuccess: async ({ entry, photoOutcome }, input, startedUnder) => {
      const equivalents = input.deferredEquivalentVariants;
      if (equivalents?.length) {
        if (startedUnder !== accountGeneration()) return;
        const foodId = entry.food_id;
        // The diary entry already succeeded. Wait for every extra serving,
        // but do not report the diary write as failed if an extra write fails.
        const results =
          foodId && !isPendingFoodId(foodId) && !isPendingEntry(entry)
            ? await Promise.allSettled(
                equivalents.map(async (variant) =>
                  createFoodVariant({ ...variant, food_id: foodId })
                )
              )
            : [];
        if (startedUnder !== accountGeneration()) return;

        // A failed response may still represent a committed write.
        // Refresh the food's serving list and detail cache. Invalidate search
        // and library roots because the food may appear under multiple terms.
        // invalidateCache below also invalidates the general foods cache.
        if (foodId && !isPendingFoodId(foodId)) {
          for (const queryKey of [
            foodVariantsQueryKey(foodId),
            foodDetailQueryKey(foodId),
            ['foodSearch'],
            ['foodsLibrary'],
          ]) {
            void queryClient.invalidateQueries({ queryKey });
          }
        }

        if (
          results.length !== equivalents.length ||
          results.some((result) => result.status === 'rejected')
        ) {
          Toast.show({
            type: 'error',
            text1: t('foodEntryAdd.errors.equivalentsNotSaved', {
              defaultValue: 'Some equivalent units could not be saved',
            }),
          });
        }
      }
      if (isPendingEntry(entry)) {
        Toast.show({
          type: 'info',
          text1: t('foodEntryAdd.queued', {
            defaultValue: 'Saved on this phone',
          }),
          text2:
            photoOutcome === 'skippedOffline'
              ? t('foodEntryAdd.queuedPhotoNotSaved', {
                  defaultValue:
                    'The photo was not saved. Add it from the entry once it uploads.',
                })
              : t('foodEntryAdd.queuedMessage', {
                  defaultValue: 'It uploads when your server can be reached.',
                }),
        });
      } else if (photoOutcome === 'entryFailed') {
        Toast.show({
          type: 'error',
          text1: t('foodEntryAdd.errors.entryPhotoNotSaved', {
            defaultValue: 'Entry logged, but the photo could not be saved',
          }),
        });
      } else if (photoOutcome === 'foodFailed') {
        Toast.show({
          type: 'error',
          text1: t('foodEntryAdd.errors.foodPhotoNotSaved', {
            defaultValue: 'Photo saved to this entry, but not to the food',
          }),
        });
      } else if (photoOutcome === 'foodFull') {
        Toast.show({
          type: 'info',
          text1: t('foodEntryAdd.errors.foodPhotosFull', {
            defaultValue:
              'Photo saved to this entry. The food has no room for more photos.',
          }),
        });
      }
      // The Diary reloads the day, which also counts an entry still waiting.
      invalidateCache(entry.entry_date);
      if (entry.meal_id) {
        invalidateMealUsageCaches(queryClient);
      }
      options?.onSuccess?.(entry, photoOutcome);
    },
    onError: (error) => {
      const text2 =
        error instanceof Error &&
        error.message === SELECTED_VARIANT_RESOLUTION_ERROR
          ? t('foodEntryAdd.errors.chooseDifferentServing', {
              defaultValue: 'Choose a different serving.',
            })
          : isUnreachable(error)
            ? t('foodEntryAdd.errors.needsConnection', {
                defaultValue:
                  'This needs a connection to your server. Try again when you are back online.',
              })
            : t('foodEntryAdd.errors.tryAgain', {
                defaultValue: 'Please try again.',
              });
      Toast.show({
        type: 'error',
        text1: t('foodEntryAdd.errors.failedToAddFood', {
          defaultValue: 'Failed to add food',
        }),
        text2,
      });
    },
  });

  const invalidateCache = (date: string) => {
    invalidateFoodCache(queryClient, date);
  };

  return {
    addEntry: mutation.mutate,
    addEntryAsync: (input: AddFoodEntryInput) =>
      mutation.mutateAsync(input).then(({ entry }) => entry),
    isPending: mutation.isPending,
    invalidateCache,
  };
}
