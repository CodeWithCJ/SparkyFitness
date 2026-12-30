import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { Switch } from '@/components/ui/switch';
import { Checkbox } from '@/components/ui/checkbox';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useTranslation } from 'react-i18next';
import { useMemo, useState } from 'react';
import { UnitInput } from '@/components/ui/UnitInput';
import {
  CustomCategoriesResponse,
  DERIVED_BODY_INDEX_KEYS,
  MIN_MEASURED_BMR_KCAL,
  MAX_MEASURED_BMR_KCAL,
  WAIST_TO_HEIGHT_REFERENCE,
  type DerivedBodyIndices,
  type DerivedBodyIndexKey,
} from '@workspace/shared';
import { CheckInPlaceholders } from '@/types/checkin';
import { History, ScanLine } from 'lucide-react';
import BodyScanDialog from './BodyScanDialog';
import {
  healthMetricLabel,
  healthMetricUnitLabel,
} from '@/utils/healthMetricLabels';

interface UseLastButtonProps {
  value: string;
  // Text custom categories carry a non-numeric value, so this is not number-only.
  lastValue: number | string | null;
  onAdopt: (value: string) => void;
}

// Fills an empty field with the carried-forward value shown in its
// placeholder, turning it into a real entry for the selected day.
const UseLastButton: React.FC<UseLastButtonProps> = ({
  value,
  lastValue,
  onAdopt,
}) => {
  const { t } = useTranslation();
  if (value !== '' || lastValue === null) return null;
  return (
    <Button
      type="button"
      variant="link"
      size="sm"
      className="h-7 gap-1.5 p-0 text-xs underline [&_svg]:size-3.5"
      onClick={() => onAdopt(lastValue.toString())}
    >
      <History />
      {t('checkIn.useLast', 'Use last')}
    </Button>
  );
};

interface MeasurementFieldProps {
  id: string;
  label: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
}

// Share header/control tracks across each desktop pair, including wrapped labels.
// Reserve the normal action height even when "Use last" disappears.
const MeasurementField = ({
  id,
  label,
  actions,
  children,
}: MeasurementFieldProps) => (
  <div className="grid min-w-0 gap-1 md:row-span-2 md:grid-rows-subgrid">
    <div className="flex min-h-7 min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <Label htmlFor={id} className="min-w-0 break-words leading-5">
        {label}
      </Label>
      {actions && (
        <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-x-3 gap-y-1">
          {actions}
        </div>
      )}
    </div>
    <div className="min-w-0">{children}</div>
  </div>
);

const NO_HIDDEN_INDICES: readonly DerivedBodyIndexKey[] = [];

function hiddenIndicesStorageKey(activeUserId: string | undefined): string {
  return `sparky.hiddenDerivedBodyIndices.${activeUserId ?? 'anonymous'}`;
}

// The hidden indices are what is stored, so an index added later shows up for
// people who had already made a choice.
function readHiddenIndices(
  activeUserId: string | undefined
): readonly DerivedBodyIndexKey[] {
  try {
    const parsed: unknown = JSON.parse(
      localStorage.getItem(hiddenIndicesStorageKey(activeUserId)) ?? '[]'
    );
    return Array.isArray(parsed)
      ? DERIVED_BODY_INDEX_KEYS.filter((key) => parsed.includes(key))
      : NO_HIDDEN_INDICES;
  } catch {
    return NO_HIDDEN_INDICES;
  }
}

interface CheckInFormProps {
  /** Derived indices for the values in the form; absent on surfaces that do not offer them. */
  derivedIndices?: DerivedBodyIndices;
  /** The day has a saved or synced body fat, so no body-fat estimate is shown beside it. */
  hasRecordedBodyFat?: boolean;
  /** Whose derived-indices selection this is, so a shared browser keeps it per person. */
  activeUserId?: string;
  bodyFatPercentage: string;
  // Required, not optional: optional props plus `set...?.()` calls previously let
  // these render as permanently-empty inputs without failing typecheck.
  muscleMassKg: string;
  boneMassKg: string;
  bodyWaterPercentage: string;
  bmr: string;
  customCategories: CustomCategoriesResponse[];
  selectedDate: string;
  customNotes: Record<string, string>;
  customPlaceholders: Record<string, number | string | null>;
  customValues: Record<string, string>;
  handleCalculateBodyFat: () => void;
  handleSubmit: (e: React.SubmitEvent) => Promise<void>;
  height: string;
  hips: string;
  loading: boolean;
  neck: string;
  placeholders: CheckInPlaceholders;
  setBodyFatPercentage: (value: string) => void;
  setMuscleMassKg: (value: string) => void;
  setBoneMassKg: (value: string) => void;
  setBodyWaterPercentage: (value: string) => void;
  setBmr: (value: string) => void;
  setCustomNotes: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  setCustomValues: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  setHeight: (value: string) => void;
  setHips: (value: string) => void;
  setNeck: (value: string) => void;
  setSteps: (value: string) => void;
  setUseMostRecentForCalculation: (value: boolean) => void;
  setWaist: (value: string) => void;
  setWeight: (value: string) => void;
  shouldConvertCustomMeasurement: (unit: string) => boolean;
  steps: string;
  useMostRecentForCalculation: boolean;
  waist: string;
  weight: string;
}

