import {
  getSupportedLanguages,
  getLanguageDisplayName,
} from '@/utils/languageUtils'; // Import language utilities
import { useOnChange } from '@/hooks/useOnChange';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { TimeInput } from '@/components/ui/TimeInput';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Save, Settings as SettingsIcon } from 'lucide-react';
import { AccordionTrigger, AccordionContent } from '@/components/ui/accordion'; // Import Accordion components
import { useTranslation } from 'react-i18next';
import {
  BAC_DISTRIBUTION_FORMULAS,
  BAC_ELIMINATION_RATE_RANGE,
  DEFAULT_BAC_ELIMINATION_RATE,
  type BacDisplayUnit,
  type BacDistributionFormula,
  type GlucoseUnit,
  STANDARD_DRINK_PRESETS,
} from '@workspace/shared';
import {
  usePreferences,
  WeightUnit,
  MeasurementUnit,
} from '@/contexts/PreferencesContext';
import type {
  ChartScaleMode,
  FrontOfPackRegion,
  TemperatureUnit,
  WeightTrendMethod,
} from '@workspace/shared';
import {
  MAX_WEIGHT_TREND_EMA_ALPHA,
  MIN_WEIGHT_TREND_EMA_ALPHA,
} from '@workspace/shared';
import { Slider } from '@/components/ui/slider';
import { useState } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { toast } from '@/hooks/use-toast';
import { DayOfWeek } from '@/types/settings';
import { TimezoneSelect } from './TimezoneSelect';

