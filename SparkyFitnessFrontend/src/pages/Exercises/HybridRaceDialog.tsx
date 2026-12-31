import { useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import {
  HYBRID_RACE_DIVISIONS,
  HYBRID_RACE_STATION_IDS,
  HYBRID_RACE_TEMPLATE_IDS,
  type HybridRaceDivision,
  type HybridRaceStationId,
  type HybridRaceTemplateId,
} from '@workspace/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useAddHybridRaceTemplateMutation } from '@/hooks/Exercises/useHybridRace';

interface HybridRaceDialogProps {
  open: boolean;
  onClose: () => void;
  /** Where focus goes when the dialog closes: the button that opened it. */
  returnFocusTo?: RefObject<HTMLElement | null>;
}

/** Makes a hybrid race preset from a template, weights by division. */
export default function HybridRaceDialog({
  open,
  onClose,
  returnFocusTo,
}: HybridRaceDialogProps) {
  const { t } = useTranslation();
  const [template, setTemplate] = useState<HybridRaceTemplateId>('full');
  const [division, setDivision] = useState<HybridRaceDivision>('women_open');
  const [station, setStation] = useState<HybridRaceStationId>('ski_erg');
  const add = useAddHybridRaceTemplateMutation();

  const templateNames: Record<HybridRaceTemplateId, string> = {
    full: t('splitClock.templateFull', 'Full race'),
    half: t('splitClock.templateHalf', 'Half race'),
    single: t('splitClock.templateSingle', 'Runs and one station'),
  };
  const divisionNames: Record<HybridRaceDivision, string> = {
    women_open: t('splitClock.womenOpen', 'Women open'),
    men_open: t('splitClock.menOpen', 'Men open'),
    women_pro: t('splitClock.womenPro', 'Women pro'),
    men_pro: t('splitClock.menPro', 'Men pro'),
  };
  const stationNames: Record<HybridRaceStationId, string> = {
    ski_erg: t('splitClock.skiErg', 'Ski erg'),
    sled_push: t('splitClock.sledPush', 'Sled push'),
    sled_pull: t('splitClock.sledPull', 'Sled pull'),
    burpee_broad_jump: t('splitClock.burpeeBroadJump', 'Burpee broad jump'),
    row: t('splitClock.row', 'Row'),
    farmers_carry: t('splitClock.farmersCarry', 'Farmers carry'),
    sandbag_lunge: t('splitClock.sandbagLunge', 'Sandbag lunge'),
    wall_balls: t('splitClock.wallBalls', 'Wall balls'),
  };

  const picker = <T extends string>(
    label: string,
    value: T,
    ids: readonly T[],
    names: Record<T, string>,
    onChange: (next: T) => void
  ) => (
    <label className="flex items-center justify-between gap-3 text-sm">
      {label}
      <Select value={value} onValueChange={(next) => onChange(next as T)}>
        <SelectTrigger className="w-56" aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {ids.map((id) => (
            <SelectItem key={id} value={id}>
              {names[id]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </label>
  );

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        className="sm:max-w-md"
        onCloseAutoFocus={(event) => {
          if (!returnFocusTo?.current) return;
          event.preventDefault();
          returnFocusTo.current.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('splitClock.hybridRace', 'Hybrid race')}</DialogTitle>
          <DialogDescription>
            {t(
              'splitClock.checkRules',
              "Weights come from published guides, not an official rulebook. Check your event's rules; you can edit the preset."
            )}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {picker(
            t('splitClock.template', 'Race'),
            template,
            HYBRID_RACE_TEMPLATE_IDS,
            templateNames,
            setTemplate
          )}
          {picker(
            t('splitClock.division', 'Division'),
            division,
            HYBRID_RACE_DIVISIONS,
            divisionNames,
            setDivision
          )}
          {template === 'single' &&
            picker(
              t('splitClock.station', 'Station'),
              station,
              HYBRID_RACE_STATION_IDS,
              stationNames,
              setStation
            )}
          <Button
            type="button"
            className="w-full"
            disabled={add.isPending}
            onClick={() =>
              add.mutate(
                {
                  template,
                  division,
                  station: template === 'single' ? station : undefined,
                  name: `${t('splitClock.hybridRace', 'Hybrid race')}: ${
                    template === 'single'
                      ? stationNames[station]
                      : templateNames[template]
                  } (${divisionNames[division]})`,
                },
                { onSuccess: onClose }
              )
            }
          >
            {t('splitClock.addPreset', 'Add preset')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
