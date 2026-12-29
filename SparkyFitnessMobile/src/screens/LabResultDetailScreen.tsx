import React, { useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  type ScrollViewInstance,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import { labRangeStatus } from '@workspace/shared';
import Button from '../components/ui/Button';
import Icon from '../components/Icon';
import LabHistoryChart from '../components/labs/LabHistoryChart';
import LabRangeBar from '../components/labs/LabRangeBar';
import LabStatusBadge from '../components/labs/LabStatusBadge';
import LabMarkerMergePanel from '../components/labs/LabMarkerMergePanel';
import LabMarkerRenamePanel from '../components/labs/LabMarkerRenamePanel';
import LabResultMovePanel from '../components/labs/LabResultMovePanel';
import SegmentedControl from '../components/SegmentedControl';
import { useRefetchOnFocus } from '../hooks/useRefetchOnFocus';
import { useScreenHeader } from '../hooks/useScreenHeader';
import {
  useDeleteLabMarker,
  useDeleteLabResult,
  useLabHistory,
  useLabMarkers,
} from '../hooks/useLabResults';
import { formatDateLabel } from '../utils/dateUtils';
import { useLabMarkerLabels } from '../utils/labMarkerLabels';
import {
  effectiveLabRange,
  formatLabRange,
  formatLabValue,
  labHistoryPoints,
  labPlottedResults,
  labMarkerQueryFromId,
  labMergeDestinations,
  labResultStatus,
  labResultText,
  matchesLabFastingFilter,
  type LabFastingFilter,
} from '../utils/labResults';
import type { LabResultResponse } from '@workspace/shared';
import type { RootStackScreenProps } from '../types/navigation';

type Props = RootStackScreenProps<'LabResultDetail'>;

const NO_RANGE = { ref_range_low: null, ref_range_high: null };

/** One marker: its range, a chart over time, and every result with delete. */
const LabResultDetailScreen: React.FC<Props> = ({ navigation, route }) => {
  const { marker: markerId, name } = route.params;
  const { t, i18n } = useTranslation();
  const insets = useSafeAreaInsets();
  const dateLocale = i18n.language.startsWith('pl') ? 'pl-PL' : 'en-US';
  const { markers, labels: namedLabels } = useLabMarkers();
  const catalogLabels = useLabMarkerLabels();
  const labels = namedLabels ?? catalogLabels;
  const marker = markers.find((m) => m.id === markerId);
  const history = useLabHistory(labMarkerQueryFromId(markerId));
  const deleteResult = useDeleteLabResult();
  const deleteMarker = useDeleteLabMarker();
  useRefetchOnFocus(() => void history.refetch(), true);
  const markerQuery = labMarkerQueryFromId(markerId);
  const [tool, setTool] = useState<'rename' | 'merge' | null>(null);
  const [moving, setMoving] = useState<LabResultResponse | null>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const [fastingFilter, setFastingFilter] = useState<LabFastingFilter>('all');

  const title =
    marker?.name ??
    name ??
    t('screens.labResultDetail', { defaultValue: 'Lab result' });
  const confirmDeleteMarker = () => {
    if (!markerQuery) return;
    Alert.alert(
      t('labs.deleteMarkerTitle', { defaultValue: 'Delete marker' }),
      t('labs.deleteMarkerMessage', {
        defaultValue:
          'Delete {{name}} and all of its results? This cannot be undone.',
        name: title,
      }),
      [
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('common.delete', { defaultValue: 'Delete' }),
          style: 'destructive',
          onPress: () =>
            deleteMarker.mutate(markerQuery, {
              onSuccess: () => navigation.goBack(),
              onError: () =>
                Toast.show({
                  type: 'error',
                  text1: t('labs.deleteMarkerFailed', {
                    defaultValue: 'Could not delete the marker',
                  }),
                }),
            }),
        },
      ]
    );
  };

  const header = useScreenHeader({
    title,
    nativeTitle: title,
    left: { kind: 'back' },
    right: [
      {
        kind: 'icon',
        ionicon: 'add-outline',
        sfSymbol: 'plus',
        role: 'primary',
        accessibilityLabel: t('labs.add', { defaultValue: 'Add lab result' }),
        onPress: () =>
          navigation.navigate('LabResultAdd', { marker: markerId }),
      },
      {
        kind: 'menu',
        accessibilityLabel: t('labs.moreActions', {
          defaultValue: 'More actions',
        }),
        items: [
          ...(marker
            ? [
                {
                  label: t('labs.rename.title', {
                    defaultValue: 'Rename marker',
                  }),
                  sfSymbol: 'pencil',
                  icon: 'pencil' as const,
                  onPress: () => setTool('rename'),
                },
              ]
            : []),
          ...(marker
            ? [
                {
                  label: t('labs.merge.withThis', {
                    defaultValue: 'Merge this marker into another',
                  }),
                  sfSymbol: 'arrow.triangle.merge',
                  icon: 'swap-horizontal' as const,
                  onPress: () => {
                    setTool('merge');
                    scrollRef.current?.scrollTo({ y: 0, animated: true });
                  },
                },
              ]
            : []),
          {
            label: t('labs.deleteMarker', {
              defaultValue: 'Delete marker and all results',
            }),
            sfSymbol: 'trash',
            icon: 'trash',
            onPress: confirmDeleteMarker,
          },
        ],
        identifier: 'lab-result-detail-menu',
      },
    ],
  });

  const allResults = useMemo(() => history.data ?? [], [history.data]);
  // The filter shows once any result of the marker has the flag set.
  const hasFasting = allResults.some((r) => r.fasting != null);
  const results = useMemo(
    () =>
      hasFasting
        ? allResults.filter((r) => matchesLabFastingFilter(r, fastingFilter))
        : allResults,
    [allResults, hasFasting, fastingFilter]
  );
  const latest = results[0] ?? null;
  const fallback = marker ?? NO_RANGE;

  // The latest result's own range wins, then the marker's.
  const unit = latest?.unit || marker?.unit || '';
  // The chart shares one scale, so it plots only results in the latest unit.
  const points = labHistoryPoints(results, unit, marker?.ref_range_unit);
  // The reference band belongs to the plotted unit: it comes from the newest
  // plotted result, never from a latest result the chart left out (its bounds
  // may be in a unit nobody recorded). With nothing plotted there is no band.
  const plotted = labPlottedResults(results, unit, marker?.ref_range_unit);
  const newestPlotted = plotted[plotted.length - 1] ?? null;
  const chartBounds = newestPlotted
    ? effectiveLabRange(newestPlotted, fallback)
    : { low: null, high: null };
  const otherUnitCount =
    results.filter((r) => r.value_numeric !== null).length - points.length;
  const { low, high } = effectiveLabRange(latest, fallback);
  const range = formatLabRange(low, high, unit);

  const confirmDelete = (resultId: string) => {
    Alert.alert(
      t('labs.deleteTitle', { defaultValue: 'Delete result' }),
      t('labs.deleteMessage', {
        defaultValue: 'Delete this lab result?',
      }),
      [
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('common.delete', { defaultValue: 'Delete' }),
          style: 'destructive',
          onPress: () =>
            deleteResult.mutate(resultId, {
              onError: () =>
                Toast.show({
                  type: 'error',
                  text1: t('labs.deleteFailed', {
                    defaultValue: 'Could not delete the result',
                  }),
                }),
            }),
        },
      ]
    );
  };

  return (
    <View className="flex-1 bg-background">
      {header}
      <ScrollView
        ref={scrollRef}
        className="flex-1 bg-background"
        contentContainerStyle={{
          padding: 16,
          paddingBottom: insets.bottom + 24,
          gap: 16,
        }}
      >
        {history.isLoading ? (
          <ActivityIndicator />
        ) : history.isError ? (
          <View className="items-center py-8">
            <Text className="text-text-secondary text-base mb-3">
              {t('labs.loadFailed', {
                defaultValue: 'Could not load your lab results.',
              })}
            </Text>
            <Button variant="secondary" onPress={() => void history.refetch()}>
              {t('common.retry', { defaultValue: 'Retry' })}
            </Button>
          </View>
        ) : (
          <>
            {moving && (
              <LabResultMovePanel
                result={moving}
                markers={markers}
                labels={labels}
                onDone={() => setMoving(null)}
              />
            )}
            {tool === 'rename' && marker && (
              <LabMarkerRenamePanel
                markerId={marker.markerId}
                markerKey={marker.markerKey}
                name={marker.name}
                catalogName={
                  marker.markerKey &&
                  catalogLabels[marker.markerKey] &&
                  catalogLabels[marker.markerKey] !== marker.name
                    ? catalogLabels[marker.markerKey]
                    : undefined
                }
                onDone={() => setTool(null)}
                onMergeInstead={() => setTool('merge')}
              />
            )}
            {tool === 'merge' && marker && (
              <LabMarkerMergePanel
                source={marker}
                markers={labMergeDestinations(markers, labels)}
                onCancel={() => setTool(null)}
                onMerged={(target) =>
                  navigation.replace('LabResultDetail', {
                    marker: target.id,
                    name: target.name,
                  })
                }
              />
            )}
            {hasFasting && (
              <SegmentedControl<LabFastingFilter>
                segments={[
                  {
                    key: 'all',
                    label: t('labs.fasting.all', { defaultValue: 'All' }),
                  },
                  {
                    key: 'fasting',
                    label: t('labs.fasting.yes', { defaultValue: 'Fasting' }),
                  },
                  {
                    key: 'not_fasting',
                    label: t('labs.fasting.no', {
                      defaultValue: 'Not fasting',
                    }),
                  },
                ]}
                activeKey={fastingFilter}
                onSelect={setFastingFilter}
              />
            )}
            <View className="bg-surface rounded-xl p-4 gap-3">
              <View className="flex-row items-end justify-between">
                <View>
                  <Text className="text-text-muted text-xs">
                    {t('labs.latest', { defaultValue: 'Latest' })}
                  </Text>
                  <Text className="text-text-primary text-2xl font-bold">
                    {latest ? labResultText(latest) : '-'}
                  </Text>
                </View>
                {latest && (
                  <LabStatusBadge status={labResultStatus(latest, fallback)} />
                )}
              </View>
              {range && (
                <Text className="text-text-secondary text-sm">
                  {t('labs.referenceRange', {
                    defaultValue: 'Reference range: {{range}}',
                    range,
                  })}
                </Text>
              )}
              {points.length === 1 &&
              chartBounds.low != null &&
              chartBounds.high != null ? (
                <LabRangeBar
                  value={points[0].value}
                  low={chartBounds.low}
                  high={chartBounds.high}
                  unit={unit}
                  status={labRangeStatus(
                    points[0].value,
                    chartBounds.low,
                    chartBounds.high
                  )}
                />
              ) : (
                <LabHistoryChart
                  points={points}
                  refRangeLow={chartBounds.low}
                  refRangeHigh={chartBounds.high}
                />
              )}
              {otherUnitCount > 0 && (
                <Text className="text-text-muted text-xs">
                  {t('labs.chartOtherUnits', {
                    defaultValue_one:
                      '{{count}} result in another unit is not plotted.',
                    defaultValue_other:
                      '{{count}} results in other units are not plotted.',
                    defaultValue:
                      '{{count}} results in other units are not plotted.',
                    count: otherUnitCount,
                  })}
                </Text>
              )}
            </View>

            {results.length > 0 && (
              <View className="bg-surface rounded-xl overflow-hidden">
                {results.map((result, index) => {
                  const resultRange = formatLabRange(
                    result.ref_range_low,
                    result.ref_range_high,
                    result.unit
                  );
                  return (
                    <View
                      key={result.id}
                      className={`px-4 py-3 flex-row items-center justify-between ${
                        index > 0 ? 'border-t border-border-subtle' : ''
                      }`}
                    >
                      <View className="flex-1 mr-3">
                        <Text className="text-text-primary text-base font-semibold">
                          {result.value_numeric !== null
                            ? formatLabValue(
                                result.value_numeric,
                                result.unit || unit
                              )
                            : labResultText(result)}
                        </Text>
                        <Text className="text-text-muted text-xs mt-0.5">
                          {formatDateLabel(result.entry_date, t, dateLocale)}
                          {resultRange ? ` · ${resultRange}` : ''}
                          {result.fasting === true
                            ? ` · ${t('labs.fasting.yes', { defaultValue: 'Fasting' })}`
                            : result.fasting === false
                              ? ` · ${t('labs.fasting.no', { defaultValue: 'Not fasting' })}`
                              : ''}
                          {result.notes ? ` · ${result.notes}` : ''}
                        </Text>
                      </View>
                      <View className="mr-3">
                        <LabStatusBadge
                          status={labResultStatus(result, fallback)}
                        />
                      </View>
                      <TouchableOpacity
                        onPress={() => {
                          setMoving(result);
                          // The form opens at the top of the page.
                          scrollRef.current?.scrollTo({ y: 0, animated: true });
                        }}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        style={{ marginLeft: 4, marginRight: 8 }}
                        accessibilityRole="button"
                        accessibilityLabel={t('labs.move.title', {
                          defaultValue: 'Move result',
                        })}
                      >
                        <Icon name="swap-horizontal" size={20} color="#999" />
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => confirmDelete(result.id)}
                        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        style={{ marginLeft: 4 }}
                        accessibilityRole="button"
                        accessibilityLabel={t('common.delete', {
                          defaultValue: 'Delete',
                        })}
                      >
                        <Icon name="trash" size={20} color="#999" />
                      </TouchableOpacity>
                    </View>
                  );
                })}
              </View>
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
};

export default LabResultDetailScreen;
