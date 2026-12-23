import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  runMealCopy,
  describeMealCopy,
  UnconfirmedMealCopy,
  type MealCopyChoice,
  type MealCopyRequest,
  type MealCopySelection,
} from '@workspace/shared';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { useAuth } from '@/hooks/useAuth';
import { fetchIdentityUser } from '@/api/Auth/auth';
import { HttpApiError } from '@/api/api';
import {
  canCopyMealsAtomically,
  submitMealCopy,
} from '@/api/Diary/foodEntryService';
import { mealTypeKeys } from '@/api/keys/diary';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { toast } from '@/hooks/use-toast';
import { generateClientId } from '@/utils/generateClientId';
import { getMealTypeLabels } from '@/utils/mealTypeLabels';
import type { MealTypeDefinition } from '@/types/diary';
import { useFoodEntryInvalidation } from '../useInvalidateKeys';

type Prompt = {
  scope: object;
  original?: MealCopyRequest;
  resolve: (choice: MealCopyChoice) => void;
};

export function useMealCopy<T>(
  selection: (input: T) => MealCopySelection,
  legacy: (input: T) => Promise<unknown>,
  notify = true
) {
  const { t } = useTranslation();
  const { activeUserId } = useActiveUser();
  const { user } = useAuth();
  const actor = user?.id;
  const client = useQueryClient();
  const invalidate = useFoodEntryInvalidation();
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const pending = useRef<Prompt | null>(null);
  const scope = useMemo(() => ({ actor, activeUserId }), [actor, activeUserId]);
  const active = useRef<object | null>(null);
  const isActive = () => active.current === scope;

  useEffect(() => {
    active.current = scope;
    return () => {
      active.current = null;
      pending.current?.resolve('cancel');
      pending.current = null;
    };
  }, [scope]);
  const answer = (choice: MealCopyChoice) => {
    pending.current?.resolve(choice);
    pending.current = null;
    setPrompt(null);
  };
  const ask = (original?: MealCopyRequest) =>
    new Promise<MealCopyChoice>((resolve) => {
      if (!isActive() || pending.current) return resolve('cancel');
      pending.current = { scope, original, resolve };
      setPrompt(pending.current);
    });
  const { mutate, isPending } = useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: async (input: T) => {
      if (!activeUserId || !actor) return null;
      const sameDiary = async () => {
        const identity = await fetchIdentityUser({ suppressErrorToast: true });
        return (
          identity.activeUserId === activeUserId &&
          identity.authenticatedUserId === actor
        );
      };
      let refresh: Promise<boolean | undefined> | undefined;
      try {
        const outcome = await runMealCopy(client, actor, {
          selection: selection(input),
          ownerId: activeUserId,
          newId: generateClientId,
          supportsAtomic: canCopyMealsAtomically,
          submit: submitMealCopy,
          choose: ask,
          confirmLegacy: async () => (await ask()) === 'new',
          legacy: () => legacy(input),
          isCurrent: async () =>
            isActive() && (await sameDiary()) && isActive(),
          status: (error) =>
            error instanceof HttpApiError ? error.status : undefined,
          refresh: () => {
            // Session cookies may have changed in another tab during the POST.
            // Retry only a failed identity read. A different diary is a
            // definitive answer, and a saved copy must never be sent again.
            refresh = sameDiary()
              .catch(() => sameDiary())
              .then((matches) => {
                if (matches) invalidate();
                return matches;
              })
              .catch(() => undefined);
          },
        });
        const verified = await refresh;
        if (!outcome || verified === false || !isActive()) return null;
        const summary = outcome.summary;
        const title = !summary
          ? t('diary.copySuccess', 'Entries copied successfully.')
          : t('mealCopy.result', {
              defaultValue:
                'Meals copied: {{copied}} · Empty meals skipped: {{skipped}}',
              copied: summary.copied,
              skipped: summary.skippedEmpty,
            });
        const notice = {
          title,
          description:
            [
              summary?.replayed &&
                t(
                  'mealCopy.replayed',
                  'Already saved. No additional entries were added.'
                ),
              verified === undefined &&
                t(
                  'mealCopy.refreshDiary',
                  'Refresh your diary before copying again.'
                ),
            ]
              .filter(Boolean)
              .join(' ') || undefined,
        };
        if (notify) toast(notice);
        return notice;
      } catch (error) {
        if ((await refresh) !== false && isActive())
          toast({
            variant: 'destructive',
            title:
              error instanceof UnconfirmedMealCopy
                ? t(
                    'mealCopy.uncertain',
                    'Copy unconfirmed. Check your diary or retry the original copy.'
                  )
                : t('diary.copyError', 'Failed to copy entries.'),
          });
        return null;
      }
    },
  });
  const original = prompt?.scope === scope ? prompt.original : undefined;
  const labels =
    original &&
    getMealTypeLabels(
      client.getQueryData<MealTypeDefinition[]>(mealTypeKeys.lists()) ?? [],
      t
    );
  const dialog = prompt?.scope === scope && (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) answer('cancel');
      }}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {original
              ? t('mealCopy.retryTitle', 'Retry original copy?')
              : t('mealCopy.legacyTitle', 'Older server detected')}
          </DialogTitle>
          <DialogDescription className="break-words">
            {original && labels ? (
              <>
                {describeMealCopy(
                  original,
                  labels,
                  t('mealCopy.all', 'All meals')
                )}
                <br />
                {original.kind === 'meal' && original.useCurrentTime
                  ? t('mealCopy.now', 'Use current time')
                  : t('mealCopy.times', 'Keep original times')}
                <br />
                <br />
                {t(
                  'mealCopy.warning',
                  'The original copy may already be saved. Retry it safely or start a new copy with your current selection. A new copy can add another serving.'
                )}
              </>
            ) : (
              t(
                'mealCopy.legacy',
                'This server may copy only part of your selection. Retrying can add duplicates. Check your diary before repeating a copy.'
              )
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => answer('cancel')}>
            {t('common.cancel', 'Cancel')}
          </Button>
          {original && (
            <Button onClick={() => answer('retry')}>
              {t('mealCopy.retry', 'Retry original copy')}
            </Button>
          )}
          <Button
            variant={original ? 'outline' : 'default'}
            onClick={() => answer('new')}
          >
            {original
              ? t('mealCopy.new', 'Start new copy')
              : t('mealCopy.continue', 'Continue')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
  return { mutate, isPending, dialog };
}