export const PreferenceSettings = () => {
  const { t } = useTranslation();
  const { user } = useAuth();
  const {
    weightUnit,
    setWeightUnit,
    measurementUnit,
    setMeasurementUnit,
    distanceUnit,
    setDistanceUnit,
    energyUnit,
    setEnergyUnit, // Add energyUnit and setEnergyUnit
    dateFormat,
    setDateFormat,
    timeFormat,
    setTimeFormat,
    chartScaleMode,
    setChartScaleMode,
    frontOfPackRegion,
    setFrontOfPackRegion,
    weightTrendSmoothing,
    setWeightTrendSmoothing,
    weightTrendEmaAlpha,
    setWeightTrendEmaAlpha,
    glucoseUnit,
    setGlucoseUnit,
    temperatureUnit,
    setTemperatureUnit,
    itemDisplayLimit,
    setItemDisplayLimit, // Add itemDisplayLimit and setItemDisplayLimit
    autoScaleOpenFoodFactsImports,
    setAutoScaleOpenFoodFactsImports, // Add auto-scale preference
    autoScaleOnlineImports,
    setAutoScaleOnlineImports,
    setLanguage,
    language,
    loggingLevel,
    firstDayOfWeek,
    setFirstDayOfWeek,
    measurementDecimalPlaces,
    setMeasurementDecimalPlaces,
    timezone,
    setTimezone,
    standardDrinkGrams,
    setStandardDrinkGrams,
    weeklyAlcoholLimitG,
    setWeeklyAlcoholLimitG,
    caffeineHalfLifeHours,
    setCaffeineHalfLifeHours,
    targetBedtime,
    setTargetBedtime,
    bacDistributionFormula,
    setBacDistributionFormula,
    bacEliminationRate,
    setBacEliminationRate,
    bacDisplayUnit,
    setBacDisplayUnit,
    saveAllPreferences,
  } = usePreferences();

  const [localLoggingLevel, setLocalLoggingLevel] = useState(loggingLevel);
  const [loading, setLoading] = useState<boolean>(false);
  // Typed freely and applied on blur: clamping each keystroke would turn the
  // "0" of "0.12" into the minimum before the rest could be typed.
  const [bacRateText, setBacRateText] = useState(String(bacEliminationRate));

  useOnChange([loggingLevel], () => {
    setLocalLoggingLevel(loggingLevel);
  });

  useOnChange([bacEliminationRate], () => {
    setBacRateText(String(bacEliminationRate));
  });

  const commitBacRate = () => {
    const parsed = parseFloat(bacRateText);
    const rate = Number.isFinite(parsed)
      ? Math.min(
          BAC_ELIMINATION_RATE_RANGE.max,
          Math.max(BAC_ELIMINATION_RATE_RANGE.min, parsed)
        )
      : DEFAULT_BAC_ELIMINATION_RATE;
    setBacRateText(String(rate));
    if (rate !== bacEliminationRate) setBacEliminationRate(rate);
  };

  const bacFormulaLabels: Record<
    BacDistributionFormula,
    { name: string; description: string }
  > = {
    widmark: {
      name: t('settings.preferences.bacFormula.widmark', 'Widmark'),
      description: t(
        'settings.preferences.bacFormula.widmarkDescription',
        'Fixed body water share by sex. Needs sex and weight.'
      ),
    },
    watson: {
      name: t('settings.preferences.bacFormula.watson', 'Watson (default)'),
      description: t(
        'settings.preferences.bacFormula.watsonDescription',
        'Body water from sex, age, height and weight.'
      ),
    },
    seidl: {
      name: t('settings.preferences.bacFormula.seidl', 'Seidl'),
      description: t(
        'settings.preferences.bacFormula.seidlDescription',
        'From sex, height and weight.'
      ),
    },
    forrest: {
      name: t('settings.preferences.bacFormula.forrest', 'Forrest'),
      description: t(
        'settings.preferences.bacFormula.forrestDescription',
        'From sex and body mass index (height and weight).'
      ),
    },
  };

  const handlePreferencesUpdate = async () => {
    if (!user) return;
    setLoading(true);
    try {
      await saveAllPreferences({
        weightUnit,
        measurementUnit,
        distanceUnit,
        energyUnit,
        dateFormat,
        timeFormat,
        itemDisplayLimit,
        autoScaleOpenFoodFactsImports,
        autoScaleOnlineImports,
        language,
        firstDayOfWeek,
        measurementDecimalPlaces,
        chartScaleMode,
        frontOfPackRegion,
        weightTrendSmoothing,
        weightTrendEmaAlpha,
        temperatureUnit,
        glucoseUnit,
        timezone,
        loggingLevel: localLoggingLevel,
        standardDrinkGrams,
        weeklyAlcoholLimitG,
        caffeineHalfLifeHours,
        targetBedtime,
        bacDistributionFormula,
        bacEliminationRate,
        bacDisplayUnit,
      });
      toast({
        title: t('settings.preferences.successTitle', 'Success'),
        description: t(
          'settings.preferences.successDescription',
          'Preferences saved.'
        ),
      });
    } catch (error: unknown) {
      console.error('Error updating preferences:', error);
    } finally {
      setLoading(false);
    }
  };
  return (
    <>
      <AccordionTrigger
        className="flex items-center gap-2 p-4 hover:no-underline"
        description={t(
          'settings.preferences.description',
          'Customize your app settings and display preferences'
        )}
      >
        <SettingsIcon className="h-5 w-5" />
        {t('settings.preferences.title', 'Preferences')}
      </AccordionTrigger>
      <AccordionContent className="p-4 pt-0 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <Label htmlFor="date_format">
              {t('settings.preferences.dateFormat', 'Date Format')}
            </Label>
            <Select value={dateFormat} onValueChange={setDateFormat}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="MM/dd/yyyy">
                  {t(
                    'settings.preferenceSettings.mmDdYyyy1225',
                    'MM/dd/yyyy (12/25/2024)'
                  )}
                </SelectItem>
                <SelectItem value="dd/MM/yyyy">
                  {t(
                    'settings.preferenceSettings.ddMMYyyy2512',
                    'dd/MM/yyyy (25/12/2024)'
                  )}
                </SelectItem>
                <SelectItem value="dd.MM.yyyy">
                  {t(
                    'settings.preferenceSettings.ddMMDotYyyy2512',
                    'dd.MM.yyyy (25.12.2024)'
                  )}
                </SelectItem>
                <SelectItem value="dd-MMM-yyyy">
                  {t(
                    'settings.preferenceSettings.ddMMMYyyy25Dec',
                    'dd-MMM-yyyy (25-Dec-2024)'
                  )}
                </SelectItem>
                <SelectItem value="yyyy-MM-dd">
                  {t(
                    'settings.preferenceSettings.yyyyMMDd202412',
                    'yyyy-MM-dd (2024-12-25)'
                  )}
                </SelectItem>
                <SelectItem value="MMM dd, yyyy">
                  {t(
                    'settings.preferenceSettings.mmmDdYyyyDec25',
                    'MMM dd, yyyy (Dec 25, 2024)'
                  )}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor="time_format">
              {t('settings.preferences.timeFormat', 'Time Format')}
            </Label>
            <Select value={timeFormat} onValueChange={setTimeFormat}>
              <SelectTrigger id="time_format">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="HH:mm">
                  {t('settings.preferences.timeFormat24', '24-hour (14:30)')}
                </SelectItem>
                <SelectItem value="h:mm A">
                  {t(
                    'settings.preferences.timeFormat12Upper',
                    '12-hour AM/PM (2:30 PM)'
                  )}
                </SelectItem>
                <SelectItem value="h:mm a">
                  {t(
                    'settings.preferences.timeFormat12Lower',
                    '12-hour am/pm (2:30 pm)'
                  )}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor="front_of_pack_region">
              {t(
                'settings.preferences.frontOfPackRegion',
                'Front-of-pack warnings'
              )}
            </Label>
            <Select
              value={frontOfPackRegion}
              onValueChange={(value) =>
                setFrontOfPackRegion(value as FrontOfPackRegion)
              }
            >
              <SelectTrigger id="front_of_pack_region">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">
                  {t('settings.preferences.frontOfPackRegionNone', 'None')}
                </SelectItem>
                <SelectItem value="brazil">
                  {t(
                    'settings.preferences.frontOfPackRegionBrazil',
                    'Brazil (ANVISA)'
                  )}
                </SelectItem>
                <SelectItem value="chile">
                  {t('settings.preferences.frontOfPackRegionChile', 'Chile')}
                </SelectItem>
                <SelectItem value="mexico">
                  {t('settings.preferences.frontOfPackRegionMexico', 'Mexico')}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor="chart_scale_mode">
              {t('settings.preferences.chartScaleMode', 'Chart Scale Mode')}
            </Label>
            <Select
              value={chartScaleMode}
              onValueChange={(value) =>
                setChartScaleMode(value as ChartScaleMode)
              }
            >
              <SelectTrigger id="chart_scale_mode">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="time">
                  {t(
                    'settings.preferences.chartScaleTime',
                    'Time proportional (gaps between entries are visible)'
                  )}
                </SelectItem>
                <SelectItem value="point">
                  {t(
                    'settings.preferences.chartScalePoint',
                    'Evenly spaced (every entry gets the same width)'
                  )}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor="weight_trend_smoothing">
              {t(
                'settings.preferences.weightTrendSmoothing',
                'Weight trend smoothing'
              )}
            </Label>
            <Select
              value={weightTrendSmoothing}
              onValueChange={(value) =>
                setWeightTrendSmoothing(value as WeightTrendMethod)
              }
            >
              <SelectTrigger id="weight_trend_smoothing">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="sma">
                  {t(
                    'settings.preferences.weightTrendSma',
                    '7-day average (default)'
                  )}
                </SelectItem>
                <SelectItem value="ema">
                  {t(
                    'settings.preferences.weightTrendEma',
                    'Exponential moving average'
                  )}
                </SelectItem>
              </SelectContent>
            </Select>
            <p className="mt-1 text-sm text-muted-foreground">
              {t(
                'settings.preferences.weightTrendSmoothingHint',
                'How the weight trend line and goal projection on your charts are smoothed. This changes only how charts look; your calorie targets use their own calculation.'
              )}
            </p>
            {weightTrendSmoothing === 'ema' && (
              <div className="mt-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="weight_trend_ema_alpha">
                    {t(
                      'settings.preferences.weightTrendEmaAlpha',
                      "Share of each new day's weight"
                    )}
                  </Label>
                  <span className="text-sm text-muted-foreground">
                    {t('settings.preferences.weightTrendEmaAlphaValue', {
                      defaultValue: '{{percent}}% of each new day',
                      percent: Math.round(weightTrendEmaAlpha * 100),
                    })}
                  </span>
                </div>
                <Slider
                  id="weight_trend_ema_alpha"
                  min={Math.round(MIN_WEIGHT_TREND_EMA_ALPHA * 100)}
                  max={Math.round(MAX_WEIGHT_TREND_EMA_ALPHA * 100)}
                  step={5}
                  value={[Math.round(weightTrendEmaAlpha * 100)]}
                  onValueChange={([value]) =>
                    setWeightTrendEmaAlpha((value ?? 25) / 100)
                  }
                  valueText={t(
                    'settings.preferences.weightTrendEmaAlphaValue',
                    {
                      defaultValue: '{{percent}}% of each new day',
                      percent: Math.round(weightTrendEmaAlpha * 100),
                    }
                  )}
                />
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>
                    {t(
                      'settings.preferences.weightTrendEmaSmoother',
                      'Smoother'
                    )}
                  </span>
                  <span>
                    {t('settings.preferences.weightTrendEmaQuicker', 'Quicker')}
                  </span>
                </div>
                <p className="text-sm text-muted-foreground">
                  {t(
                    'settings.preferences.weightTrendEmaHint',
                    'Each new weigh-in moves the trend by this share of the way to it. Higher reacts sooner; lower hides more day-to-day noise.'
                  )}
                </p>
              </div>
            )}
          </div>
          <div>
            <Label htmlFor="weight_unit">
              {t('settings.preferences.weightUnit', 'Weight Unit')}
            </Label>
            <Select
              value={weightUnit}
              onValueChange={(value) => setWeightUnit(value as WeightUnit)}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="kg">
                  {t('settings.preferences.kilograms', 'Kilograms (kg)')}
                </SelectItem>
                <SelectItem value="lbs">
                  {t('settings.preferences.pounds', 'Pounds (lbs)')}
                </SelectItem>
                <SelectItem value="st_lbs">
                  {t(
                    'settings.preferences.stonesLbs',
                    'Stones & Pounds (st/lb)'
                  )}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor="measurement_unit">
              {t('settings.preferences.measurementUnit', 'Measurement Unit')}
            </Label>
            <Select
              value={measurementUnit}
              onValueChange={(value) =>
                setMeasurementUnit(value as MeasurementUnit)
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="cm">
                  {t('settings.preferences.centimeters', 'Centimeters (cm)')}
                </SelectItem>
                <SelectItem value="inches">
                  {t('settings.preferences.inches', 'Inches (in)')}
                </SelectItem>
                <SelectItem value="ft_in">
                  {t(
                    'settings.preferences.feetInches',
                    'Feet & Inches (ft/in)'
                  )}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor="distance_unit">
              {t('settings.preferences.distanceUnit', 'Distance Unit')}
            </Label>
            <Select value={distanceUnit} onValueChange={setDistanceUnit}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="km">
                  {t('settings.preferences.kilometers', 'Kilometers (km)')}
                </SelectItem>
                <SelectItem value="miles">
                  {t('settings.preferences.miles', 'Miles (miles)')}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor="glucose_unit">
              {t('settings.preferences.glucoseUnit', 'Glucose Unit')}
            </Label>
            <Select
              value={glucoseUnit}
              onValueChange={(value) => setGlucoseUnit(value as GlucoseUnit)}
            >
              <SelectTrigger id="glucose_unit">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="mmol/L">mmol/L</SelectItem>
                <SelectItem value="mg/dL">mg/dL</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor="temperature_unit">
              {t('settings.preferences.temperatureUnit', 'Temperature Unit')}
            </Label>
            <Select
              value={temperatureUnit}
              onValueChange={(value) =>
                setTemperatureUnit(value as TemperatureUnit)
              }
            >
              <SelectTrigger id="temperature_unit">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="celsius">
                  {t('settings.preferences.celsius', 'Celsius (°C)')}
                </SelectItem>
                <SelectItem value="fahrenheit">
                  {t('settings.preferences.fahrenheit', 'Fahrenheit (°F)')}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor="energy_unit">
              {t('settings.preferences.energyUnit', 'Energy Unit')}
            </Label>
            <Select
              value={energyUnit}
              onValueChange={(value) => setEnergyUnit(value as 'kcal' | 'kJ')}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="kcal">
                  {t('settings.preferences.calories', 'Calories (kcal)')}
                </SelectItem>
                <SelectItem value="kJ">
                  {t('settings.preferences.joules', 'Joules (kJ)')}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor="standard_drink_unit">
              {t(
                'settings.preferences.standardDrinkUnit',
                'Standard Drink Unit'
              )}
            </Label>
            <Select
              value={String(standardDrinkGrams)}
              onValueChange={(value) => setStandardDrinkGrams(Number(value))}
            >
              <SelectTrigger id="standard_drink_unit">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {STANDARD_DRINK_PRESETS.map((preset) => (
                  <SelectItem key={preset.code} value={String(preset.grams)}>
                    {t(
                      'settings.preferenceSettings.gPureAlcohol',
                      '{{label}} ({{grams}}g pure alcohol)',
                      { label: preset.label, grams: preset.grams }
                    )}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor="weekly_alcohol_limit">
              {t(
                'settings.preferences.weeklyAlcoholLimit',
                'Weekly Alcohol Limit (Standard Drinks)'
              )}
            </Label>
            <Input
              id="weekly_alcohol_limit"
              type="number"
              min={0}
              step="0.5"
              placeholder={t(
                'settings.preferences.noWeeklyLimit',
                'No limit set'
              )}
              value={
                weeklyAlcoholLimitG != null && standardDrinkGrams > 0
                  ? String(
                      Math.round(
                        (weeklyAlcoholLimitG / standardDrinkGrams) * 10
                      ) / 10
                    )
                  : ''
              }
              onChange={(e) => {
                const val = e.target.value.trim();
                if (!val || parseFloat(val) <= 0) {
                  setWeeklyAlcoholLimitG(null);
                } else {
                  setWeeklyAlcoholLimitG(
                    parseFloat(
                      (parseFloat(val) * standardDrinkGrams).toFixed(2)
                    )
                  );
                }
              }}
            />
          </div>
          <div>
            <Label htmlFor="caffeine_half_life">
              {t(
                'settings.preferences.caffeineHalfLife',
                'Caffeine Half-Life (Hours)'
              )}
            </Label>
            <Input
              id="caffeine_half_life"
              type="number"
              min={2.0}
              max={8.0}
              step="0.1"
              value={caffeineHalfLifeHours}
              onChange={(e) =>
                setCaffeineHalfLifeHours(
                  Math.min(
                    8.0,
                    Math.max(2.0, parseFloat(e.target.value) || 5.0)
                  )
                )
              }
            />
          </div>
          <div>
            <Label id="target_bedtime-label">
              {t('settings.preferences.targetBedtime', 'Target Bedtime')}
            </Label>
            <TimeInput
              id="target_bedtime"
              aria-labelledby="target_bedtime-label"
              value={targetBedtime}
              onChange={setTargetBedtime}
            />
          </div>
          <div>
            <Label htmlFor="bac_distribution_formula">
              {t(
                'settings.preferences.bacDistributionFormula',
                'Blood Alcohol Estimate Formula'
              )}
            </Label>
            <Select
              value={bacDistributionFormula}
              onValueChange={(value) =>
                setBacDistributionFormula(value as BacDistributionFormula)
              }
            >
              <SelectTrigger id="bac_distribution_formula">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {BAC_DISTRIBUTION_FORMULAS.map((formula) => (
                  <SelectItem key={formula} value={formula}>
                    {bacFormulaLabels[formula].name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground mt-1">
              {bacFormulaLabels[bacDistributionFormula].description}
            </p>
          </div>
          <div>
            <Label htmlFor="bac_elimination_rate">
              {t(
                'settings.preferences.bacEliminationRate',
                'Alcohol Elimination Rate (‰ per Hour)'
              )}
            </Label>
            <Input
              id="bac_elimination_rate"
              type="number"
              min={BAC_ELIMINATION_RATE_RANGE.min}
              max={BAC_ELIMINATION_RATE_RANGE.max}
              step="0.01"
              value={bacRateText}
              onChange={(e) => setBacRateText(e.target.value)}
              onBlur={commitBacRate}
            />
            <p className="text-xs text-muted-foreground mt-1">
              {t('settings.preferences.bacEliminationRateHint', {
                defaultValue:
                  'Between {{min}} and {{max}}, always in ‰ per hour. {{default}} is a common average.',
                min: BAC_ELIMINATION_RATE_RANGE.min,
                max: BAC_ELIMINATION_RATE_RANGE.max,
                default: DEFAULT_BAC_ELIMINATION_RATE,
              })}
            </p>
          </div>
          <div>
            <Label htmlFor="bac_display_unit">
              {t('settings.preferences.bacDisplayUnit', 'Blood Alcohol Unit')}
            </Label>
            <Select
              value={bacDisplayUnit}
              onValueChange={(value) =>
                setBacDisplayUnit(value as BacDisplayUnit)
              }
            >
              <SelectTrigger id="bac_display_unit">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="permille">
                  {t('settings.preferences.bacPermille', 'Per mille (‰)')}
                </SelectItem>
                <SelectItem value="percent">
                  {t('settings.preferences.bacPercent', 'Percent (%)')}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor="measurement_decimal_places">
              {t(
                'settings.preferences.measurementDecimalPlaces',
                'Measurement Decimal Places'
              )}
            </Label>
            <Input
              id="measurement_decimal_places"
              type="number"
              min={0}
              value={measurementDecimalPlaces}
              onChange={(e) =>
                setMeasurementDecimalPlaces(
                  Math.max(0, parseInt(e.target.value, 10) || 0)
                )
              }
            />
          </div>
          <div>
            <Label htmlFor="first_day_of_week">
              {t(
                'settings.preferences.firstDayOfWeek',
                'Start Day of the Week'
              )}
            </Label>
            <Select
              value={String(firstDayOfWeek)}
              onValueChange={(value) =>
                setFirstDayOfWeek(Number(value) as DayOfWeek)
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[
                  {
                    value: '0',
                    label: t('common.sunday', 'Sunday'),
                    tKey: 'settings.preferences.sunday',
                  },
                  {
                    value: '1',
                    label: t('common.monday', 'Monday'),
                    tKey: 'settings.preferences.monday',
                  },
                  {
                    value: '2',
                    label: t('common.tuesday', 'Tuesday'),
                    tKey: 'settings.preferences.tuesday',
                  },
                  {
                    value: '3',
                    label: t('common.wednesday', 'Wednesday'),
                    tKey: 'settings.preferences.wednesday',
                  },
                  {
                    value: '4',
                    label: t('common.thursday', 'Thursday'),
                    tKey: 'settings.preferences.thursday',
                  },
                  {
                    value: '5',
                    label: t('common.friday', 'Friday'),
                    tKey: 'settings.preferences.friday',
                  },
                  {
                    value: '6',
                    label: t('common.saturday', 'Saturday'),
                    tKey: 'settings.preferences.saturday',
                  },
                ].map((day) => (
                  <SelectItem key={day.value} value={day.value}>
                    {t(day.tKey, day.label)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor="timezone">
              {t('settings.preferences.timezone', 'Timezone')}
            </Label>
            <TimezoneSelect value={timezone} onValueChange={setTimezone} />
          </div>
          <div>
            <Label htmlFor="logging_level">
              {t('settings.preferences.loggingLevel', 'Minimum Logging Level')}
            </Label>
            <Select
              value={localLoggingLevel}
              onValueChange={(value) =>
                setLocalLoggingLevel(
                  value as 'DEBUG' | 'INFO' | 'WARN' | 'ERROR' | 'SILENT'
                )
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="DEBUG">
                  {t('settings.preferences.debug', 'DEBUG (Most Detailed)')}
                </SelectItem>
                <SelectItem value="INFO">
                  {t('settings.preferences.info', 'INFO')}
                </SelectItem>
                <SelectItem value="WARN">
                  {t('settings.preferences.warn', 'WARN')}
                </SelectItem>
                <SelectItem value="ERROR">
                  {t('settings.preferences.error', 'ERROR')}
                </SelectItem>
                <SelectItem value="SILENT">
                  {t('settings.preferences.silent', 'SILENT (No Logs)')}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor="item_display_limit">
              {t(
                'settings.preferences.itemDisplayLimit',
                'Search/Recent/Top Limit'
              )}
            </Label>
            <Select
              value={String(itemDisplayLimit)}
              onValueChange={(value) => setItemDisplayLimit(Number(value))}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="5">
                  {t('settings.preferences.items', {
                    count: 5,
                    defaultValue: '{{count}} items',
                  })}
                </SelectItem>
                <SelectItem value="10">
                  {t('settings.preferences.items', {
                    count: 10,
                    defaultValue: '{{count}} items',
                  })}
                </SelectItem>
                <SelectItem value="15">
                  {t('settings.preferences.items', {
                    count: 15,
                    defaultValue: '{{count}} items',
                  })}
                </SelectItem>
                <SelectItem value="20">
                  {t('settings.preferences.items', {
                    count: 20,
                    defaultValue: '{{count}} items',
                  })}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label htmlFor="language">
              {t('settings.preferences.language', 'Language')}
            </Label>
            <Select value={language} onValueChange={setLanguage}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {getSupportedLanguages().map((langCode) => (
                  <SelectItem key={langCode} value={langCode}>
                    {getLanguageDisplayName(langCode)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center justify-between col-span-2 py-2">
            <div className="space-y-0.5">
              <Label htmlFor="auto-scale-openfoodfacts">
                {t(
                  'settings.preferences.autoScaleOpenFoodFacts',
                  'Auto-scale OpenFoodFacts Imports'
                )}
              </Label>
              <p className="text-sm text-muted-foreground">
                {t(
                  'settings.preferences.autoScaleOpenFoodFactsHint',
                  "When enabled, nutrition values from OpenFoodFacts will be automatically scaled from per-100g to the product's serving size."
                )}
              </p>
            </div>
            <Switch
              id="auto-scale-openfoodfacts"
              checked={autoScaleOpenFoodFactsImports}
              onCheckedChange={setAutoScaleOpenFoodFactsImports}
            />
          </div>
          <div className="flex items-center justify-between col-span-full py-2">
            <div className="space-y-0.5">
              <Label htmlFor="auto-scale-online-imports">
                {t(
                  'settings.preferences.autoScaleOnlineImports',
                  'Auto-Scale foods by default'
                )}
              </Label>
              <p className="text-sm text-muted-foreground">
                {t(
                  'settings.preferences.autoScaleOnlineImportsHint',
                  'When enabled, the Auto-Scale checkbox is checked whenever you edit a food, meaning its nutrition values scale automatically as you change the serving size.'
                )}
              </p>
            </div>
            <Switch
              id="auto-scale-online-imports"
              checked={autoScaleOnlineImports}
              onCheckedChange={setAutoScaleOnlineImports}
            />
          </div>
        </div>
        <Button onClick={handlePreferencesUpdate} disabled={loading}>
          <Save className="h-4 w-4 mr-2" />
          {loading
            ? t('settings.profileInformation.saving', 'Saving...')
            : t('settings.preferences.savePreferences', 'Save Preferences')}
        </Button>
      </AccordionContent>
    </>
  );
};
