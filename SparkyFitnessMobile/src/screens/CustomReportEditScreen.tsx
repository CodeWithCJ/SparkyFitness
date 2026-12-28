import React, { useMemo, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import {
  CUSTOM_REPORT_BUCKETS,
  CUSTOM_REPORT_CHART_TYPES,
  CUSTOM_REPORT_DEFAULT_POLY_ORDER,
  CUSTOM_REPORT_MAX_MEDICATIONS,
  CUSTOM_REPORT_MAX_POLY_ORDER,
  CUSTOM_REPORT_MAX_SMA_WINDOW,
  CUSTOM_REPORT_MIN_POLY_ORDER,
  CUSTOM_REPORT_MIN_SMA_WINDOW,
  CUSTOM_REPORT_SMOOTHING,
  CUSTOM_REPORT_SMOOTHING_WINDOW,
  customReportSourceKey,
  customReportSourceOf,
  isCustomReportCategory,
  withoutHiddenCategories,
  type CustomReportBucket,
  type CustomReportChartType,
  type CustomReportDataSource,
  type CustomReportMetricKey,
  type CustomReportResponse,
  type CustomReportSeries,
  type CustomReportSmoothing,
  type CustomReportSourceKey,
} from '@workspace/shared';
import BottomSheetPicker, {
  type PickerSection,
} from '../components/BottomSheetPicker';
import FormInput from '../components/FormInput';
import { FooterSaveBar } from '../components/FormScreenChrome';
import SegmentedControl from '../components/SegmentedControl';
import StatusView from '../components/StatusView';
import Button from '../components/ui/Button';
import Switch from '../components/ui/Switch';
import {
  CUSTOM_REPORT_PALETTE,
  customReportSeriesColor,
} from '../constants/customReportPalette';
import {
  customMetricLabel,
  customMetricSections,
} from '../constants/customReportMetrics';
import {
  useCustomReportList,
  useDeleteCustomReport,
  useSaveCustomReport,
} from '../hooks/useCustomReports';
import { useCustomCategories } from '../hooks/useCustomMeasurements';
import { useMedications } from '../hooks/useMedications';
import { useMobileFeatures } from '../hooks/useMobileFeatures';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { ApiError, getApiErrorMessage } from '../services/api/errors';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import type { CustomCategory } from '../types/customMeasurements';
import type { RootStackScreenProps } from '../types/navigation';
import {
  MAX_REPORT_SERIES,
  checkReportDraft,
  formulaProblem,
  newFormulaSeries,
  newDataSeries,
  withSeriesSource,
} from '../utils/customReportDraft';

type CustomReportEditScreenProps = RootStackScreenProps<'CustomReportEdit'>;

const NAME_MAX = 80;
const LABEL_MAX = 60;
const FORMULA_MAX = 200;

interface DraftState {
  name: string;
  bucket: CustomReportBucket;
  series: CustomReportSeries[];
  /** Undefined until the person has chosen any; an empty list clears a saved choice. */
  medicationIds?: string[];
}

const EMPTY_DRAFT: DraftState = { name: '', bucket: 'day', series: [] };

const draftFromReport = (report: CustomReportResponse): DraftState => ({
  name: report.name,
  bucket: report.config.bucket,
  series: report.config.series,
  medicationIds: report.config.medicationIds,
});

const metricsOf = (
  series: readonly CustomReportSeries[]
): CustomReportMetricKey[] =>
  series.flatMap((s) => (s.source.kind === 'metric' ? [s.source.metric] : []));

const categoryLabel = (category: CustomCategory): string =>
  (category.display_name || category.name).slice(0, LABEL_MAX);

const categoryKey = (id: string): CustomReportSourceKey =>
  customReportSourceKey({ kind: 'category', categoryId: id });

/**
 * What a series can plot: the metrics, then the person's own numeric measurements. `used`
 * is an existing series, whose choice stays listed when its feature is off or its category
 * was deleted.
 */
function useSourceOptions(used?: CustomReportSeries) {
  const { t } = useTranslation();
  const { isEnabled, hiddenCustomCategories } = useMobileFeatures();
  const { data } = useCustomCategories();
  const categories = useMemo(
    () => (data ?? []).filter(isCustomReportCategory),
    [data]
  );

  const sections = useMemo<PickerSection<CustomReportSourceKey>[]>(() => {
    const own = withoutHiddenCategories(categories, hiddenCustomCategories).map(
      (category) => ({
        label: categoryLabel(category),
        value: categoryKey(category.id),
      })
    );
    if (used?.source.kind === 'category') {
      const { categoryId } = used.source;
      const value = categoryKey(categoryId);
      if (!own.some((option) => option.value === value)) {
        const category = categories.find((c) => c.id === categoryId);
        own.push({
          label: category ? categoryLabel(category) : used.label,
          value,
        });
      }
    }
    return [
      ...customMetricSections(t, isEnabled, used ? metricsOf([used]) : []),
      ...(own.length > 0
        ? [
            {
              title: t('customReports.edit.ownMeasurements', {
                defaultValue: 'Your measurements',
              }),
              options: own,
            },
          ]
        : []),
    ];
  }, [t, isEnabled, hiddenCustomCategories, categories, used]);

  const labelOf = (source: CustomReportDataSource): string | null => {
    if (source.kind === 'metric') return customMetricLabel(source.metric, t);
    const category = categories.find((c) => c.id === source.categoryId);
    return category ? categoryLabel(category) : null;
  };
  return { sections, labelOf, categories };
}

interface SeriesCardProps {
  series: CustomReportSeries;
  index: number;
  all: readonly CustomReportSeries[];
  canRemove: boolean;
  onChange: (next: CustomReportSeries) => void;
  onRemove: () => void;
}

const SeriesCard: React.FC<SeriesCardProps> = ({
  series,
  index,
  all,
  canRemove,
  onChange,
  onRemove,
}) => {
  const { t } = useTranslation();
  const { sections, labelOf } = useSourceOptions(series);

  const chartLabels: Record<CustomReportChartType, string> = {
    line: t('customReports.edit.chartLine', { defaultValue: 'Line' }),
    smooth: t('customReports.edit.chartSmooth', {
      defaultValue: 'Smooth line',
    }),
    step: t('customReports.edit.chartStep', { defaultValue: 'Steps' }),
    bar: t('customReports.edit.chartBar', { defaultValue: 'Bars' }),
    area: t('customReports.edit.chartArea', { defaultValue: 'Area' }),
    scatter: t('customReports.edit.chartScatter', { defaultValue: 'Dots' }),
  };
  const smoothingLabels: Record<CustomReportSmoothing, string> = {
    none: t('customReports.edit.smoothingNone', { defaultValue: 'None' }),
    sma: t('customReports.edit.smoothingSma', {
      defaultValue: 'Moving average',
    }),
    ema: t('customReports.edit.smoothingEma', {
      defaultValue: 'Exponential average',
    }),
    polynomial: t('customReports.edit.smoothingPolynomial', {
      defaultValue: 'Curve fit',
    }),
  };
  const smoothingOptions = CUSTOM_REPORT_SMOOTHING.map((mode) => ({
    label: smoothingLabels[mode],
    value: mode,
  }));
  const polyOrderOptions = Array.from(
    { length: CUSTOM_REPORT_MAX_POLY_ORDER - CUSTOM_REPORT_MIN_POLY_ORDER + 1 },
    (_, i) => ({
      label: t('customReports.edit.polyOrderOption', {
        defaultValue: 'Order {{order}}',
        order: CUSTOM_REPORT_MIN_POLY_ORDER + i,
      }),
      value: CUSTOM_REPORT_MIN_POLY_ORDER + i,
    })
  );
  const chartOptions = CUSTOM_REPORT_CHART_TYPES.map((type) => ({
    label: chartLabels[type],
    value: type,
  }));

  const formulaIssue =
    series.source.kind === 'formula'
      ? formulaProblem(series.source.expression, all)
      : null;
  const problem =
    formulaIssue?.kind === 'syntax'
      ? formulaIssue.message
      : formulaIssue?.kind === 'noMetric'
        ? t('customReports.edit.formulaNeedsMetric', {
            defaultValue: 'A formula must use at least one metric.',
          })
        : null;

  const changeSource = (key: CustomReportSourceKey) => {
    if (series.source.kind === 'formula') return;
    const source = customReportSourceOf(key);
    const oldLabel = labelOf(series.source);
    const label = labelOf(source) ?? series.label;
    // A label the person typed stays; one that was just the metric's name follows it.
    const keepLabel = series.label !== oldLabel && series.label.trim() !== '';
    onChange(
      withSeriesSource(series, source, keepLabel ? series.label : label)
    );
  };

  return (
    <View
      testID={`custom-report-series-${index}`}
      className="bg-surface rounded-xl p-4 my-2 shadow-sm"
    >
      <View className="flex-row items-center mb-3">
        <View
          className="w-3 h-3 rounded-full mr-2"
          style={{ backgroundColor: customReportSeriesColor(series.color) }}
        />
        <Text className="flex-1 text-text-primary font-semibold">
          {t('customReports.edit.seriesTitle', {
            defaultValue: 'Series {{number}}',
            number: index + 1,
          })}
        </Text>
        {canRemove ? (
          <Button
            variant="ghost"
            testID={`custom-report-series-remove-${index}`}
            accessibilityLabel={t('customReports.edit.removeSeries', {
              defaultValue: 'Remove series',
            })}
            onPress={onRemove}
          >
            {t('common.remove', { defaultValue: 'Remove' })}
          </Button>
        ) : null}
      </View>

      <Text className="text-sm font-semibold text-text-secondary mb-1.5">
        {t('customReports.edit.seriesLabel', { defaultValue: 'Label' })}
      </Text>
      <FormInput
        testID={`custom-report-series-label-${index}`}
        value={series.label}
        maxLength={LABEL_MAX}
        onChangeText={(label) => onChange({ ...series, label })}
      />

      {series.source.kind !== 'formula' ? (
        <>
          <Text className="text-sm font-semibold text-text-secondary mb-1.5 mt-3">
            {t('customReports.edit.metric', { defaultValue: 'Metric' })}
          </Text>
          <BottomSheetPicker
            value={customReportSourceKey(series.source)}
            sections={sections}
            onSelect={changeSource}
            searchable
            title={t('customReports.edit.metric', { defaultValue: 'Metric' })}
          />
        </>
      ) : (
        <>
          <Text className="text-sm font-semibold text-text-secondary mb-1.5 mt-3">
            {t('customReports.edit.formula', { defaultValue: 'Formula' })}
          </Text>
          <FormInput
            testID={`custom-report-series-formula-${index}`}
            value={series.source.expression}
            maxLength={FORMULA_MAX}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={t('customReports.edit.formulaPlaceholder', {
              defaultValue: 'e.g. weight / 2.2',
            })}
            onChangeText={(expression) =>
              onChange({ ...series, source: { kind: 'formula', expression } })
            }
          />
          {problem ? (
            <Text className="text-xs text-icon-danger mt-1">{problem}</Text>
          ) : (
            <Text className="text-xs text-text-muted mt-1">
              {t('customReports.edit.formulaHint', {
                defaultValue:
                  'Use a metric series by its id ({{id}}) or any metric by its name, like resting_heart_rate.',
                id:
                  all.find((s) => s.source.kind !== 'formula')?.id ?? 'weight',
              })}
            </Text>
          )}
        </>
      )}

      <Text className="text-sm font-semibold text-text-secondary mb-1.5 mt-3">
        {t('customReports.edit.chartType', { defaultValue: 'Drawn as' })}
      </Text>
      <BottomSheetPicker
        value={series.chart}
        options={chartOptions}
        onSelect={(chart) => onChange({ ...series, chart })}
        title={t('customReports.edit.chartType', { defaultValue: 'Drawn as' })}
      />

      <Text className="text-sm font-semibold text-text-secondary mb-1.5 mt-3">
        {t('customReports.edit.axis', { defaultValue: 'Axis' })}
      </Text>
      <SegmentedControl
        segments={[
          {
            key: 'left',
            label: t('customReports.edit.axisLeft', { defaultValue: 'Left' }),
          },
          {
            key: 'right',
            label: t('customReports.edit.axisRight', { defaultValue: 'Right' }),
          },
        ]}
        activeKey={series.axis}
        onSelect={(axis) => onChange({ ...series, axis })}
      />

      <Text className="text-sm font-semibold text-text-secondary mb-1.5 mt-3">
        {t('customReports.edit.color', { defaultValue: 'Colour' })}
      </Text>
      <View className="flex-row flex-wrap gap-3">
        {CUSTOM_REPORT_PALETTE.map((hex, colorIndex) => (
          <Pressable
            key={hex}
            testID={`custom-report-series-${index}-color-${colorIndex}`}
            accessibilityRole="button"
            accessibilityState={{ selected: series.color === colorIndex }}
            accessibilityLabel={t('customReports.edit.colorOption', {
              defaultValue: 'Colour {{number}}',
              number: colorIndex + 1,
            })}
            onPress={() => onChange({ ...series, color: colorIndex })}
            className="w-8 h-8 rounded-full items-center justify-center"
            style={{
              backgroundColor: hex,
              borderWidth: series.color === colorIndex ? 3 : 0,
              borderColor: '#ffffff',
            }}
          />
        ))}
      </View>

      <Text className="text-sm font-semibold text-text-secondary mb-1.5 mt-3">
        {t('customReports.edit.smoothing', { defaultValue: 'Smoothing' })}
      </Text>
      <BottomSheetPicker
        value={series.smoothing}
        options={smoothingOptions}
        onSelect={(smoothing) =>
          onChange({
            ...series,
            smoothing,
            smoothingWindow:
              smoothing !== 'sma' &&
              series.smoothingWindow !== undefined &&
              (series.smoothingWindow < CUSTOM_REPORT_MIN_SMA_WINDOW ||
                series.smoothingWindow > CUSTOM_REPORT_MAX_SMA_WINDOW)
                ? undefined
                : series.smoothingWindow,
          })
        }
        title={t('customReports.edit.smoothing', {
          defaultValue: 'Smoothing',
        })}
      />
      {series.smoothing === 'sma' ? (
        <>
          <Text className="text-xs text-text-muted mt-2 mb-1">
            {t('customReports.edit.smaWindow', {
              defaultValue:
                'Average over the last {{min}} to {{max}} values (blank is {{default}}).',
              min: CUSTOM_REPORT_MIN_SMA_WINDOW,
              max: CUSTOM_REPORT_MAX_SMA_WINDOW,
              default: CUSTOM_REPORT_SMOOTHING_WINDOW,
            })}
          </Text>
          <FormInput
            testID={`custom-report-series-window-${index}`}
            value={series.smoothingWindow?.toString() ?? ''}
            keyboardType="number-pad"
            maxLength={2}
            onChangeText={(text) => {
              const digits = text.replace(/\D/g, '');
              onChange({
                ...series,
                smoothingWindow: digits === '' ? undefined : Number(digits),
              });
            }}
          />
        </>
      ) : null}
      {series.smoothing === 'polynomial' ? (
        <View className="mt-2">
          <BottomSheetPicker
            value={series.polyOrder ?? CUSTOM_REPORT_DEFAULT_POLY_ORDER}
            options={polyOrderOptions}
            onSelect={(polyOrder) => onChange({ ...series, polyOrder })}
            title={t('customReports.edit.polyOrder', {
              defaultValue: 'Curve order',
            })}
          />
        </View>
      ) : null}

      <View className="flex-row items-center mt-4">
        <Text className="flex-1 text-text-primary text-sm font-semibold mr-3">
          {t('customReports.edit.trend', { defaultValue: 'Show trend line' })}
        </Text>
        <Switch
          testID={`custom-report-series-trend-${index}`}
          accessibilityLabel={t('customReports.edit.trend', {
            defaultValue: 'Show trend line',
          })}
          value={series.trend === true}
          onValueChange={(trend) => onChange({ ...series, trend })}
        />
      </View>
    </View>
  );
};

interface MedicationMarksCardProps {
  value: readonly string[] | undefined;
  onChange: (next: string[]) => void;
}

/** Which medications' start, dose changes and stop the chart marks. */
const MedicationMarksCard: React.FC<MedicationMarksCardProps> = ({
  value,
  onChange,
}) => {
  const { t } = useTranslation();
  const { isEnabled } = useMobileFeatures();
  const shown = isEnabled('medications');
  const { data: medications } = useMedications({ enabled: shown });
  if (!shown || !medications || medications.length === 0) return null;
  // One deleted since it was chosen has no switch here, so it is let go.
  const chosen = (value ?? []).filter((id) =>
    medications.some((medication) => medication.id === id)
  );
  const full = chosen.length >= CUSTOM_REPORT_MAX_MEDICATIONS;
  return (
    <View className="bg-surface rounded-xl p-4 my-2 shadow-sm">
      <Text className="text-text-primary font-semibold">
        {t('customReports.marks.choose', {
          defaultValue: 'Mark medication changes',
        })}
      </Text>
      <Text className="text-xs text-text-muted mt-1">
        {t('customReports.marks.hint', {
          defaultValue:
            'Draws a line on the day a medication started, changed dose or stopped. Up to {{max}}.',
          max: CUSTOM_REPORT_MAX_MEDICATIONS,
        })}
      </Text>
      {medications.map((medication) => {
        const name = medication.display_name || medication.name;
        const on = chosen.includes(medication.id);
        return (
          <View key={medication.id} className="flex-row items-center mt-3">
            <Text className="flex-1 text-text-primary text-sm mr-3">
              {name}
            </Text>
            <Switch
              testID={`custom-report-medication-${medication.id}`}
              accessibilityLabel={name}
              value={on}
              disabled={!on && full}
              onValueChange={(next) =>
                onChange(
                  next
                    ? [...chosen, medication.id]
                    : chosen.filter((id) => id !== medication.id)
                )
              }
            />
          </View>
        );
      })}
    </View>
  );
};

/**
 * Create or edit a saved custom report (#2275): name, bucket and up to six series, each a
 * metric or a formula. What this screen does not show (tab placements, smoothing, markers)
 * is sent back unchanged when editing.
 */
const CustomReportEditScreen: React.FC<CustomReportEditScreenProps> = ({
  navigation,
  route,
}) => {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const usesNativeHeader = useNativeIOSHeadersActive();
  const { sections: addSections, labelOf, categories } = useSourceOptions();
  const reportId = route.params?.reportId;
  const isEditing = reportId !== undefined;

  const { reports, isLoading } = useCustomReportList();
  const existing = useMemo(
    () => reports.find((r) => r.id === reportId),
    [reports, reportId]
  );

  const [draft, setDraft] = useState<DraftState>(() =>
    existing ? draftFromReport(existing) : EMPTY_DRAFT
  );
  // The list may still be loading on first render (a deep link, a cold start): seed
  // once when it arrives, during render so there is no blank frame.
  const [seededId, setSeededId] = useState<string | null>(existing?.id ?? null);
  if (existing && seededId !== existing.id) {
    setSeededId(existing.id);
    setDraft(draftFromReport(existing));
  }

  const { mutateAsync: saveReport, isPending: isSaving } =
    useSaveCustomReport();
  const { mutateAsync: removeReport, isPending: isDeleting } =
    useDeleteCustomReport();
  const setCustomReportPinned = useAppPreferencesStore(
    (state) => state.setCustomReportPinned
  );
  const busy = isSaving || isDeleting;

  const canAddSeries = draft.series.length < MAX_REPORT_SERIES;

  const updateSeries = (index: number, next: CustomReportSeries) =>
    setDraft((current) => ({
      ...current,
      series: current.series.map((s, i) => (i === index ? next : s)),
    }));

  const addSource = (key: CustomReportSourceKey) => {
    const source = customReportSourceOf(key);
    const units = Object.fromEntries(
      categories.map((category) => [category.id, category.measurement_type])
    );
    setDraft((current) => ({
      ...current,
      series: [
        ...current.series,
        newDataSeries(source, labelOf(source) ?? '', current.series, units),
      ],
    }));
  };

  const addFormula = () =>
    setDraft((current) => ({
      ...current,
      series: [
        ...current.series,
        newFormulaSeries(
          t('customReports.edit.formulaDefaultLabel', {
            defaultValue: 'Formula',
          }),
          current.series
        ),
      ],
    }));

  const removeSeries = (index: number) =>
    setDraft((current) => ({
      ...current,
      series: current.series.filter((_, i) => i !== index),
    }));

  const save = async () => {
    if (busy) return;
    if (isEditing && !existing) {
      Toast.show({
        type: 'error',
        text1: t('customReports.edit.saveFailed', {
          defaultValue: 'Failed to save report',
        }),
        text2: t('common.tryAgain', { defaultValue: 'Please try again.' }),
      });
      return;
    }
    const checked = checkReportDraft(
      draft.name.trim(),
      draft.bucket,
      draft.series,
      existing?.config,
      draft.medicationIds
    );
    if (!checked.ok) {
      Toast.show({
        type: 'error',
        text1: t('customReports.edit.checkForm', {
          defaultValue: 'Check the report',
        }),
        text2:
          checked.message ??
          t('customReports.edit.cannotSave', {
            defaultValue: 'This report cannot be saved.',
          }),
      });
      return;
    }
    try {
      const saved = await saveReport({ body: checked.body, id: reportId });
      // A server from before medication marks drops the choice without an error.
      if (
        checked.body.config.medicationIds?.length &&
        saved.config.medicationIds === undefined
      ) {
        Toast.show({
          type: 'info',
          text1: t('customReports.edit.saved', {
            defaultValue: 'Report saved',
          }),
          text2: t('customReports.marks.serverTooOld', {
            defaultValue: 'Update your server to mark medication changes.',
          }),
        });
        navigation.goBack();
        return;
      }
      Toast.show({
        type: 'success',
        text1: t('customReports.edit.saved', { defaultValue: 'Report saved' }),
      });
      navigation.goBack();
    } catch (error) {
      Toast.show({
        type: 'error',
        text1: t('customReports.edit.saveFailed', {
          defaultValue: 'Failed to save report',
        }),
        // The report passed this app's own check, so a server that finds it invalid is
        // from before something in it, a metric or a measurement of the person's own.
        text2:
          error instanceof ApiError && error.statusCode === 400
            ? t('customReports.edit.serverTooOld', {
                defaultValue:
                  'Your server does not know something in this report. Update it and try again.',
              })
            : (getApiErrorMessage(error) ??
              t('common.tryAgain', { defaultValue: 'Please try again.' })),
      });
    }
  };

  const confirmDelete = () => {
    if (!reportId || busy) return;
    Alert.alert(
      t('customReports.edit.deleteTitle', { defaultValue: 'Delete report' }),
      t('customReports.edit.deleteMessage', {
        defaultValue: 'Delete this report everywhere? This cannot be undone.',
      }),
      [
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('common.delete', { defaultValue: 'Delete' }),
          style: 'destructive',
          onPress: () => {
            void (async () => {
              try {
                await removeReport(reportId);
                setCustomReportPinned(reportId, false);
                Toast.show({
                  type: 'success',
                  text1: t('customReports.edit.deleted', {
                    defaultValue: 'Report deleted',
                  }),
                });
                navigation.goBack();
              } catch (error) {
                Toast.show({
                  type: 'error',
                  text1: t('customReports.edit.deleteFailed', {
                    defaultValue: 'Failed to delete report',
                  }),
                  text2:
                    getApiErrorMessage(error) ??
                    t('common.tryAgain', { defaultValue: 'Please try again.' }),
                });
              }
            })();
          },
        },
      ]
    );
  };

  const header = useScreenHeader({
    title: isEditing
      ? t('customReports.edit.editTitle', { defaultValue: 'Edit report' })
      : t('customReports.edit.createTitle', { defaultValue: 'New report' }),
    left: { kind: 'back', disabled: busy },
    right: {
      kind: 'primary',
      placement: 'native-only',
      busy: isSaving,
      disabled: busy,
      onPress: () => void save(),
    },
  });

  if (isEditing && isLoading) {
    return (
      <View className="flex-1 bg-background">
        {header}
        <StatusView
          loading
          title={t('customReports.edit.loading', {
            defaultValue: 'Loading report...',
          })}
        />
      </View>
    );
  }

  if (isEditing && !existing) {
    return (
      <View className="flex-1 bg-background">
        {header}
        <StatusView
          title={t('customReports.edit.notFound', {
            defaultValue: 'This report no longer exists.',
          })}
        />
      </View>
    );
  }

  const bucketLabels: Record<CustomReportBucket, string> = {
    day: t('customReports.edit.bucketDay', { defaultValue: 'Day' }),
    week: t('customReports.edit.bucketWeek', { defaultValue: 'Week' }),
    month: t('customReports.edit.bucketMonth', { defaultValue: 'Month' }),
  };

  return (
    <View className="flex-1 bg-background">
      {header}
      <KeyboardAwareScrollView
        contentContainerStyle={{
          padding: 16,
          paddingBottom: insets.bottom + 96,
        }}
        keyboardShouldPersistTaps="handled"
      >
        <Text className="text-sm font-semibold text-text-secondary mb-1.5">
          {t('customReports.edit.name', { defaultValue: 'Name' })}
        </Text>
        <FormInput
          testID="custom-report-name"
          value={draft.name}
          maxLength={NAME_MAX}
          placeholder={t('customReports.edit.namePlaceholder', {
            defaultValue: 'e.g. Weight and calories',
          })}
          onChangeText={(name) => setDraft((current) => ({ ...current, name }))}
        />

        <Text className="text-sm font-semibold text-text-secondary mb-1.5 mt-4">
          {t('customReports.edit.bucket', { defaultValue: 'Group values by' })}
        </Text>
        <SegmentedControl
          segments={CUSTOM_REPORT_BUCKETS.map((key) => ({
            key,
            label: bucketLabels[key],
          }))}
          activeKey={draft.bucket}
          onSelect={(bucket) => setDraft((current) => ({ ...current, bucket }))}
        />

        {draft.series.map((series, index) => (
          <SeriesCard
            key={series.id}
            series={series}
            index={index}
            all={draft.series}
            canRemove={draft.series.length > 1}
            onChange={(next) => updateSeries(index, next)}
            onRemove={() => removeSeries(index)}
          />
        ))}

        {canAddSeries ? (
          <View className="flex-row gap-3 mt-2">
            <View className="flex-1">
              <BottomSheetPicker
                value={'' as CustomReportSourceKey}
                sections={addSections}
                onSelect={addSource}
                searchable
                title={t('customReports.edit.addMetric', {
                  defaultValue: 'Add a metric',
                })}
                renderTrigger={({ onPress }) => (
                  <Button
                    variant="secondary"
                    testID="custom-report-add-metric"
                    onPress={onPress}
                  >
                    {t('customReports.edit.addMetric', {
                      defaultValue: 'Add a metric',
                    })}
                  </Button>
                )}
              />
            </View>
            <Button
              variant="outline"
              testID="custom-report-add-formula"
              onPress={addFormula}
            >
              {t('customReports.edit.addFormula', {
                defaultValue: 'Add a formula',
              })}
            </Button>
          </View>
        ) : (
          <Text className="text-xs text-text-muted mt-2">
            {t('customReports.edit.seriesLimit', {
              defaultValue: 'A report can have up to {{max}} series.',
              max: MAX_REPORT_SERIES,
            })}
          </Text>
        )}

        <MedicationMarksCard
          value={draft.medicationIds}
          onChange={(medicationIds) =>
            setDraft((current) => ({ ...current, medicationIds }))
          }
        />

        {isEditing ? (
          <Button
            variant="destructive"
            testID="custom-report-delete"
            className="mt-6"
            disabled={busy}
            onPress={confirmDelete}
          >
            {t('customReports.edit.delete', { defaultValue: 'Delete report' })}
          </Button>
        ) : null}
      </KeyboardAwareScrollView>
      {!usesNativeHeader ? (
        <FooterSaveBar
          onPress={() => void save()}
          busy={isSaving}
          disabled={busy}
        />
      ) : null}
    </View>
  );
};

export default CustomReportEditScreen;
