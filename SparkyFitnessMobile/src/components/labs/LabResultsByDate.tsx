import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { LAB_MARKER_PRESETS } from '@workspace/shared';
import Button from '../ui/Button';
import Icon from '../Icon';
import LabStatusBadge from './LabStatusBadge';
import { useAllLabResults } from '../../hooks/useLabResults';
import { formatDateWithYear } from '../../utils/dayLabel';
import { useLabMarkerLabels } from '../../utils/labMarkerLabels';
import {
  formatLabRange,
  labPresetName,
  labResultMarkerId,
  labResultStatus,
  labResultText,
  labResultsByDate,
  type LabMarker,
  type LabMarkerLabels,
} from '../../utils/labResults';

interface LabResultsByDateProps {
  markers: LabMarker[];
  /** Built-in marker names, with the user's own; the catalog names otherwise. */
  labels?: LabMarkerLabels;
  /** Opens one marker's trend. */
  onOpenMarker: (marker: string, name: string) => void;
}

const NO_RANGE = { ref_range_low: null, ref_range_high: null };

/** What the server returns at most, newest first (see fetchAllLabResults). */
const RESULT_LIMIT = 5000;

/** Every result of one test day, picked from the days that have results. */
const LabResultsByDate: React.FC<LabResultsByDateProps> = ({
  markers,
  labels: namedLabels,
  onOpenMarker,
}) => {
  const { t } = useTranslation();
  const catalogLabels = useLabMarkerLabels();
  const labels = namedLabels ?? catalogLabels;
  const all = useAllLabResults();
  const days = useMemo(() => labResultsByDate(all.data ?? []), [all.data]);
  const [picked, setPicked] = useState<string | null>(null);
  const date = picked ?? days[0]?.date ?? null;
  const day = days.find((d) => d.date === date) ?? null;

  if (all.isLoading) return <ActivityIndicator />;
  if (all.isError) {
    return (
      <View className="items-center py-8">
        <Text className="text-text-secondary text-base mb-3">
          {t('labs.loadFailed', {
            defaultValue: 'Could not load your lab results.',
          })}
        </Text>
        <Button variant="secondary" onPress={() => void all.refetch()}>
          {t('common.retry', { defaultValue: 'Retry' })}
        </Button>
      </View>
    );
  }

  return (
    <View className="gap-3">
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 8 }}
        accessibilityLabel={t('labs.byDate.days', {
          defaultValue: 'Days with results',
        })}
      >
        {days.map((d) => {
          const active = d.date === date;
          return (
            <Pressable
              key={d.date}
              onPress={() => setPicked(d.date)}
              className={`px-3 py-2 rounded-full border ${
                active
                  ? 'bg-accent-primary border-accent-primary'
                  : 'bg-surface border-border-subtle'
              }`}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
            >
              <Text
                className={`text-sm ${
                  active ? 'text-white font-semibold' : 'text-text-primary'
                }`}
              >
                {formatDateWithYear(d.date)} · {d.results.length}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {(all.data?.length ?? 0) >= RESULT_LIMIT && (
        <Text className="text-xs text-text-muted">
          {t('labs.byDate.limit', {
            defaultValue:
              'Showing your newest 5,000 results. Older days are not listed.',
          })}
        </Text>
      )}

      {day && (
        <View className="bg-surface rounded-xl overflow-hidden">
          {day.results.map((result, index) => {
            const markerId = labResultMarkerId(result);
            const marker = markers.find((m) => m.id === markerId);
            const preset = LAB_MARKER_PRESETS.find(
              (p) => p.key === result.marker_key
            );
            const name =
              marker?.name ??
              (preset ? labPresetName(preset, labels) : null) ??
              t('labs.byDate.unknownMarker', {
                defaultValue: 'Unknown marker',
              });
            const range = formatLabRange(
              result.ref_range_low,
              result.ref_range_high,
              result.unit
            );
            return (
              <Pressable
                key={result.id}
                onPress={() => onOpenMarker(markerId, name)}
                className={`px-4 py-3 flex-row items-center justify-between ${
                  index > 0 ? 'border-t border-border-subtle' : ''
                }`}
                style={({ pressed }) => (pressed ? { opacity: 0.7 } : null)}
                accessibilityRole="button"
              >
                <View className="flex-1 mr-3">
                  <Text className="text-base font-semibold text-text-primary">
                    {name}
                  </Text>
                  <Text className="text-xs text-text-muted mt-0.5">
                    {labResultText(result)}
                    {range ? ` · ${range}` : ''}
                    {result.fasting === true
                      ? ` · ${t('labs.fasting.yes', { defaultValue: 'Fasting' })}`
                      : result.fasting === false
                        ? ` · ${t('labs.fasting.no', { defaultValue: 'Not fasting' })}`
                        : ''}
                  </Text>
                </View>
                <View className="mr-2">
                  <LabStatusBadge
                    status={labResultStatus(result, marker ?? NO_RANGE)}
                  />
                </View>
                <Icon name="chevron-forward" size={20} color="#999" />
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
};

export default LabResultsByDate;
