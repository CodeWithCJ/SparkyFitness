import { useEffect, useRef, useState } from 'react';
import { useOnChange } from '@/hooks/useOnChange';
import { useTranslation } from 'react-i18next';
import {
  isRecipeImportProviderType,
  type RecipeImportPreview,
  type RecipeImportPreviewRequest,
} from '@workspace/shared';
import { useRecipeImportBrowserQueries } from '@/hooks/Foods/useRecipeImportQueries';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import RecipeImportReview from './RecipeImportReview';
import RecipeImportSavedMappings from './RecipeImportSavedMappings';
import RecipeImportSearchResult from './RecipeImportSearchResult';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenMeal: (mealId: string) => void;
  initialRecipe?: RecipeImportPreviewRequest;
}

export default function RecipeImportDialog({
  open,
  onOpenChange,
  onOpenMeal,
  initialRecipe,
}: Props) {
  const { t } = useTranslation();
  const { isActingOnBehalf, activeUserId } = useActiveUser();
  const backToSearchRef = useRef<(() => void) | null>(null);
  if (!open || isActingOnBehalf || !activeUserId) return null;
  return (
    <Dialog
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen && backToSearchRef.current) {
          backToSearchRef.current();
          return;
        }
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent
        requireConfirmation
        className="max-w-5xl max-h-[90vh] overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>
            {t('recipeImport.title', 'Import recipe ingredients')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'recipeImport.description',
              'Create a reusable meal from a recipe using nutrient-backed foods. Mealie nutrition sync is a separate action after saving.'
            )}
          </DialogDescription>
        </DialogHeader>
        <RecipeImportBrowser
          key={`${activeUserId}:${initialRecipe?.providerId}:${initialRecipe?.recipeSlug}`}
          ownerId={activeUserId}
          onOpenMeal={onOpenMeal}
          initialRecipe={initialRecipe}
          backToSearchRef={backToSearchRef}
        />
      </DialogContent>
    </Dialog>
  );
}

