import { useTranslation } from 'react-i18next';
import type { BreastfeedingMode, LactationEnergy } from '@workspace/shared';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Switch } from '@/components/ui/switch';
import { ChevronDown } from 'lucide-react';

interface BreastfeedingSettingsProps {
  mode: BreastfeedingMode;
  onModeChange: (mode: BreastfeedingMode) => void;
  birthDate: string;
  onBirthDateChange: (day: string) => void;
  /** The person's own number as typed, in the display energy unit. */
  overrideText: string;
  onOverrideTextChange: (value: string) => void;
  overrideInvalid: boolean;
  birthDateInvalid: boolean;
  today: string;
  /** What the settings on screen give today. */
  energy: LactationEnergy;
  formatEnergy: (kcal: number) => string;
  energyUnitString: string;
}

export const BreastfeedingSettings = ({
  mode,
  onModeChange,
  birthDate,
  onBirthDateChange,
  overrideText,
  onOverrideTextChange,
  overrideInvalid,
  birthDateInvalid,
  today,
  energy,
  formatEnergy,
  energyUnitString,
}: BreastfeedingSettingsProps) => {
  const { t } = useTranslation();
  const on = mode !== 'off';

  const statusText = () => {
    switch (energy.status) {
      case 'included_in_measured':
        return t(
          'calculationSettings.breastfeeding.includedInMeasured',
          'Already included in your measured expenditure'
        );
      case 'ended':
        return t(
          'calculationSettings.breastfeeding.ended',
          'No extra calories are worked out from 12 months. Use your own number if you still need one.'
        );
      case 'needs_birth_date':
        return t(
          'calculationSettings.breastfeeding.needsBirthDate',
          "Enter your baby's date of birth to work out the extra calories."
        );
      case 'added':
        return t(
          'calculationSettings.breastfeeding.extraCalories',
          'Extra calories: +{{energy}}/day',
          { energy: formatEnergy(energy.addedKcal) }
        );
      default:
        return null;
    }
  };

  return (
    <div
      className="mb-4 rounded-lg border p-3 space-y-3"
      data-testid="breastfeeding-settings"
    >
      <div className="space-y-1">
        <Label className="text-base font-semibold">
          {t('calculationSettings.breastfeeding.title', 'Breastfeeding')}
        </Label>
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="breastfeeding-switch">
            {t(
              'calculationSettings.breastfeeding.switch',
              'Add calories while breastfeeding'
            )}
          </Label>
          <Switch
            id="breastfeeding-switch"
            checked={on}
            onCheckedChange={(checked) =>
              onModeChange(checked ? 'exclusive' : 'off')
            }
          />
        </div>
      </div>

      {on && (
        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="breastfeeding-birth-date">
              {t(
                'calculationSettings.breastfeeding.babyBirthDate',
                "Baby's date of birth"
              )}
            </Label>
            <Input
              id="breastfeeding-birth-date"
              type="date"
              max={today}
              value={birthDate}
              onChange={(event) => onBirthDateChange(event.target.value)}
            />
            {birthDateInvalid && (
              <p className="text-sm text-destructive" role="alert">
                {t(
                  'calculationSettings.breastfeeding.birthDateInvalid',
                  'Pick a date in the last 3 years, not in the future.'
                )}
              </p>
            )}
          </div>
          <RadioGroup
            value={mode}
            onValueChange={(value) =>
              onModeChange(value === 'partial' ? 'partial' : 'exclusive')
            }
          >
            <div className="flex items-center gap-2">
              <RadioGroupItem value="exclusive" id="breastfeeding-exclusive" />
              <Label htmlFor="breastfeeding-exclusive">
                {t(
                  'calculationSettings.breastfeeding.feedingExclusive',
                  'Only breast milk'
                )}
              </Label>
            </div>
            <div className="flex items-center gap-2">
              <RadioGroupItem value="partial" id="breastfeeding-partial" />
              <Label htmlFor="breastfeeding-partial">
                {t(
                  'calculationSettings.breastfeeding.feedingPartial',
                  'Breast milk and other food or formula'
                )}
              </Label>
            </div>
          </RadioGroup>

          <p className="text-sm font-medium" data-testid="breastfeeding-extra">
            {statusText()}
          </p>

          <Collapsible>
            <CollapsibleTrigger className="flex items-center gap-1 text-sm text-muted-foreground">
              {t(
                'calculationSettings.breastfeeding.howTitle',
                'How this is worked out'
              )}
              <ChevronDown className="h-4 w-4" />
            </CollapsibleTrigger>
            <CollapsibleContent>
              <p className="text-sm text-muted-foreground">
                {t(
                  'calculationSettings.breastfeeding.howText',
                  'Milk takes about 500 kcal a day in the first 6 months and about 400 from 6 to 12 months; half that with other food or formula. Weight loss is not subtracted, because your weight goal already covers it. When your goal comes from measured expenditure, milk is already counted.'
                )}{' '}
                {t(
                  'calculationSettings.breastfeeding.notMedicalAdvice',
                  'An estimate, not medical advice. Ask your midwife or doctor.'
                )}
              </p>
            </CollapsibleContent>
          </Collapsible>

          <div className="space-y-1">
            <Label htmlFor="breastfeeding-override">
              {t(
                'calculationSettings.breastfeeding.override',
                'Use my own number ({{unit}} per day)',
                { unit: energyUnitString }
              )}
            </Label>
            <Input
              id="breastfeeding-override"
              type="number"
              inputMode="numeric"
              min={0}
              placeholder={
                energy.source === 'override'
                  ? undefined
                  : formatEnergy(energy.calculatedKcal)
              }
              value={overrideText}
              onChange={(event) => onOverrideTextChange(event.target.value)}
            />
            <p
              className={
                overrideInvalid
                  ? 'text-sm text-destructive'
                  : 'text-sm text-muted-foreground'
              }
              role={overrideInvalid ? 'alert' : undefined}
            >
              {t(
                'calculationSettings.breastfeeding.overrideHint',
                'Leave empty to use the worked-out value. Up to 1500 kcal.'
              )}
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
