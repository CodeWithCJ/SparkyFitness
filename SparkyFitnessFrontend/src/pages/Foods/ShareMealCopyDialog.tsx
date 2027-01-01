import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link2, XCircle } from 'lucide-react';
import { MEAL_SHARE_DEFAULT_DAYS } from '@workspace/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { toast } from '@/hooks/use-toast';
import { usePreferences } from '@/contexts/PreferencesContext';
import {
  mealShareErrorText,
  useCreateMealShare,
  useMealShareStatus,
  useRevokeMealShare,
} from '@/hooks/Foods/useMealShares';
import { sharedMealLink } from './mealShareLinks';

interface ShareMealCopyDialogProps {
  meal: { id: string; name: string } | null;
  onOpenChange: (open: boolean) => void;
}

/**
 * Makes a link that gives someone else their own copy of a meal, and shows the
 * live link again for copying (the server keeps the code encrypted). A meal has
 * one live link: making a new one stops the old one.
 */
const ShareMealCopyDialog = ({
  meal,
  onOpenChange,
}: ShareMealCopyDialogProps) => {
  const { t } = useTranslation();
  const { formatDate } = usePreferences();
  const status = useMealShareStatus(meal?.id ?? null);
  const create = useCreateMealShare();
  const revoke = useRevokeMealShare();
  const [failure, setFailure] = useState<string | null>(null);
  const busy = create.isPending || revoke.isPending;
  // The status query is the only source of the live link: a new link is
  // written into it, so a later refresh can replace or clear what is shown.
  const known = status.isSuccess;
  const active = known && status.data.active;
  const code = active ? status.data.code : null;
  const expiresAt = active ? status.data.expires_at : null;
  const link = code ? sharedMealLink(window.location.origin, code) : null;

  const close = (open: boolean) => {
    if (!open) setFailure(null);
    onOpenChange(open);
  };

  const makeLink = () => {
    if (!meal) return;
    setFailure(null);
    create.mutate(meal.id, {
      onError: (error) => setFailure(mealShareErrorText(t, error)),
    });
  };

  const stopLink = () => {
    if (!meal) return;
    setFailure(null);
    revoke.mutate(
      { mealId: meal.id, linkId: status.data?.link_id ?? null },
      {
        onError: (error) => setFailure(mealShareErrorText(t, error)),
      }
    );
  };

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      toast({ title: t('mealShare.copied', 'Link copied') });
    } catch {
      toast({
        title: t('mealShare.copyFailed', 'Could not copy'),
        variant: 'destructive',
      });
    }
  };

  return (
    <Dialog open={!!meal} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t('mealShare.title', 'Share a copy of {{name}}', {
              name: meal?.name ?? '',
            })}
          </DialogTitle>
          <DialogDescription>
            {t(
              'mealShare.description',
              'Anyone signed in to this server who has the link can add their own copy of this meal, so send it only to people you want to have it. The copy includes its notes, photos, recipe steps and source link, with copies of the foods you made. They can change their copy freely; yours stays as it is. Later changes to your meal are not included.'
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3" data-testid="meal-share-panel">
          {status.isPending && (
            <p
              className="text-sm text-muted-foreground"
              data-testid="meal-share-loading"
            >
              {t('mealShare.loadingStatus', 'Checking for a live link…')}
            </p>
          )}
          {status.isError && (
            <div className="flex items-center gap-2" role="alert">
              <p className="text-sm text-destructive">
                {t(
                  'mealShare.statusFailed',
                  'Could not check whether this meal has a live link.'
                )}
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void status.refetch()}
              >
                {t('mealShare.retry', 'Try again')}
              </Button>
            </div>
          )}
          {known && (
            <p className="text-sm text-muted-foreground">
              {active && expiresAt
                ? t('mealShare.active', 'A link works until {{when}}.', {
                    when: formatDate(expiresAt),
                  })
                : t('mealShare.none', 'No link is active.')}
            </p>
          )}
          {active && !link && (
            <p className="text-sm" data-testid="meal-share-hidden">
              {t(
                'mealShare.notShown',
                'This link was made before links could be shown again. Make a new link to get one you can copy.'
              )}
            </p>
          )}
          {link && (
            <div className="space-y-2 rounded-md border p-3">
              <div className="flex gap-2">
                <Input
                  readOnly
                  value={link}
                  aria-label={t('mealShare.link', 'Share link')}
                />
                <Button
                  variant="outline"
                  size="icon"
                  onClick={() => void copy()}
                  aria-label={t('mealShare.copyLink', 'Copy link')}
                >
                  <Link2 className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}
          {active && (
            <p className="text-xs text-muted-foreground">
              {t(
                'mealShare.replaces',
                'Making a new link stops this one, so anyone who has not used it yet needs the new link.'
              )}
            </p>
          )}
          {failure && (
            <p className="text-sm text-destructive" role="alert">
              {failure}
            </p>
          )}
        </div>
        <DialogFooter className="flex-wrap gap-2">
          {active && (
            <Button variant="outline" onClick={stopLink} disabled={busy}>
              <XCircle className="mr-2 h-4 w-4" />
              {t('mealShare.stop', 'Stop the link')}
            </Button>
          )}
          <Button onClick={makeLink} disabled={busy || !meal || !known}>
            {active
              ? t('mealShare.newLink', 'Make a new link')
              : t('mealShare.create', 'Make a link ({{days}} days)', {
                  days: MEAL_SHARE_DEFAULT_DAYS,
                })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default ShareMealCopyDialog;