export const CheckInForm: React.FC<CheckInFormProps> = ({
  derivedIndices,
  hasRecordedBodyFat = false,
  activeUserId,
  bodyFatPercentage,
  muscleMassKg,
  boneMassKg,
  bodyWaterPercentage,
  bmr,
  customNotes,
  customCategories,
  selectedDate,
  customPlaceholders,
  customValues,
  handleCalculateBodyFat,
  handleSubmit,
  height,
  hips,
  loading,
  neck,
  placeholders,
  setBodyFatPercentage,
  setMuscleMassKg,
  setBoneMassKg,
  setBodyWaterPercentage,
  setBmr,
  setCustomNotes,
  setCustomValues,
  setHeight,
  setHips,
  setNeck,
  setSteps,
  setUseMostRecentForCalculation,
  setWaist,
  setWeight,
  shouldConvertCustomMeasurement,
  steps,
  useMostRecentForCalculation,
  waist,
  weight,
}) => {
  const {
    weightUnit: defaultWeightUnit,
    measurementUnit: defaultMeasurementUnit,
  } = usePreferences();
  const { t } = useTranslation();

  // The stored choice for the person on screen, plus this visit's unticks.
  // Keeping the person the choice belongs to (instead of syncing prop changes
  // through an effect) means another person's defaults apply immediately
  // after a profile switch, with no stale selection leaking across.
  const storedHiddenIndices = useMemo(
    () => readHiddenIndices(activeUserId),
    [activeUserId]
  );
  const [scanOpen, setScanOpen] = useState(false);
  const [hiddenChoice, setHiddenChoice] = useState<{
    userId: string | undefined;
    hidden: readonly DerivedBodyIndexKey[];
  } | null>(null);
  const hiddenIndices =
    hiddenChoice !== null && hiddenChoice.userId === activeUserId
      ? hiddenChoice.hidden
      : storedHiddenIndices;
  const isIndexVisible = (key: DerivedBodyIndexKey) =>
    !hiddenIndices.includes(key);

  const setDerivedIndexVisible = (
    key: DerivedBodyIndexKey,
    visible: boolean
  ) => {
    const others = hiddenIndices.filter((hiddenKey) => hiddenKey !== key);
    const hidden = visible ? others : [...others, key];
    setHiddenChoice({ userId: activeUserId, hidden });
    try {
      localStorage.setItem(
        hiddenIndicesStorageKey(activeUserId),
        JSON.stringify(hidden)
      );
    } catch {
      // Storage unavailable: the choice still applies for this visit.
    }
  };

  const derivedIndexLabel = (key: DerivedBodyIndexKey): string => {
    switch (key) {
      case 'bmi':
        return t('checkIn.derivedIndices.bmi', 'BMI');
      case 'waistToHeight':
        return t(
          'checkIn.derivedIndices.waistToHeight',
          'Waist-to-height ratio'
        );
      case 'waistToHip':
        return t('checkIn.derivedIndices.waistToHip', 'Waist-to-hip ratio');
      case 'relativeFatMass':
        return t('checkIn.derivedIndices.relativeFatMass', 'Relative Fat Mass');
      case 'bodyFatEstimate':
        return derivedIndices?.bodyFatEstimateMethod === 'bmi'
          ? t(
              'checkIn.derivedIndices.bodyFatBmiEstimate',
              'Body Fat % (BMI estimate)'
            )
          : t(
              'checkIn.derivedIndices.navyBodyFat',
              'Body Fat % (Navy estimate)'
            );
    }
  };

  const bmiCategoryLabel = (
    category: NonNullable<DerivedBodyIndices['bmiCategory']>
  ): string => {
    switch (category) {
      case 'underweight':
        return t(
          'checkIn.derivedIndices.bmiCategory.underweight',
          'Underweight'
        );
      case 'normal':
        return t('checkIn.derivedIndices.bmiCategory.normal', 'Normal');
      case 'overweight':
        return t('checkIn.derivedIndices.bmiCategory.overweight', 'Overweight');
      case 'obesity_1':
        return t(
          'checkIn.derivedIndices.bmiCategory.obesity_1',
          'Obesity class I'
        );
      case 'obesity_2':
        return t(
          'checkIn.derivedIndices.bmiCategory.obesity_2',
          'Obesity class II'
        );
      case 'obesity_3':
        return t(
          'checkIn.derivedIndices.bmiCategory.obesity_3',
          'Obesity class III'
        );
    }
  };

  const recordedReplacesEstimate =
    hasRecordedBodyFat &&
    derivedIndices != null &&
    isIndexVisible('bodyFatEstimate');

  const derivedIndexRows: { key: DerivedBodyIndexKey; text: string }[] = [];
  if (derivedIndices) {
    if (derivedIndices.bmi !== null && isIndexVisible('bmi')) {
      const category = derivedIndices.bmiCategory
        ? ` · ${bmiCategoryLabel(derivedIndices.bmiCategory)}`
        : '';
      derivedIndexRows.push({
        key: 'bmi',
        text: `${derivedIndices.bmi.toFixed(1)} kg/m²${category}`,
      });
    }
    if (
      derivedIndices.waistToHeight !== null &&
      isIndexVisible('waistToHeight')
    ) {
      derivedIndexRows.push({
        key: 'waistToHeight',
        text: `${derivedIndices.waistToHeight.toFixed(2)} · ${t(
          'checkIn.derivedIndices.waistToHeightReference',
          'Reference {{reference}}',
          { reference: WAIST_TO_HEIGHT_REFERENCE.toFixed(2) }
        )}`,
      });
    }
    if (derivedIndices.waistToHip !== null && isIndexVisible('waistToHip')) {
      const reference =
        derivedIndices.waistToHipThreshold !== null
          ? ` · ${t(
              'checkIn.derivedIndices.waistToHipReference',
              'Reference below {{threshold}}',
              { threshold: derivedIndices.waistToHipThreshold.toFixed(2) }
            )}`
          : '';
      derivedIndexRows.push({
        key: 'waistToHip',
        text: `${derivedIndices.waistToHip.toFixed(2)}${reference}`,
      });
    }
    if (
      derivedIndices.relativeFatMass !== null &&
      isIndexVisible('relativeFatMass')
    ) {
      derivedIndexRows.push({
        key: 'relativeFatMass',
        text: `${derivedIndices.relativeFatMass.toFixed(1)}% · ${t(
          'checkIn.derivedIndices.estimate',
          'Estimate'
        )}`,
      });
    }
    if (
      derivedIndices.bodyFatEstimate !== null &&
      !hasRecordedBodyFat &&
      isIndexVisible('bodyFatEstimate')
    ) {
      derivedIndexRows.push({
        key: 'bodyFatEstimate',
        text: `${derivedIndices.bodyFatEstimate.toFixed(1)}% · ${t(
          'checkIn.derivedIndices.estimate',
          'Estimate'
        )}`,
      });
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <CardTitle>{t('checkIn.dailyCheckIn', 'Daily Check-In')}</CardTitle>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setScanOpen(true)}
        >
          <ScanLine className="mr-2 h-4 w-4" />
          {t('checkIn.bodyScan.cta', 'Scan result sheet')}
        </Button>
      </CardHeader>
      {scanOpen && (
        <BodyScanDialog
          // A sheet read for one diary is never saved into another.
          key={activeUserId}
          onClose={() => setScanOpen(false)}
          categories={customCategories}
          selectedDate={selectedDate}
        />
      )}
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <MeasurementField
              id="weight"
              label={t('checkIn.weight', 'Weight')}
              actions={
                <UseLastButton
                  value={weight}
                  lastValue={placeholders.weight}
                  onAdopt={setWeight}
                />
              }
            >
              <UnitInput
                id="weight"
                type="weight"
                unit={defaultWeightUnit}
                value={weight}
                placeholderValue={placeholders.weight}
                onChange={(val) =>
                  setWeight(val !== null ? val.toString() : '')
                }
              />
            </MeasurementField>

            <MeasurementField
              id="height"
              label={t('checkIn.height', 'Height')}
              actions={
                <UseLastButton
                  value={height}
                  lastValue={placeholders.height}
                  onAdopt={setHeight}
                />
              }
            >
              <UnitInput
                id="height"
                type="height"
                unit={defaultMeasurementUnit}
                value={height}
                placeholderValue={placeholders.height}
                onChange={(val) =>
                  setHeight(val !== null ? val.toString() : '')
                }
              />
            </MeasurementField>

            <MeasurementField id="steps" label={t('checkIn.steps', 'Steps')}>
              <Input
                id="steps"
                type="number"
                value={steps}
                onChange={(e) => {
                  setSteps(e.target.value);
                }}
                placeholder={t('checkIn.enterDailySteps', 'Enter daily steps')}
              />
            </MeasurementField>

            <MeasurementField
              id="neck"
              label={t('checkIn.neck', 'Neck')}
              actions={
                <UseLastButton
                  value={neck}
                  lastValue={placeholders.neck}
                  onAdopt={setNeck}
                />
              }
            >
              <UnitInput
                id="neck"
                type="measurement"
                unit={defaultMeasurementUnit}
                value={neck}
                placeholderValue={placeholders.neck}
                onChange={(val) => setNeck(val !== null ? val.toString() : '')}
              />
            </MeasurementField>

            <MeasurementField
              id="waist"
              label={t('checkIn.waist', 'Waist')}
              actions={
                <UseLastButton
                  value={waist}
                  lastValue={placeholders.waist}
                  onAdopt={setWaist}
                />
              }
            >
              <UnitInput
                id="waist"
                type="measurement"
                unit={defaultMeasurementUnit}
                value={waist}
                placeholderValue={placeholders.waist}
                onChange={(val) => setWaist(val !== null ? val.toString() : '')}
              />
            </MeasurementField>

            <MeasurementField
              id="hips"
              label={t('checkIn.hips', 'Hips')}
              actions={
                <UseLastButton
                  value={hips}
                  lastValue={placeholders.hips}
                  onAdopt={setHips}
                />
              }
            >
              <UnitInput
                id="hips"
                type="measurement"
                unit={defaultMeasurementUnit}
                value={hips}
                placeholderValue={placeholders.hips}
                onChange={(val) => setHips(val !== null ? val.toString() : '')}
              />
            </MeasurementField>
            <MeasurementField
              id="bodyFat"
              label={t('checkIn.bodyFatPercentage', 'Body Fat %')}
              actions={
                <>
                  <UseLastButton
                    value={bodyFatPercentage}
                    lastValue={placeholders.bodyFatPercentage}
                    onAdopt={setBodyFatPercentage}
                  />
                  <TooltipProvider>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <div className="flex items-center space-x-2">
                          <Switch
                            id="use-most-recent-toggle"
                            checked={useMostRecentForCalculation}
                            onCheckedChange={setUseMostRecentForCalculation}
                          />
                          <Label
                            htmlFor="use-most-recent-toggle"
                            className="leading-5"
                          >
                            {t('checkIn.useRecent', 'Use Recent')}
                          </Label>
                        </div>
                      </TooltipTrigger>
                      <TooltipContent>
                        <p>
                          {t(
                            'checkIn.useMostRecentForCalculation',
                            'Fill empty Weight, Height, Waist, Neck, and Hips with your last recorded values for the body fat calculation'
                          )}
                        </p>
                      </TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                </>
              }
            >
              <div className="flex items-center">
                <Input
                  id="bodyFat"
                  type="number"
                  step="0.1"
                  value={bodyFatPercentage}
                  onChange={(e) => setBodyFatPercentage(e.target.value)}
                  placeholder={
                    placeholders.bodyFatPercentage !== null
                      ? placeholders.bodyFatPercentage.toString()
                      : t(
                          'checkIn.enterBodyFatPercentage',
                          'Enter body fat percentage'
                        )
                  }
                />
                <Button
                  type="button"
                  onClick={handleCalculateBodyFat}
                  className="ml-2"
                >
                  {t('checkIn.calculate', 'Calculate')}
                </Button>
              </div>
            </MeasurementField>

            {/* Smart Scale Composition Metrics. Masses go through UnitInput so
                they follow the user's weight-unit preference like weight does;
                state stays metric (kg). BMI is intentionally not a field here —
                it is derived from weight and height at the point of use. */}
            <MeasurementField
              id="muscleMass"
              label={t('checkIn.muscleMass', 'Muscle Mass')}
            >
              <UnitInput
                id="muscleMass"
                type="weight"
                unit={defaultWeightUnit}
                value={muscleMassKg}
                onChange={(val) =>
                  setMuscleMassKg(val !== null ? val.toString() : '')
                }
              />
            </MeasurementField>

            <MeasurementField
              id="boneMass"
              label={t('checkIn.boneMass', 'Bone Mass')}
            >
              <UnitInput
                id="boneMass"
                type="weight"
                unit={defaultWeightUnit}
                value={boneMassKg}
                onChange={(val) =>
                  setBoneMassKg(val !== null ? val.toString() : '')
                }
              />
            </MeasurementField>

            <MeasurementField
              id="bodyWater"
              label={t('checkIn.bodyWater', 'Body Water %')}
            >
              <Input
                id="bodyWater"
                type="number"
                step="0.1"
                value={bodyWaterPercentage}
                onChange={(e) => setBodyWaterPercentage(e.target.value)}
                placeholder="0.0"
              />
            </MeasurementField>

            <MeasurementField id="bmr" label={t('checkIn.bmr', 'BMR (kcal)')}>
              <Input
                id="bmr"
                type="number"
                min={MIN_MEASURED_BMR_KCAL}
                max={MAX_MEASURED_BMR_KCAL}
                step="0.1"
                value={bmr}
                onChange={(e) => setBmr(e.target.value)}
                placeholder={
                  placeholders.bmr ? placeholders.bmr.toString() : 'e.g. 1650'
                }
              />
            </MeasurementField>

            {/* Custom Categories */}
            {customCategories.map((category) => {
              const categoryLabel = healthMetricLabel(
                category.name,
                category.display_name,
                t
              );
              const isConvertible = shouldConvertCustomMeasurement(
                category.measurement_type
              );
              const unitToUse = isConvertible
                ? category.measurement_type === 'kg' ||
                  category.measurement_type === 'lbs' ||
                  category.measurement_type === 'st_lbs'
                  ? defaultWeightUnit
                  : defaultMeasurementUnit
                : category.measurement_type;
              const displayUnit = healthMetricUnitLabel(unitToUse, t);
              const currentValue = customValues[category.id] || '';
              const isYesNo = category.data_type === 'boolean';
              // Previous value for this category, offered only while the field
              // is empty. The server returns manual values only, so a health
              // sample can never be adopted here.
              const previousValue = customPlaceholders[category.id] ?? null;
              const offerPrevious =
                currentValue === '' && previousValue !== null;
              const adoptPrevious = () =>
                setCustomValues((prev) => ({
                  ...prev,
                  [category.id]: String(previousValue),
                }));

              return (
                <MeasurementField
                  key={category.id}
                  id={`custom-${category.id}`}
                  label={
                    isYesNo
                      ? categoryLabel
                      : `${categoryLabel} (${displayUnit})`
                  }
                  actions={
                    isYesNo ? undefined : (
                      <UseLastButton
                        value={currentValue}
                        lastValue={offerPrevious ? previousValue : null}
                        onAdopt={adoptPrevious}
                      />
                    )
                  }
                >
                  {isYesNo ? (
                    // Saved as 'true' / 'false', as the app and routine ticks do.
                    <div
                      id={`custom-${category.id}`}
                      role="group"
                      aria-label={categoryLabel}
                      className="grid grid-cols-3 gap-2"
                    >
                      {(['true', 'false'] as const).map((answer) => (
                        <Button
                          key={answer}
                          type="button"
                          variant={
                            currentValue === answer ? 'default' : 'outline'
                          }
                          aria-pressed={currentValue === answer}
                          onClick={() =>
                            setCustomValues((prev) => ({
                              ...prev,
                              [category.id]:
                                currentValue === answer ? '' : answer,
                            }))
                          }
                        >
                          {answer === 'true'
                            ? t('common.yes', 'Yes')
                            : t('common.no', 'No')}
                        </Button>
                      ))}
                      <Button
                        type="button"
                        variant="outline"
                        disabled={currentValue === ''}
                        onClick={() =>
                          setCustomValues((prev) => ({
                            ...prev,
                            [category.id]: '',
                          }))
                        }
                      >
                        {t('common.clear', 'Clear')}
                      </Button>
                    </div>
                  ) : isConvertible && category.data_type === 'numeric' ? (
                    <UnitInput
                      id={`custom-${category.id}`}
                      type={
                        category.measurement_type === 'kg' ||
                        category.measurement_type === 'lbs' ||
                        category.measurement_type === 'st_lbs'
                          ? 'weight'
                          : 'measurement'
                      }
                      unit={unitToUse}
                      value={currentValue}
                      placeholderValue={
                        offerPrevious ? Number(previousValue) : null
                      }
                      onChange={(val) => {
                        setCustomValues((prev) => ({
                          ...prev,
                          [category.id]: val !== null ? val.toString() : '',
                        }));
                      }}
                    />
                  ) : (
                    <Input
                      id={`custom-${category.id}`}
                      type={
                        category.data_type === 'numeric' ? 'number' : 'text'
                      }
                      step={
                        category.data_type === 'numeric' ? '0.01' : undefined
                      }
                      value={currentValue}
                      onChange={(e) => {
                        setCustomValues((prev) => ({
                          ...prev,
                          [category.id]: e.target.value,
                        }));
                      }}
                      placeholder={
                        offerPrevious
                          ? String(previousValue)
                          : t('checkIn.enterCustomCategory', {
                              categoryName: categoryLabel.toLowerCase(),
                              defaultValue: `Enter ${categoryLabel.toLowerCase()}`,
                            })
                      }
                    />
                  )}
                  <Input
                    id={`custom-notes-${category.id}`}
                    type="text"
                    value={customNotes[category.id] || ''}
                    onChange={(e) => {
                      setCustomNotes((prev) => ({
                        ...prev,
                        [category.id]: e.target.value,
                      }));
                    }}
                    placeholder={t('checkIn.notesOptional', 'Notes (optional)')}
                    className="mt-2"
                  />
                </MeasurementField>
              );
            })}
          </div>

          {derivedIndices && (
            <section
              data-testid="derived-body-indices"
              className="space-y-2 rounded-md border p-3"
            >
              <div>
                <h3 className="text-sm font-medium">
                  {t('checkIn.derivedIndices.title', 'Derived indices')}
                </h3>
                <p className="text-xs text-muted-foreground">
                  {t(
                    'checkIn.derivedIndices.hint',
                    'Calculated from the measurements above, using your last recorded value for an empty field. Body-fat values are estimates.'
                  )}
                </p>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {DERIVED_BODY_INDEX_KEYS.map((key) => (
                  <label
                    key={key}
                    htmlFor={`derived-index-toggle-${key}`}
                    className="flex items-center gap-1.5 text-xs"
                  >
                    <Checkbox
                      id={`derived-index-toggle-${key}`}
                      checked={isIndexVisible(key)}
                      onCheckedChange={(checked) =>
                        setDerivedIndexVisible(key, checked === true)
                      }
                    />
                    {derivedIndexLabel(key)}
                  </label>
                ))}
              </div>
              {derivedIndexRows.length > 0 ? (
                <dl className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                  {derivedIndexRows.map((row) => (
                    <div
                      key={row.key}
                      data-testid={`derived-index-${row.key}`}
                      className="flex items-baseline justify-between gap-2 text-sm"
                    >
                      <dt className="text-muted-foreground">
                        {derivedIndexLabel(row.key)}
                      </dt>
                      <dd className="font-medium">{row.text}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                !recordedReplacesEstimate &&
                DERIVED_BODY_INDEX_KEYS.some((key) => isIndexVisible(key)) && (
                  <p className="text-xs text-muted-foreground">
                    {t(
                      'checkIn.derivedIndices.missingInputs',
                      'Enter weight and height (and waist/hips where needed) to see derived indices.'
                    )}
                  </p>
                )
              )}
              {recordedReplacesEstimate && (
                <p className="text-xs text-muted-foreground">
                  {t(
                    'checkIn.derivedIndices.recordedBodyFat',
                    'This day already has a body fat value, so no estimate is shown. Calculations use your recorded value.'
                  )}
                </p>
              )}
            </section>
          )}

          <div className="flex justify-center">
            <Button type="submit" disabled={loading} size="sm">
              {loading
                ? t('checkIn.saving', 'Saving...')
                : t('checkIn.saveCheckIn', 'Save Check-In')}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
};
