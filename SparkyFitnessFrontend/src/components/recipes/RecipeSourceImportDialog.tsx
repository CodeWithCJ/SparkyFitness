import type React from 'react';
import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link2, Loader2 } from 'lucide-react';
import {
  RECIPE_SOURCE_IMAGE_TYPES,
  RECIPE_SOURCE_LIMITS,
  type ImportedRecipe,
  type RecipeSourceErrorCode,
  type RecipeSourceRequest,
} from '@workspace/shared';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { PausedRecipeNotice } from './PausedRecipeNotice';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  recipeSourceErrorCode,
  useRecipeSourceImport,
} from '@/hooks/Foods/useRecipeSourceImport';

interface RecipeSourceImportDialogProps {
  open: boolean;
  paused?: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called with the recipe read; the caller opens the meal editor with it. */
  onImported: (recipe: ImportedRecipe) => void;
}

type SourceTab = 'url' | 'text' | 'image';

const ERROR_DEFAULTS: Record<RecipeSourceErrorCode, string> = {
  INVALID_URL: 'Enter a web address starting with http:// or https://.',
  URL_BLOCKED: 'That address is on a private network and cannot be read.',
  FETCH_FAILED:
    'The page could not be reached. Check the address and try again.',
  NOT_HTML: 'That address is not a web page.',
  TOO_LARGE: 'That page is too large to read.',
  NO_RECIPE_FOUND: 'No recipe could be found there.',
  AI_UNAVAILABLE:
    'Set up an AI service in Settings to read recipes from text or photos.',
  AI_FAILED: 'The AI service could not read the recipe. Try again.',
  IMAGE_UNREADABLE:
    'That photo could not be read. Try a smaller JPEG, PNG or WebP.',
};

const readFileAsBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      resolve(result.slice(result.indexOf(',') + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

/**
 * Reads a recipe from a web link, pasted text or a photo. Nothing is saved
 * here: the recipe pre-fills the meal editor, where each ingredient is matched
 * to a food.
 */
export const RecipeSourceImportDialog: React.FC<
  RecipeSourceImportDialogProps
> = ({ open, paused = false, onOpenChange, onImported }) => {
  const { t } = useTranslation();
  const [tab, setTab] = useState<SourceTab>('url');
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);

  const [encoding, setEncoding] = useState(false);
  // The read the dialog is waiting on. Closing the dialog or changing the
  // source clears it, so a late answer never replaces a newer editor draft.
  const activeRead = useRef<number | null>(null);
  const readCount = useRef(0);

  const mutation = useRecipeSourceImport(() => undefined);

  // A read started before a pause must never open a new editor on resume.
  // The cleanup also invalidates a FileReader still encoding a photo on close.
  const { reset } = mutation;
  useLayoutEffect(() => {
    if (paused) reset();
    return () => {
      activeRead.current = null;
    };
  }, [open, paused, reset]);

  const send = (request: RecipeSourceRequest, read: number) => {
    mutation.mutate(request, {
      onSuccess: (recipe) => {
        if (activeRead.current !== read) return;
        activeRead.current = null;
        onImported(recipe);
        onOpenChange(false);
      },
    });
  };

  const submit = async () => {
    readCount.current += 1;
    const read = readCount.current;
    activeRead.current = read;
    if (tab === 'url') {
      send({ kind: 'url', url: url.trim() }, read);
    } else if (tab === 'text') {
      send({ kind: 'text', text: text.trim() }, read);
    } else if (photo) {
      setEncoding(true);
      setPhotoError(null);
      try {
        const image = await readFileAsBase64(photo);
        if (activeRead.current !== read) return;
        send(
          {
            kind: 'image',
            image,
            mimeType: photo.type as (typeof RECIPE_SOURCE_IMAGE_TYPES)[number],
          },
          read
        );
      } catch {
        if (activeRead.current === read) {
          setPhotoError(
            t('recipes.import.photoFailed', 'That photo could not be read.')
          );
        }
      } finally {
        setEncoding(false);
      }
    }
  };

  const errorText = (() => {
    if (!mutation.error) return null;
    const code = recipeSourceErrorCode(mutation.error);
    if (code) {
      return t(`recipes.import.errors.${code}`, ERROR_DEFAULTS[code]);
    }
    return t(
      'recipes.import.errors.generic',
      'The recipe could not be read. Try again.'
    );
  })();

  const canSubmit =
    !paused &&
    !mutation.isPending &&
    !encoding &&
    ((tab === 'url' && url.trim().length > 0) ||
      (tab === 'text' && text.trim().length > 0) ||
      (tab === 'image' && photo !== null));

  const choosePhoto = (file: File | null) => {
    setPhotoError(null);
    if (!file) {
      setPhoto(null);
      return;
    }
    if (!(RECIPE_SOURCE_IMAGE_TYPES as readonly string[]).includes(file.type)) {
      setPhoto(null);
      setPhotoError(
        t('recipes.import.photoType', 'Choose a JPEG, PNG, WebP or HEIC photo.')
      );
      return;
    }
    if (file.size > (RECIPE_SOURCE_LIMITS.imageMaxLength / 4) * 3) {
      setPhoto(null);
      setPhotoError(
        t('recipes.import.photoTooLarge', 'That photo is larger than 10 MB.')
      );
      return;
    }
    setPhoto(file);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          activeRead.current = null;
          mutation.reset();
        }
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {t('recipes.import.title', 'Import a recipe')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'recipes.import.description',
              'Read a recipe from a web page, text or a photo. You then match each ingredient to a food before saving.'
            )}
          </DialogDescription>
        </DialogHeader>
        {paused && <PausedRecipeNotice />}
        {/* Keep the file input mounted so the selected filename stays visible on resume. */}
        <fieldset
          disabled={paused}
          hidden={paused}
          className={paused ? 'hidden' : 'grid min-w-0 gap-4'}
        >
          <Tabs
            value={tab}
            onValueChange={(value) => {
              setTab(value as SourceTab);
              activeRead.current = null;
              mutation.reset();
            }}
          >
            <TabsList className="grid w-full grid-cols-3">
              <TabsTrigger value="url">
                {t('recipes.import.tabUrl', 'Web link')}
              </TabsTrigger>
              <TabsTrigger value="text">
                {t('recipes.import.tabText', 'Paste text')}
              </TabsTrigger>
              <TabsTrigger value="image">
                {t('recipes.import.tabPhoto', 'Photo')}
              </TabsTrigger>
            </TabsList>
            <TabsContent value="url" className="space-y-2">
              <Label htmlFor="recipeImportUrl">
                {t('recipes.import.urlLabel', 'Recipe web address')}
              </Label>
              <div className="relative">
                <Link2 className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  id="recipeImportUrl"
                  type="url"
                  inputMode="url"
                  className="pl-8"
                  placeholder="https://"
                  maxLength={RECIPE_SOURCE_LIMITS.urlMaxLength}
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                {t(
                  'recipes.import.urlHint',
                  'Your server opens the page, so the recipe site sees your server rather than your browser. Pages without recipe data are read by your AI service, if one is set up.'
                )}
              </p>
            </TabsContent>
            <TabsContent value="text" className="space-y-2">
              <Label htmlFor="recipeImportText">
                {t('recipes.import.textLabel', 'Recipe text')}
              </Label>
              <Textarea
                id="recipeImportText"
                rows={8}
                maxLength={RECIPE_SOURCE_LIMITS.textMaxLength}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder={t(
                  'recipes.import.textPlaceholder',
                  'Paste the ingredients and steps'
                )}
              />
              <p className="text-xs text-muted-foreground">
                {t('recipes.import.aiHint', 'Read by your AI service.')}
              </p>
            </TabsContent>
            <TabsContent value="image" className="space-y-2">
              <Label htmlFor="recipeImportPhoto">
                {t('recipes.import.photoLabel', 'Photo of a recipe')}
              </Label>
              <Input
                id="recipeImportPhoto"
                type="file"
                accept={RECIPE_SOURCE_IMAGE_TYPES.join(',')}
                onChange={(e) => choosePhoto(e.target.files?.[0] ?? null)}
              />
              {photoError ? (
                <p className="text-sm text-destructive">{photoError}</p>
              ) : null}
              <p className="text-xs text-muted-foreground">
                {t('recipes.import.aiHint', 'Read by your AI service.')}
              </p>
            </TabsContent>
          </Tabs>
          {errorText ? (
            <p className="text-sm text-destructive" role="alert">
              {errorText}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {t('common.cancel', 'Cancel')}
            </Button>
            <Button disabled={!canSubmit} onClick={() => void submit()}>
              {mutation.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : null}
              {t('recipes.import.submit', 'Read recipe')}
            </Button>
          </div>
        </fieldset>
      </DialogContent>
    </Dialog>
  );
};
