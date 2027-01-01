import React, { useMemo, useState } from 'react';
import {
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import Icon from '../components/Icon';
import { FooterSaveBar } from '../components/FormScreenChrome';
import LabMarkerSearch from '../components/labs/LabMarkerSearch';
import LabMarkerSourceTag from '../components/labs/LabMarkerSourceTag';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import { useScreenHeader } from '../hooks/useScreenHeader';
import {
  useLabMarkerAliases,
  useLabMarkerNames,
  useLabMarkers,
} from '../hooks/useLabResults';
import { useProfile } from '../hooks/useProfile';
import { useLabMarkerLabels } from '../utils/labMarkerLabels';
import {
  labImportRowDraft,
  labImportSearchStart,
  labImportUnitTooLong,
  labImportAliases,
  previewLabImportRow,
  type LabImportMarkerChoice,
} from '../utils/labReportImport';
import {
  formatLabRange,
  formatLabValue,
  labSexFromGender,
  parseLabValue,
} from '../utils/labResults';
import type { RootStackScreenProps } from '../types/navigation';

type Props = RootStackScreenProps<'LabImportRowEdit'>;

const INPUT_CLASS =
  'bg-surface border border-border rounded-xl px-3.5 py-2.5 text-sm text-text-primary';

const boundText = (bound: number | null) =>
  bound !== null ? String(bound) : '';

/**
 * Corrects one result read from a lab report before it is saved: the marker it
 * goes to, the value, the unit and the reference range. Done hands the
 * corrections back to the review; nothing is saved here.
 */
const LabImportRowEditScreen: React.FC<Props> = ({ navigation, route }) => {
  const { t } = useTranslation();
  const usesNativeHeader = useNativeIOSHeadersActive();
  const [textMuted] = useCSSVariable(['--color-text-muted']) as [string];
  const { row } = route.params;
  const [edit, setEdit] = useState(route.params.edit);

  const { markers, labels: namedLabels } = useLabMarkers();
  const aliases = useLabMarkerAliases();
  const names = useLabMarkerNames();
  const aliasLookups = useMemo(
    () => labImportAliases(aliases.data, names.data, aliases.isSuccess),
    [aliases.isSuccess, aliases.data, names.data]
  );
  const catalogLabels = useLabMarkerLabels();
  // The person's own names for built-in markers, as the review shows them.
  const labels = namedLabels ?? catalogLabels;
  const { profile } = useProfile();
  const sex = labSexFromGender(profile?.gender);

  const [marker, setMarker] = useState<LabImportMarkerChoice | undefined>(
    edit.marker
  );
  const [picking, setPicking] = useState(false);
  const [valueText, setValueText] = useState(route.params.value);
  // Undefined until the person types in the field: until then the unit and
  // range follow the marker, so a range filled in for one unit is not kept
  // under another.
  const [unitText, setUnitText] = useState<string | undefined>();
  const [draftRange, setDraftRange] = useState<{
    unit: string;
    low: string;
    high: string;
  }>();
  const { range, next, previewEdit, rememberedEdit, boundDraft } =
    labImportRowDraft(
      row,
      edit,
      {
        marker,
        unit: unitText,
        range: draftRange,
      },
      aliasLookups
    );
  if (rememberedEdit !== edit) setEdit(rememberedEdit);
  if (boundDraft) setDraftRange(boundDraft);
  const preview = previewLabImportRow(
    row,
    markers,
    labels,
    sex,
    previewEdit,
    aliasLookups
  );
  const shownRange = range ?? {
    low: boundText(preview.range.low),
    high: boundText(preview.range.high),
  };
  const value = parseLabValue(valueText);
  const unitTooLong = labImportUnitTooLong(preview.unit);
  const canApply = next !== null && value !== null && !unitTooLong;

  const apply = () => {
    if (!next || value === null) return;
    navigation.popTo(
      'LabReportImport',
      { rowEdit: { key: row.key, edit: next, value: valueText } },
      { merge: true }
    );
  };

  const header = useScreenHeader({
    title: t('screens.labImportRowEdit', { defaultValue: 'Edit result' }),
    left: {
      kind: 'dismiss',
      onPress: () => navigation.goBack(),
      accessibilityLabel: t('common.cancel', { defaultValue: 'Cancel' }),
    },
    right: [
      {
        kind: 'primary',
        label: t('common.done', { defaultValue: 'Done' }),
        onPress: apply,
        disabled: !canApply,
        placement: 'native-only',
        identifier: 'lab-import-row-done',
      },
    ],
  });

  const printed = [
    row.result.name,
    formatLabValue(row.result.value, row.result.unit ?? ''),
    formatLabRange(row.result.ref_low, row.result.ref_high, ''),
  ]
    .filter(Boolean)
    .join(' · ');

  // A custom marker can read below zero (a T-score, base excess), and the
  // decimal pad has no minus key on iOS.
  const numberKeyboard =
    preview.target.kind === 'builtin'
      ? 'decimal-pad'
      : 'numbers-and-punctuation';

  return (
    <View className="flex-1 bg-background">
      {header}
      <ScrollView
        className="flex-1 px-4 py-3"
        contentContainerClassName="gap-4 pb-6"
        keyboardShouldPersistTaps="handled"
      >
        <Text className="text-xs text-text-muted">
          {t('labs.import.readAs', {
            defaultValue: 'On the report: {{text}}',
            text: printed,
          })}
        </Text>

        <View className="gap-1.5">
          <Text className="text-text-secondary text-sm font-medium">
            {t('labs.import.marker', { defaultValue: 'Marker' })}
          </Text>
          {picking ? (
            <LabMarkerSearch
              markers={markers}
              labels={labels}
              initialQuery={labImportSearchStart(
                row.result.name,
                markers,
                labels
              )}
              inputClassName={INPUT_CLASS}
              onChoose={(choice) => {
                setMarker(
                  choice.kind === 'builtin'
                    ? { kind: 'builtin', key: choice.preset.key }
                    : {
                        kind: 'custom',
                        name:
                          choice.kind === 'custom'
                            ? choice.marker.name
                            : choice.name,
                      }
                );
                setPicking(false);
              }}
            />
          ) : (
            <TouchableOpacity
              onPress={() => setPicking(true)}
              activeOpacity={0.7}
              className="flex-row items-center justify-between px-3 py-2.5 rounded-lg border border-border-subtle bg-raised min-h-11"
              accessibilityRole="button"
              accessibilityLabel={t('labs.import.changeMarkerFor', {
                defaultValue: 'Change the marker, now {{name}}',
                name: preview.title,
              })}
            >
              <View className="flex-row items-center gap-2 flex-1 mr-2">
                <Text
                  className="text-base text-text-primary shrink"
                  numberOfLines={1}
                >
                  {preview.title}
                </Text>
                <LabMarkerSourceTag target={preview.target} />
              </View>
              <Icon name="chevron-down" size={16} color={textMuted} />
            </TouchableOpacity>
          )}
          {preview.blocked === 'name_too_long' && (
            <Text className="text-xs text-text-danger-subtle">
              {t('labs.import.blocked.nameTooLong', {
                defaultValue:
                  'This name is too long for a marker. Pick a marker, or search for a shorter name and add it.',
              })}
            </Text>
          )}
        </View>

        <View className="gap-1.5">
          <Text className="text-text-secondary text-sm font-medium">
            {t('labs.value', { defaultValue: 'Result' })}
          </Text>
          <View className="flex-row items-center gap-2">
            <TextInput
              value={valueText}
              onChangeText={setValueText}
              keyboardType={numberKeyboard}
              selectTextOnFocus
              className={`${INPUT_CLASS} flex-1`}
              accessibilityLabel={t('labs.value', { defaultValue: 'Result' })}
            />
            <TextInput
              value={unitText ?? preview.unit}
              onChangeText={setUnitText}
              placeholder={t('labs.unit', { defaultValue: 'Unit' })}
              placeholderTextColor={textMuted}
              autoCapitalize="none"
              className={`${INPUT_CLASS} w-28`}
              accessibilityLabel={t('labs.unit', { defaultValue: 'Unit' })}
            />
          </View>
          {value === null && (
            <Text className="text-xs text-text-danger-subtle">
              {t('labs.import.valueInvalid', {
                defaultValue: 'Enter the result as a number.',
              })}
            </Text>
          )}
          {unitTooLong && (
            <Text className="text-xs text-text-danger-subtle">
              {t('labs.import.blocked.unitTooLong', {
                defaultValue:
                  'This unit is too long. Shorten it to 40 characters or fewer.',
              })}
            </Text>
          )}
          {preview.warning === 'unit_differs' && (
            <Text className="text-xs text-icon-warning">
              {t('labs.import.warning.unit', {
                defaultValue:
                  'Your earlier results use {{earlierUnit}}, but this report uses {{reportUnit}}. Units are not converted.',
                earlierUnit: preview.earlierUnit ?? '',
                reportUnit: preview.unit,
              })}
            </Text>
          )}
        </View>

        <View className="gap-1.5">
          <Text className="text-text-secondary text-sm font-medium">
            {t('labs.rangeOptional', {
              defaultValue: 'Reference range (optional)',
            })}
          </Text>
          <View className="flex-row items-center gap-2">
            <TextInput
              value={shownRange.low}
              onChangeText={(low) =>
                setDraftRange({ ...shownRange, unit: preview.unit, low })
              }
              keyboardType={numberKeyboard}
              placeholder={t('labs.rangeLow', { defaultValue: 'Low' })}
              placeholderTextColor={textMuted}
              className={`${INPUT_CLASS} flex-1`}
              accessibilityLabel={t('labs.rangeLow', { defaultValue: 'Low' })}
            />
            <TextInput
              value={shownRange.high}
              onChangeText={(high) =>
                setDraftRange({ ...shownRange, unit: preview.unit, high })
              }
              keyboardType={numberKeyboard}
              placeholder={t('labs.rangeHigh', { defaultValue: 'High' })}
              placeholderTextColor={textMuted}
              className={`${INPUT_CLASS} flex-1`}
              accessibilityLabel={t('labs.rangeHigh', {
                defaultValue: 'High',
              })}
            />
          </View>
          {next === null ? (
            <Text className="text-xs text-text-danger-subtle">
              {t('labs.rangeInvalid', {
                defaultValue:
                  'Enter numbers, with the low value not above the high value.',
              })}
            </Text>
          ) : (
            <Text className="text-xs text-text-muted">
              {t('labs.rangeFromReport', {
                defaultValue:
                  'Use the range printed on your report. It is saved with this result.',
              })}
            </Text>
          )}
        </View>
      </ScrollView>
      {!usesNativeHeader && (
        <FooterSaveBar
          onPress={apply}
          disabled={!canApply}
          label={t('common.done', { defaultValue: 'Done' })}
        />
      )}
    </View>
  );
};

export default LabImportRowEditScreen;
