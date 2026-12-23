import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Package } from 'lucide-react';
import {
  buildStockUpdate,
  getStockStatus,
  isStockCountedByDoseAmount,
  parseStockNumber,
  STOP_STOCK_TRACKING,
  stockDraftFrom,
  todayInZone,
  type StockDraft,
  type StockFields,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useUpdateMedicationStockMutation } from '@/hooks/useMedications';
import type { MedicationDetail } from '@/types/medications';
import StockBadge from './StockBadge';

export default function StockCard({ med }: { med: MedicationDetail }) {
  const { t } = useTranslation();
  const { timezone } = usePreferences();
  const save = useUpdateMedicationStockMutation();
  const [draft, setDraft] = useState<StockDraft | null>(null);
  const [refill, setRefill] = useState<string | null>(null);

  const status = getStockStatus(med, todayInZone(timezone), timezone);
  const counted = isStockCountedByDoseAmount(med);
  const unit = med.is_supplement
    ? t('medications.stock.servings', 'servings')
    : counted && med.dose_unit
      ? med.dose_unit
      : t('medications.stock.units', 'units');

  const update = draft ? buildStockUpdate(med, draft) : null;
  const added = refill === null ? null : parseStockNumber(refill);

  const field = (key: keyof StockFields, label: string, hint?: string) => (
    <div className="space-y-1">
      <Label htmlFor={`stock-${key}`}>{label}</Label>
      <Input
        id={`stock-${key}`}
        inputMode="decimal"
        value={draft?.[key] ?? ''}
        onChange={(e) => setDraft((d) => d && { ...d, [key]: e.target.value })}
      />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-sm font-semibold flex items-center gap-2">
          <Package className="h-4 w-4 text-primary" />
          {t('medications.stock.title', 'Stock')}
          {status && <StockBadge level={status.level} />}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {status ? (
          <div>
            <p className="text-2xl font-bold leading-none">
              {status.remaining}{' '}
              <span className="text-sm font-normal text-muted-foreground">
                {unit}
              </span>
            </p>
            {status.daysLeft !== null && (
              <p className="mt-1 text-xs text-muted-foreground">
                {t('medications.stock.daysLeft', {
                  defaultValue: 'About {{count}} day left',
                  defaultValue_other: 'About {{count}} days left',
                  count: status.daysLeft,
                })}
              </p>
            )}
          </div>
        ) : (
          <p className="text-muted-foreground">
            {t(
              'medications.stock.notTracked',
              'Count what you have and Sparky subtracts each dose you log as taken.'
            )}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {status && (
            <Button size="sm" onClick={() => setRefill('')}>
              {t('medications.stock.refill', 'Refill')}
            </Button>
          )}
          <Button
            size="sm"
            variant={status ? 'outline' : 'default'}
            onClick={() => setDraft(stockDraftFrom(med))}
          >
            {status
              ? t('medications.stock.edit', 'Edit stock')
              : t('medications.stock.track', 'Track stock')}
          </Button>
        </div>
      </CardContent>

      <Dialog
        open={draft !== null}
        onOpenChange={(open) => !open && setDraft(null)}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('medications.stock.title', 'Stock')}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            {field(
              'quantity',
              t('medications.stock.onHand', 'On hand ({{unit}})', { unit })
            )}
            {!counted &&
              field(
                'unitsPerDose',
                t('medications.stock.unitsPerDose', 'Used per dose'),
                t(
                  'medications.stock.unitsPerDoseHint',
                  'How many of what you counted one dose uses. Empty means 1.'
                )
              )}
            {field(
              'lowThreshold',
              t(
                'medications.stock.lowThreshold',
                'Low at or below ({{unit}})',
                {
                  unit,
                }
              )
            )}
            {field(
              'lowDays',
              t('medications.stock.lowDays', 'Low when days left reach')
            )}
          </div>
          <DialogFooter className="gap-2 sm:justify-between">
            {status ? (
              <Button
                variant="ghost"
                className="text-destructive"
                disabled={save.isPending}
                onClick={() =>
                  save.mutate(
                    { id: med.id, body: STOP_STOCK_TRACKING },
                    { onSuccess: () => setDraft(null) }
                  )
                }
              >
                {t('medications.stock.stop', 'Stop tracking')}
              </Button>
            ) : (
              <span />
            )}
            <Button
              disabled={!update || save.isPending}
              onClick={() =>
                update &&
                save.mutate(
                  { id: med.id, body: update },
                  { onSuccess: () => setDraft(null) }
                )
              }
            >
              {t('common.save', 'Save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={refill !== null}
        onOpenChange={(open) => !open && setRefill(null)}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('medications.stock.refill', 'Refill')}</DialogTitle>
          </DialogHeader>
          <div className="space-y-1">
            <Label htmlFor="stock-refill">
              {t('medications.stock.added', 'Amount added ({{unit}})', {
                unit,
              })}
            </Label>
            <Input
              id="stock-refill"
              inputMode="decimal"
              value={refill ?? ''}
              onChange={(e) => setRefill(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button
              disabled={!added || save.isPending}
              onClick={() =>
                added &&
                save.mutate(
                  { id: med.id, body: { add: added } },
                  { onSuccess: () => setRefill(null) }
                )
              }
            >
              {t('common.save', 'Save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
