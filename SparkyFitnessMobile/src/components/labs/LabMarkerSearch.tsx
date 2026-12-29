import React, { useMemo, useState } from 'react';
import { Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import {
  LAB_MARKER_PRESETS,
  type LabMarkerLabels,
  type LabMarkerPreset,
} from '@workspace/shared';
import {
  buildLabPickerOptions,
  labPresetName,
  type LabMarker,
} from '../../utils/labResults';

const PICKER_LIMIT = 40;

/** A marker picked in the search: a built-in one, one of the user's own, or a new one. */
export type LabMarkerSearchChoice =
  | { kind: 'builtin'; preset: LabMarkerPreset }
  | { kind: 'custom'; marker: LabMarker }
  | { kind: 'new'; name: string };

interface LabMarkerSearchProps {
  markers: LabMarker[];
  labels: LabMarkerLabels;
  onChoose: (choice: LabMarkerSearchChoice) => void;
  /** Text the search starts with, such as the name read from a report. */
  initialQuery?: string;
  inputClassName: string;
}

/**
 * Searches the user's own markers and the built-in ones, and offers the typed
 * name as a new marker when no marker has that name.
 */
const LabMarkerSearch: React.FC<LabMarkerSearchProps> = ({
  markers,
  labels,
  onChoose,
  initialQuery = '',
  inputClassName,
}) => {
  const { t } = useTranslation();
  const [textMuted] = useCSSVariable(['--color-text-muted']) as [string];
  const [search, setSearch] = useState(initialQuery);

  const options = useMemo(
    () => buildLabPickerOptions(markers, search, labels),
    [markers, search, labels]
  );

  const customName = search.trim();
  const canCreateCustom =
    customName !== '' &&
    !markers.some(
      (m) =>
        m.markerId !== null && m.name.toLowerCase() === customName.toLowerCase()
    ) &&
    !LAB_MARKER_PRESETS.some(
      (p) => labPresetName(p, labels).toLowerCase() === customName.toLowerCase()
    );

  return (
    <View className="gap-3">
      <TextInput
        value={search}
        onChangeText={setSearch}
        placeholder={t('labs.searchPlaceholder', {
          defaultValue: 'Search markers (HbA1c, LDL, ...)',
        })}
        placeholderTextColor={textMuted}
        autoCorrect={false}
        className={inputClassName}
        accessibilityLabel={t('labs.searchPlaceholder', {
          defaultValue: 'Search markers (HbA1c, LDL, ...)',
        })}
      />
      <View className="bg-surface rounded-xl overflow-hidden">
        {canCreateCustom && (
          <TouchableOpacity
            onPress={() => onChoose({ kind: 'new', name: customName })}
            className="px-4 py-3.5 border-b border-border-subtle"
            accessibilityRole="button"
          >
            <Text className="text-base font-semibold text-accent-primary">
              {t('labs.createCustom', {
                defaultValue: 'Add "{{name}}" as a new marker',
                name: customName,
              })}
            </Text>
          </TouchableOpacity>
        )}
        {options.slice(0, PICKER_LIMIT).map((option, index) => {
          const key =
            option.kind === 'custom'
              ? option.marker.id
              : `preset-${option.preset.key}`;
          const title =
            option.kind === 'custom'
              ? option.marker.name
              : labPresetName(option.preset, labels);
          const unitLabel =
            option.kind === 'custom' ? option.marker.unit : option.preset.unit;
          return (
            <TouchableOpacity
              key={key}
              onPress={() =>
                onChoose(
                  option.kind === 'custom'
                    ? { kind: 'custom', marker: option.marker }
                    : { kind: 'builtin', preset: option.preset }
                )
              }
              className={`px-4 py-3 flex-row items-center justify-between ${
                index > 0 || canCreateCustom
                  ? 'border-t border-border-subtle'
                  : ''
              }`}
              accessibilityRole="button"
            >
              <Text className="text-base text-text-primary flex-1 mr-3">
                {title}
              </Text>
              <Text className="text-xs text-text-muted">{unitLabel}</Text>
            </TouchableOpacity>
          );
        })}
        {options.length === 0 && !canCreateCustom && (
          <Text className="px-4 py-3.5 text-sm text-text-muted">
            {t('labs.noMatches', { defaultValue: 'No matching markers' })}
          </Text>
        )}
      </View>
    </View>
  );
};

export default LabMarkerSearch;