function RecipeImportBrowser({
  ownerId,
  onOpenMeal,
  initialRecipe,
  backToSearchRef,
}: {
  ownerId: string;
  onOpenMeal: (mealId: string) => void;
  initialRecipe?: RecipeImportPreviewRequest;
  backToSearchRef: React.MutableRefObject<(() => void) | null>;
}) {
  const { t } = useTranslation();
  const [providerId, setProviderId] = useState(initialRecipe?.providerId ?? '');
  const [initialDismissed, setInitialDismissed] = useState(false);
  const [search, setSearch] = useState('');
  const [submittedSearch, setSubmittedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [preview, setPreview] = useState<RecipeImportPreview | null>(null);
  const [manualBusy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Error | null>(null);
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current += 1;
    },
    []
  );
  const { providers, recipes, previewRecipe, initialPreview } =
    useRecipeImportBrowserQueries(
      ownerId,
      providerId,
      submittedSearch,
      page,
      initialDismissed ? undefined : initialRecipe
    );
  const recipeProviders = (providers.data ?? []).filter(
    (provider) =>
      isRecipeImportProviderType(provider.provider_type) &&
      'user_id' in provider &&
      provider.user_id === ownerId
  );
  const selectedProvider = recipeProviders.find(
    (provider) => provider.id === providerId
  );
  const providerAvailable = !!selectedProvider?.is_active;
  const providerUnavailable = providers.isSuccess && !providerAvailable;
  useOnChange([providerId, providerUnavailable], () => {
    if (!providerUnavailable) return;
    setPreview(null);
    setBusy(false);
    setInitialDismissed(true);
  });
  useEffect(() => {
    if (providerUnavailable) generation.current += 1;
  }, [providerId, providerUnavailable]);
  const busy =
    providerAvailable &&
    (manualBusy ||
      (initialRecipe?.providerId === providerId && initialPreview.isFetching));
  const retainedPreview =
    preview ??
    (!initialDismissed && !initialPreview.isFetching
      ? initialPreview.data
      : null);
  const activePreview =
    providerAvailable && retainedPreview?.providerId === providerId
      ? retainedPreview
      : null;

  useEffect(() => {
    backToSearchRef.current = activePreview
      ? () => {
          setInitialDismissed(true);
          setPreview(null);
        }
      : null;
    return () => {
      backToSearchRef.current = null;
    };
  }, [activePreview, backToSearchRef]);

  async function choose(recipeSlug: string) {
    setInitialDismissed(true);
    const request = ++generation.current;
    setBusy(true);
    setFailure(null);
    try {
      const result = await previewRecipe({ providerId, recipeSlug });
      if (generation.current === request) setPreview(result);
    } catch (error) {
      if (generation.current === request)
        setFailure(
          error instanceof Error
            ? error
            : new Error(
                t(
                  'recipeImport.previewFailed',
                  'The recipe could not be loaded. Try again.'
                )
              )
        );
    } finally {
      if (generation.current === request) setBusy(false);
    }
  }

  if (activePreview)
    return (
      <RecipeImportReview
        key={`${activePreview.providerId}:${activePreview.recipeSlug}:${activePreview.sourceFingerprint}`}
        preview={activePreview}
        onBack={() => {
          setInitialDismissed(true);
          setPreview(null);
        }}
        onOpenMeal={onOpenMeal}
      />
    );
  return (
    <div className="space-y-4">
      <div>
        <Label htmlFor="recipe-import-provider">
          {t('recipeImport.provider', 'Mealie provider')}
        </Label>
        <select
          id="recipe-import-provider"
          className="w-full rounded-md border border-input bg-background p-2"
          value={providerId}
          onChange={(event) => {
            setInitialDismissed(true);
            generation.current += 1;
            setProviderId(event.target.value);
            setPreview(null);
            setPage(1);
            setBusy(false);
            setFailure(null);
          }}
        >
          <option value="">
            {t('recipeImport.selectProvider', 'Choose a recipe provider')}
          </option>
          {recipeProviders.map((provider) => (
            <option key={provider.id} value={provider.id}>
              {provider.provider_name}
              {!provider.is_active &&
                ` (${t('recipeImport.inactive', 'Inactive')})`}
            </option>
          ))}
        </select>
      </div>
      {providers.isPending && (
        <p role="status">
          {t('recipeImport.loadingProviders', 'Loading providers…')}
        </p>
      )}
      {providers.error && <p role="alert">{providers.error.message}</p>}
      {providers.isSuccess && recipeProviders.length === 0 && (
        <p>
          {t(
            'recipeImport.configureProvider',
            'Add an active personal Mealie or Tandoor provider in Settings → External Providers first.'
          )}
        </p>
      )}
      {selectedProvider && (
        <>
          <RecipeImportSavedMappings
            key={providerId}
            providerId={providerId}
            ownerId={ownerId}
          />
          {!selectedProvider.is_active && (
            <p>
              {t(
                'recipeImport.inactiveManagement',
                'Activate this provider in Settings to import recipes. Saved choices can still be managed here.'
              )}
            </p>
          )}
          {selectedProvider.is_active && (
            <>
              <form
                className="flex gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  setSubmittedSearch(search.trim());
                  setPage(1);
                }}
              >
                <Input
                  aria-label={t(
                    'recipeImport.searchRecipes',
                    'Search Mealie recipes'
                  )}
                  maxLength={200}
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
                <Button type="submit">
                  {t('recipeImport.search', 'Search')}
                </Button>
              </form>
              {(recipes.isPending || busy) && (
                <p role="status">
                  {t('recipeImport.loadingRecipes', 'Loading recipes…')}
                </p>
              )}
              {recipes.error && <p role="alert">{recipes.error.message}</p>}
              {failure && <p role="alert">{failure.message}</p>}
              {!initialDismissed && initialPreview.error && (
                <p role="alert">{initialPreview.error.message}</p>
              )}
              <ul className="space-y-2">
                {recipes.data?.items.map((recipe) => (
                  <li key={recipe.slug}>
                    {recipe.food ? (
                      <RecipeImportSearchResult
                        recipe={recipe}
                        disabled={busy}
                        onChoose={() => void choose(recipe.slug)}
                      />
                    ) : (
                      <Button
                        className="w-full justify-start"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void choose(recipe.slug)}
                      >
                        {recipe.name}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
              {recipes.isSuccess && recipes.data.items.length === 0 && (
                <p>{t('recipeImport.noRecipes', 'No recipes found.')}</p>
              )}
              <div className="flex items-center gap-3">
                <Button
                  variant="outline"
                  disabled={page === 1 || busy || recipes.isFetching}
                  onClick={() => setPage((previous) => previous - 1)}
                >
                  {t('common.previous', 'Previous')}
                </Button>
                <span>{t('recipeImport.page', 'Page {{page}}', { page })}</span>
                <Button
                  variant="outline"
                  disabled={
                    !recipes.data?.pagination.hasMore ||
                    busy ||
                    recipes.isFetching
                  }
                  onClick={() => setPage((previous) => previous + 1)}
                >
                  {t('common.next', 'Next')}
                </Button>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
