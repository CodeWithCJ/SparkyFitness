import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Trash2, ClipboardList, Pencil, Plus } from 'lucide-react';
import { useFastOutcomeLabel } from '@/hooks/Fasting/useFastOutcomeLabel';

import { Timer, Activity } from 'lucide-react';
import {
  MeasurementUnit,
  usePreferences,
  WeightUnit,
} from '@/contexts/PreferencesContext';
import { useTranslation } from 'react-i18next';
import { CombinedMeasurement } from '@/types/checkin';
import { formatWeight, formatHeight } from '@/utils/numberFormatting';
import { healthMetricLabel } from '@/utils/healthMetricLabels';
import { isRawSeriesCategory } from '@workspace/shared';
import { rawSeriesSummary } from '@/utils/rawStressSeries';

// Every row shows the day it belongs to (entry_date). Standard check-in values
// and Daily custom measurements hold one value per day and their timestamp is
// only when the row was last written (a sync rewrites every day in its range),
// so they show no time (#3849).
const isDayOnlyMeasurement = (measurement: CombinedMeasurement) =>
  measurement.type === 'standard' ||
  (measurement.type === 'custom' &&
    measurement.custom_categories?.frequency?.toLowerCase() === 'daily');

interface RecentActivityProps {
  convertMeasurement: (
    value: number,
    fromUnit: MeasurementUnit,
    toUnit: MeasurementUnit
  ) => number;
  convertWeight: (
    value: number,
    fromUnit: WeightUnit,
    toUnit: WeightUnit
  ) => number;
  handleDeleteMeasurementClick: (
    measurement: CombinedMeasurement
  ) => Promise<void>;
  recentMeasurements: CombinedMeasurement[];
  shouldConvertCustomMeasurement: (unit: string) => boolean;
  handleEditFastClick?: (measurement: CombinedMeasurement) => void;
  /** Shows an "Add past fast" button in the header (#2502). */
  onAddPastFast?: () => void;
  title?: string;
  description?: string;
}

