import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { parseMealShareCode } from '@workspace/shared';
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
import { Label } from '@/components/ui/label';
import { toast } from '@/hooks/use-toast';
import { usePreferences } from '@/contexts/PreferencesContext';
import { resolveFoodImageSrc } from '@/utils/foodImages';
import {
  mealShareErrorText,
  useMealSharePreview,
  useRedeemMealShare,
} from '@/hooks/Foods/useMealShares';

interface OpenSharedMealDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** A code handed over by a share link. */
  initialCode?: string;
  onAdded: (mealId: string) => void;
}

/**
 * Shows a shared meal from its link or code and adds the person's own copy:
 * the meal, the meals it uses and the foods the owner made, all theirs to
 * change. Public foods stay linked.
 */
const OpenSharedMealDialog = ({
  open,
  onOpenChange,
  initialCode = '',
  onAdded,
}: OpenSharedMealDialogProps) => {
  const { t } = useTranslation();
  const { energyUnit, convertEnergy, getEnergyUnitString } = usePreferences();
  const codeId = useId();
  const [codeText, setCodeText] = useState(initialCode);
  const code = parseMealShareCode(codeText);
  const preview = useMealSharePreview(open ? code : null);
  const redeem = useRedeemMealShare();
  const [failure, setFailure] = useState<string | null>(null);
  const shared = preview.data;
  // Only this server's own meal uploads are shown before the copy is added,
  // so opening a link never fetches a host the sender chose.
  const sharedImage = shared?.image?.startsWith('/uploads/meals/')
    ? resolveFoodImageSrc(shared.image)
    : null;

  const add = () => {
    if (!code || !shared) return;
    setFailure(null);
    redeem.mutate(code, {
      onSuccess: (result) => {
        toast({
          title: result.already_added
            ? t(
                'mealShare.open.alreadyAdded',
                'You already have {{name}} from this link',
                { name: result.name }
              )
            : t('mealShare.open.added', '{{name}} added to your meals', {
                name: result.name,
              }),
        });
        onAdded(result.meal_id);
      },
      onError: (error) => setFailure(mealShareErrorText(t, error)),
    });
  };

  const amount = (quantity: number, unit: string) =>
    `${Number(quantity.toFixed(2))} ${unit}`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {t('mealShare.open.title', 'Add a shared meal')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'mealShare.open.description',
              'You get your own copy, including the foods it uses, so you can change amounts, ingredients and nutrition without affecting the original.'
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor={codeId}>
              {t('mealShare.open.linkLabel', 'Link or code')}
            </Label>
            <Input
              id={codeId}
              value={codeText}
              onChange={(e) => {
                setCodeText(e.target.value);
                setFailure(null);
              }}
              placeholder={t(
                'mealShare.open.placeholder',
                'Paste the link you were sent'
              )}
            />
          </div>
          {code && preview.isLoading && (
            <p className="text-sm text-muted-foreground">
              {t('mealShare.open.loading', 'Opening the meal…')}
            </p>
          )}
          {code && preview.isError && (
            <p className="text-sm text-destructive" role="alert">
              {mealShareErrorText(t, preview.error)}
            </p>
          )}
          {shared && (
            <div
              className="space-y-2 rounded-md border p-3"
              data-testid="shared-meal-preview"
            >
              <div className="flex items-start gap-3">
                {sharedImage && (
                  <img
                    src={sharedImage}
                    alt=""
                    aria-hidden="true"
                    referrerPolicy="no-referrer"
                    className="h-16 w-16 flex-shrink-0 rounded-md object-cover"
                    data-testid="shared-meal-image"
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                  />
                )}
                <div>
                  <p className="font-semibold">{shared.name}</p>
                  {shared.description && (
                    <p className="text-sm text-muted-foreground">
                      {shared.description}
                    </p>
                  )}
                  <p className="text-sm text-muted-foreground">
                    {t('mealShare.open.servings', 'Makes {{count}} servings', {
                      count: shared.total_servings,
                    })}
                  </p>
                </div>
              </div>
              <ul className="space-y-1 text-sm">
                {shared.items.map((item, index) => (
                  <li key={index} className="flex justify-between gap-2">
                    <span>
                      {item.name}
                      {item.brand ? ` (${item.brand})` : ''}
                      {item.kind === 'meal'
                        ? ` · ${t('mealShare.open.mealItem', 'meal')}`
                        : ''}
                    </span>
                    <span className="text-muted-foreground whitespace-nowrap">
                      {amount(item.quantity, item.unit)}
                      {item.calories !== null
                        ? ` · ${t(
                            'mealShare.open.energy',
                            '{{value}} {{unit}}',
                            {
                              value: Math.round(
                                convertEnergy(item.calories, 'kcal', energyUnit)
                              ),
                              unit: getEnergyUnitString(energyUnit),
                            }
                          )}`
                        : ''}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground">
                {t(
                  'mealShare.open.copies',
                  'Adds {{foods}} foods and {{meals}} meals used as ingredients to your library.',
                  { foods: shared.foods_to_copy, meals: shared.linked_meals }
                )}
              </p>
            </div>
          )}
          {failure && (
            <p className="text-sm text-destructive" role="alert">
              {failure}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button onClick={add} disabled={!shared || redeem.isPending}>
            {t('mealShare.open.add', 'Add to my meals')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default OpenSharedMealDialog;