export const RecentActivity: React.FC<RecentActivityProps> = ({
  handleDeleteMeasurementClick,
  recentMeasurements,
  shouldConvertCustomMeasurement,
  handleEditFastClick,
  onAddPastFast,
  title,
  description,
}) => {
  const {
    weightUnit: defaultWeightUnit,
    measurementUnit: defaultMeasurementUnit,
    energyUnit,
    convertEnergy,
    measurementDecimalPlaces,
    formatDateInUserTimezone,
    formatTime,
  } = usePreferences();
  const { t } = useTranslation();
  const outcomeLabel = useFastOutcomeLabel();

  return (
    <>
      <Card className="border-t shadow-sm">
        <CardHeader className="bg-muted/10">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1.5">
              <CardTitle className="text-lg flex items-center gap-2">
                <Activity className="w-5 h-5 text-primary" />
                {title || t('checkIn.recentMeasurements', 'Recent Activity')}
              </CardTitle>
              <CardDescription>
                {description ||
                  t(
                    'checkIn.recentMeasurementsDescription',
                    'Your latest logged weight, body metrics, and custom categories.'
                  )}
              </CardDescription>
            </div>
            {onAddPastFast && (
              <Button variant="outline" size="sm" onClick={onAddPastFast}>
                <Plus className="mr-1 h-4 w-4" />
                {t('fasting.addPastFast', 'Add past fast')}
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="divide-y divide-border">
            {recentMeasurements.length === 0 ? (
              <div className="p-8 text-center text-muted-foreground">
                {t('checkIn.noRecentActivity', 'No recent activity found.')}
              </div>
            ) : (
              recentMeasurements.map((measurement) => {
                let displayString: string;
                let measurementName = measurement.display_name;

                if (
                  measurement.type === 'custom' &&
                  measurement.custom_categories
                ) {
                  measurementName = healthMetricLabel(
                    measurement.custom_categories.name,
                    measurement.custom_categories.display_name,
                    t
                  );
                  const isConvertible = shouldConvertCustomMeasurement(
                    measurement.custom_categories.measurement_type
                  );
                  if (isRawSeriesCategory(measurement.custom_categories)) {
                    // Only a row of a data series saved by hand reaches this
                    // list (useCheckInLogic), kept so it can be deleted; it is
                    // summarised, never printed.
                    displayString = rawSeriesSummary(t, measurement.value);
                  } else if (isConvertible) {
                    const isWeight =
                      measurement.custom_categories.measurement_type === 'kg' ||
                      measurement.custom_categories.measurement_type ===
                        'lbs' ||
                      measurement.custom_categories.measurement_type ===
                        'st_lbs';
                    displayString = isWeight
                      ? formatWeight(
                          Number(measurement.value),
                          defaultWeightUnit
                        )
                      : formatHeight(
                          Number(measurement.value),
                          defaultMeasurementUnit
                        );
                  } else {
                    const unit =
                      measurement.custom_categories.measurement_type === 'N/A'
                        ? ''
                        : measurement.custom_categories.measurement_type;
                    const num = Number(measurement.value);
                    const val =
                      measurement.value === '' || isNaN(num)
                        ? measurement.value
                        : Number(num.toFixed(measurementDecimalPlaces));
                    displayString = `${val} ${unit}`.trim();
                  }
                } else if (measurement.type === 'standard') {
                  const field = measurement.standardField;
                  if (
                    field === 'weight' ||
                    field === 'muscle_mass_kg' ||
                    field === 'bone_mass_kg'
                  ) {
                    displayString = formatWeight(
                      Number(measurement.value),
                      defaultWeightUnit
                    );
                  } else if (
                    field === 'neck' ||
                    field === 'waist' ||
                    field === 'hips' ||
                    field === 'height'
                  ) {
                    displayString = formatHeight(
                      Number(measurement.value),
                      defaultMeasurementUnit
                    );
                  } else if (field === 'bmr') {
                    const energy = convertEnergy(
                      Number(measurement.value),
                      'kcal',
                      energyUnit
                    );
                    displayString = `${Number(energy.toFixed(measurementDecimalPlaces))} ${energyUnit}`;
                  } else {
                    const unit =
                      measurement.display_unit === 'N/A'
                        ? ''
                        : measurement.display_unit || '';
                    const num = Number(measurement.value);
                    const val =
                      measurement.value === '' || isNaN(num)
                        ? measurement.value
                        : Number(num.toFixed(measurementDecimalPlaces));
                    displayString = `${val} ${unit}`.trim();
                  }
                } else if (measurement.type === 'stress') {
                  measurementName = t('checkIn.stressLevel', 'Stress Level');
                  displayString = `${measurement.value} ${t('checkIn.level', 'level')}`;
                } else if (measurement.type === 'exercise') {
                  measurementName =
                    measurement.exercise_name ||
                    t('checkIn.exercise', 'Exercise');
                  displayString = `${measurement.duration_minutes?.toFixed(0) || 0} min / ${measurement.calories_burned?.toFixed(0) || 0} kcal`;
                } else if (measurement.type === 'fasting') {
                  displayString = measurement.duration_minutes
                    ? `${Math.floor(measurement.duration_minutes / 60)}h ${measurement.duration_minutes % 60}m`
                    : '0h 0m';
                } else {
                  const unit =
                    measurement.display_unit === 'N/A'
                      ? ''
                      : measurement.display_unit || '';
                  const num = Number(measurement.value);
                  const val =
                    measurement.value === '' || isNaN(num)
                      ? measurement.value
                      : Math.round(num);
                  displayString = `${val} ${unit}`.trim();
                }

                return (
                  <div
                    key={measurement.id}
                    className="flex items-center justify-between p-4 hover:bg-muted/5 transition-colors"
                  >
                    <div className="flex items-center gap-3">
                      <div
                        className={`p-2 rounded-full ${measurement.type === 'fasting' ? 'bg-orange-100 text-orange-600' : 'bg-primary/10 text-primary'}`}
                      >
                        {measurement.type === 'fasting' ? (
                          <Timer className="w-4 h-4" />
                        ) : (
                          <ClipboardList className="w-4 h-4" />
                        )}
                      </div>
                      <div>
                        <p className="font-medium">
                          {measurement.type === 'fasting'
                            ? measurement.fasting_type
                            : measurementName}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {isDayOnlyMeasurement(measurement) ? (
                            formatDateInUserTimezone(
                              measurement.entry_date,
                              'MMM d'
                            )
                          ) : (
                            <>
                              {formatTime(measurement.entry_timestamp)} &middot;{' '}
                              {formatDateInUserTimezone(
                                measurement.entry_date,
                                'MMM d'
                              )}
                            </>
                          )}
                        </p>
                        {measurement.type === 'fasting' &&
                          outcomeLabel(measurement.originalFast?.outcome) && (
                            <p className="text-xs text-muted-foreground">
                              {outcomeLabel(measurement.originalFast?.outcome)}
                            </p>
                          )}
                      </div>
                    </div>
                    <div className="font-semibold tabular-nums text-right">
                      {measurement.type === 'fasting' ? (
                        <span className="text-orange-600">{displayString}</span>
                      ) : (
                        <span>{displayString}</span>
                      )}
                      {(measurement.type === 'custom' ||
                        measurement.type === 'standard' ||
                        measurement.type === 'stress' ||
                        measurement.type === 'exercise') && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-6 w-6 ml-2 text-muted-foreground hover:text-destructive"
                          onClick={() =>
                            handleDeleteMeasurementClick(measurement)
                          }
                        >
                          <Trash2 className="w-3 h-3" />
                        </Button>
                      )}
                      {measurement.type === 'fasting' && (
                        <>
                          {handleEditFastClick && (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-6 w-6 ml-2 text-muted-foreground hover:text-foreground"
                              onClick={() => handleEditFastClick(measurement)}
                            >
                              <Pencil className="w-3 h-3" />
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-6 w-6 ml-2 text-muted-foreground hover:text-destructive"
                            onClick={() =>
                              handleDeleteMeasurementClick(measurement)
                            }
                          >
                            <Trash2 className="w-3 h-3" />
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </CardContent>
      </Card>
    </>
  );
};
