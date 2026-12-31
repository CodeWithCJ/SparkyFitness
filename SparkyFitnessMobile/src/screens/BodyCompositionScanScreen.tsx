import React, { useEffect, useRef, useState } from 'react';
import { formatCalendarDay } from '../utils/dayLabel';
import {
  ActivityIndicator,
  Image,
  ScrollView,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import Toast from 'react-native-toast-message';
import {
  bodyFatFromMasses,
  bodyScanDayValues,
  bodyScanImportBody,
  isBodyScanMass,
  normalizeEnergyUnit,
  planBodyScanImport,
  type BodyCompositionScan,
  type BodyScanDestination,
  type BodyScanField,
  type BodyScanMassUnit,
  type BodyScanRow,
  type EnergyUnit,
} from '@workspace/shared';
import CalendarSheet, {
  type CalendarSheetRef,
} from '../components/CalendarSheet';
import { FooterSaveBar } from '../components/FormScreenChrome';
import Button from '../components/ui/Button';
import Icon, { type IconName } from '../components/Icon';
import { useCSSVariable } from 'uniwind';
import BodyScanDestinationPicker from '../components/BodyScanDestinationPicker';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import { useScreenHeader } from '../hooks/useScreenHeader';
import {
  useImportBodyComposition,
  useScanBodyComposition,
} from '../hooks/useBodyCompositionScan';
import {
  useCustomCategories,
  useCustomMeasurementsByDate,
} from '../hooks/useCustomMeasurements';
import { useMeasurements } from '../hooks/useMeasurements';
import { usePreferences } from '../hooks/usePreferences';
import {
  pickLabReportFromCamera,
  pickLabReportFromLibrary,
  pickLabReportPdf,
  type PickedLabReport,
} from '../services/labReportPicker';
import { serverOnScreen } from '../hooks/serverOnScreen';
import { subscribeAccountChanged } from '../offline/events';
import { drainOutbox } from '../offline/syncEngine';
import { accountGeneration } from '../offline/accountGeneration';
import { getActiveServerConfigId } from '../services/storage';
import {
  CHECK_IN_UPSERT,
  CUSTOM_MEASUREMENT_SET,
  waitingRows,
} from '../offline/wellnessQueue';
import { formatLocalizedNumber } from '../localization';
import { energyUnitLabel } from '../utils/energyUnit';
import { ApiError, getApiErrorMessage } from '../services/api/errors';
import { getDateRelationToToday, getTodayDate } from '../utils/dateUtils';
import type { RootStackScreenProps } from '../types/navigation';

type Props = RootStackScreenProps<'BodyCompositionScan'>;

interface Review {
  scan: BodyCompositionScan;
  /** The photo, or a scanned PDF's first page, to compare with. */
  preview: string | null;
  date: string;
  /** False until the person picks a reading of an ambiguous date. */
  dateConfirmed: boolean;
  massUnit: BodyScanMassUnit;
  /** What BMR was typed in, so a preference change cannot reread the number. */
  energyUnit: EnergyUnit;
}

const ButtonLabel: React.FC<{
  icon: IconName;
  color: string;
  className: string;
  children: React.ReactNode;
}> = ({ icon, color, className, children }) => (
  <View className="flex-row items-center gap-2">
    <Icon name={icon} size={20} color={color} />
    <Text className={`text-base font-semibold ${className}`}>{children}</Text>
  </View>
);

const BodyCompositionScanScreen: React.FC<Props> = ({ navigation, route }) => {
  const { t } = useTranslation();
  const usesNativeHeader = useNativeIOSHeadersActive();
  const calendarRef = useRef<CalendarSheetRef>(null);
  const accentPrimary = useCSSVariable('--color-accent-primary') as string;
  const { preferences } = usePreferences();
  const scan = useScanBodyComposition();
  const save = useImportBodyComposition();
  const queryClient = useQueryClient();
  // Set while a save runs, and cleared screens must not be popped twice.
  const saving = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // A sheet read for one account is never saved into another.
  useEffect(
    () => subscribeAccountChanged(() => navigation.goBack()),
    [navigation]
  );

  const [review, setReview] = useState<Review | null>(null);
  const [edits, setEdits] = useState<Partial<Record<BodyScanField, string>>>(
    {}
  );
  const [choices, setChoices] = useState<
    Partial<Record<BodyScanField, boolean>>
  >({});
  const [destinations, setDestinations] = useState<
    Partial<Record<BodyScanField, BodyScanDestination>>
  >({});
  const [pickMessage, setPickMessage] = useState<string | null>(null);
  const [replaceChoices, setReplaceChoices] = useState<
    Partial<Record<BodyScanField, boolean>>
  >({});
  const [zoomed, setZoomed] = useState(false);

  const energyUnit =
    review?.energyUnit ?? normalizeEnergyUnit(preferences?.energy_unit);
  const date = review?.date ?? route.params.date;
  const day = useMeasurements({ date });
  const custom = useCustomMeasurementsByDate(date);
  const categories = useCustomCategories();
  // Without the day's values a saved one could not be shown before replacing it.
  const dayLoading = day.isLoading || custom.isLoading || categories.isLoading;
  const dayFailed = day.isError || custom.isError || categories.isError;

  const activeCategories = (categories.data ?? []).filter(
    (c) => !c.is_archived
  );
  const rows: BodyScanRow[] = review
    ? planBodyScanImport({
        values: review.scan.values,
        massUnit: review.massUnit,
        edits,
        choices,
        replaceChoices,
        categories: activeCategories,
        destinations,
        energyUnit,
        dayValues: bodyScanDayValues(
          day.measurements ?? null,
          custom.data ?? [],
          activeCategories,
          destinations
        ),
      })
    : [];
  const chosen = rows.filter((row) => row.included);
  const toggle = (row: BodyScanRow, on: boolean) => {
    const set = row.existing === null ? setChoices : setReplaceChoices;
    set((prev) => ({ ...prev, [row.field]: on }));
  };
  // Never ticks a replacement: that stays a choice made on its own row.
  const selectAll = (on: boolean) => {
    setChoices(Object.fromEntries(rows.map((row) => [row.field, on])));
    if (!on) setReplaceChoices({});
  };
  const resetSelection = () => {
    setChoices({});
    setReplaceChoices({});
  };
  const canSave =
    chosen.length > 0 &&
    !dayLoading &&
    !dayFailed &&
    !!review?.dateConfirmed &&
    !save.isPending;

  const names: Record<BodyScanField, string> = {
    weight: t('measurements.fields.weight', { defaultValue: 'Weight' }),
    body_fat_percentage: t('measurements.bodyScan.bodyFat', {
      defaultValue: 'Body fat',
    }),
    body_fat_mass: t('measurements.bodyScan.bodyFatMass', {
      defaultValue: 'Body fat mass',
    }),
    skeletal_muscle_mass: t('measurements.bodyScan.skeletalMuscleMass', {
      defaultValue: 'Skeletal muscle mass',
    }),
    total_body_water: t('measurements.bodyScan.totalBodyWater', {
      defaultValue: 'Total body water',
    }),
    visceral_fat_level: t('measurements.bodyScan.visceralFatLevel', {
      defaultValue: 'Visceral fat level',
    }),
    visceral_fat_area: t('measurements.bodyScan.visceralFatArea', {
      defaultValue: 'Visceral fat area',
    }),
    bmr: t('measurements.fields.bmr', { defaultValue: 'BMR' }),
    lean_body_mass: t('measurements.bodyScan.leanBodyMass', {
      defaultValue: 'Lean body mass',
    }),
    dry_lean_mass: t('measurements.bodyScan.dryLeanMass', {
      defaultValue: 'Dry lean mass',
    }),
    intracellular_water: t('measurements.bodyScan.intracellularWater', {
      defaultValue: 'Intracellular water',
    }),
    extracellular_water: t('measurements.bodyScan.extracellularWater', {
      defaultValue: 'Extracellular water',
    }),
    ecw_tbw_ratio: t('measurements.bodyScan.ecwTbwRatio', {
      defaultValue: 'ECW/TBW ratio',
    }),
    smi: t('measurements.bodyScan.smi', {
      defaultValue: 'Skeletal muscle index (SMI)',
    }),
  };

  const unitOf = (field: BodyScanField) => {
    if (isBodyScanMass(field)) return review?.massUnit ?? 'kg';
    if (field === 'body_fat_percentage') return '%';
    if (field === 'bmr') return energyUnitLabel(energyUnit, t);
    if (field === 'smi') return 'kg/m²';
    return field === 'visceral_fat_area' ? 'cm²' : '';
  };

  // Beside any other note: a replacement is never offered without it.
  const existingNote = (row: BodyScanRow): string | null =>
    row.existing === null || row.blocked
      ? null
      : t('measurements.bodyScan.existing', {
          defaultValue:
            'You already logged {{value}} {{unit}} this day. Turn on to replace it.',
          value: formatLocalizedNumber(row.existing, {
            maximumFractionDigits: 3,
          }),
          unit: unitOf(row.field),
        });

  const note = (row: BodyScanRow): string | null => {
    if (row.blocked === 'same_destination') {
      return t('measurements.bodyScan.sameDestination', {
        defaultValue:
          'Another value already goes to "{{name}}". Choose a different one.',
        name: row.destination?.name ?? '',
      });
    }
    if (row.blocked === 'category_unit') {
      return t('measurements.bodyScan.categoryUnit', {
        defaultValue:
          'Your "{{name}}" measurement cannot take this value. Choose a different one.',
        name: row.destination?.name ?? '',
      });
    }
    if (row.blocked === 'out_of_range') {
      return t('measurements.bodyScan.outOfRange', {
        defaultValue:
          'This number is outside the possible range. Check it and the unit.',
      });
    }
    if (row.blocked === 'not_a_number') {
      return t('measurements.bodyScan.notANumber', {
        defaultValue: 'Enter a number to save this.',
      });
    }
    if (row.alreadySaved) {
      return t('measurements.bodyScan.alreadySaved', {
        defaultValue: 'Already logged this day.',
      });
    }
    if (row.warning === 'above_weight') {
      return t('measurements.bodyScan.aboveWeight', {
        defaultValue: 'This is not less than the weight. Check this number.',
      });
    }
    if (row.warning === 'fat_mismatch') {
      const weight = rows.find((r) => r.field === 'weight')?.stored ?? null;
      return t('measurements.bodyScan.fatMismatch', {
        defaultValue:
          '{{value}} {{unit}} is {{percent}}% of your weight, but the sheet says {{printed}}%. Check this number.',
        value: row.text,
        unit: review?.massUnit,
        percent: formatLocalizedNumber(
          bodyFatFromMasses(row.stored, weight) ?? 0,
          { maximumFractionDigits: 1 }
        ),
        printed: rows.find((r) => r.field === 'body_fat_percentage')?.text,
      });
    }
    return null;
  };

  const startOver = () => {
    setReview(null);
    setEdits({});
    setChoices({});
    setReplaceChoices({});
    setDestinations({});
    setZoomed(false);
    scan.reset();
  };

  const handlePicked = async (picked: PickedLabReport) => {
    switch (picked.status) {
      case 'cancelled':
        return;
      case 'denied':
        setPickMessage(
          t('measurements.bodyScan.cameraDenied', {
            defaultValue: 'Camera access is needed to take a photo.',
          })
        );
        return;
      case 'too_large':
        setPickMessage(
          t('measurements.bodyScan.tooLarge', {
            defaultValue: 'That PDF is too large to read (limit 14 MB).',
          })
        );
        return;
      case 'failed':
        setPickMessage(
          t('measurements.bodyScan.pickFailed', {
            defaultValue: 'Could not open that file.',
          })
        );
        return;
      case 'ok':
        break;
    }
    // The screen may have closed while the picker was open.
    if (!mounted.current) return;
    setPickMessage(null);
    try {
      const response = await scan.mutateAsync({
        document: picked.document,
        mimeType: picked.mimeType,
      });
      const page = response.page_image;
      const found = response.scan.test_date;
      setReview({
        scan: response.scan,
        preview: picked.mimeType.startsWith('image/')
          ? `data:${picked.mimeType};base64,${picked.document}`
          : page
            ? `data:${page.mime_type};base64,${page.data}`
            : null,
        date: found ?? route.params.date,
        dateConfirmed: response.scan.alternative_date === null,
        energyUnit: normalizeEnergyUnit(preferences?.energy_unit),
        massUnit:
          response.scan.mass_unit ??
          ((preferences?.default_weight_unit ?? 'kg') === 'kg' ? 'kg' : 'lb'),
      });
    } catch {
      // The error text is shown from scan.error below.
    }
  };

  // A replace chosen for one day is not one for another.
  const chooseDate = (next: string) => {
    setReview((prev) =>
      prev ? { ...prev, date: next, dateConfirmed: true } : prev
    );
    setReplaceChoices({});
  };

  const handleSave = async () => {
    if (!review || !canSave || saving.current) return;
    saving.current = true;
    try {
      await saveReview(review);
    } finally {
      saving.current = false;
    }
  };

  // A check-in still waiting to upload would overwrite what is imported now.
  const hasWaitingUpload = async (entryDate: string) =>
    (await waitingRows(CHECK_IN_UPSERT, CUSTOM_MEASUREMENT_SET)).some(
      (row) => (row.payload as { entryDate?: string }).entryDate === entryDate
    );

  const saveReview = async (current: Review) => {
    // Taken before any wait, so an account switch cannot redirect the save.
    const serverConfig = serverOnScreen(queryClient);
    if (!serverConfig) {
      Toast.show({
        type: 'error',
        text1: t('measurements.bodyScan.saveFailed', {
          defaultValue: 'Could not save these measurements.',
        }),
      });
      return;
    }
    const account = accountGeneration();
    // The queue reads follow the active server, so a switch ends the save.
    const switched = async () =>
      account !== accountGeneration() ||
      (await getActiveServerConfigId()) !== serverConfig.id;
    if (await hasWaitingUpload(current.date)) {
      await drainOutbox('manual');
      if (await hasWaitingUpload(current.date)) {
        Toast.show({
          type: 'error',
          text1: t('measurements.bodyScan.waitingUpload', {
            defaultValue:
              'Changes for this day are still waiting to upload. Save again once they have.',
          }),
        });
        return;
      }
    }
    try {
      if (await switched()) return;
    } catch (error) {
      Toast.show({
        type: 'error',
        text1: t('measurements.bodyScan.saveFailed', {
          defaultValue: 'Could not save these measurements.',
        }),
        text2: getApiErrorMessage(error) ?? undefined,
      });
      return;
    }
    let kept = 0;
    try {
      const result = await save.mutateAsync({
        body: bodyScanImportBody(chosen, current.date),
        serverConfig,
      });
      kept = result.kept.length;
    } catch (error) {
      Toast.show({
        type: 'error',
        text1: t('measurements.bodyScan.saveFailed', {
          defaultValue: 'Could not save these measurements.',
        }),
        text2: getApiErrorMessage(error) ?? undefined,
      });
      return;
    }
    Toast.show({
      type: 'success',
      text1: t('measurements.bodyScan.saved', {
        defaultValue: 'Added to {{date}}',
        date: formatCalendarDay(current.date),
      }),
      text2:
        kept > 0
          ? t('measurements.bodyScan.keptNote', {
              defaultValue:
                '{{count}} values already logged that day were kept.',
              defaultValue_one:
                '{{count}} value already logged that day was kept.',
              defaultValue_other:
                '{{count}} values already logged that day were kept.',
              count: kept,
            })
          : undefined,
    });
    if (mounted.current) navigation.goBack();
  };

  const header = useScreenHeader({
    title: t('screens.bodyCompositionScan', {
      defaultValue: 'Scan result sheet',
    }),
    left: {
      kind: 'dismiss',
      onPress: () => navigation.goBack(),
      accessibilityLabel: t('common.cancel', { defaultValue: 'Cancel' }),
    },
    right: [
      {
        kind: 'primary',
        label: t('common.save', { defaultValue: 'Save' }),
        onPress: handleSave,
        busy: save.isPending,
        disabled: !canSave,
        placement: 'native-only',
        identifier: 'body-scan-save',
      },
    ],
  });

  const errorStatus =
    scan.error instanceof ApiError ? scan.error.statusCode : null;
  const scanError = !scan.isError
    ? null
    : errorStatus === 404
      ? t('measurements.bodyScan.serverTooOld', {
          defaultValue: 'Update your server to scan result sheets.',
        })
      : (getApiErrorMessage(scan.error) ??
        t('measurements.bodyScan.scanFailed', {
          defaultValue: 'Could not read that sheet.',
        }));
  // The server's wording for a missing or unfinished AI setup.
  const needsAiSetup =
    errorStatus === 422 &&
    /No AI service|API key|custom URL/i.test(scanError ?? '');

  const otherDate = review?.scan.alternative_date ?? null;

  return (
    <View className="flex-1 bg-background">
      {header}
      <ScrollView
        className="flex-1 px-4 py-3"
        contentContainerClassName="gap-4 pb-6"
        keyboardShouldPersistTaps="handled"
      >
        {scan.isPending ? (
          <View className="items-center py-12 gap-3">
            <ActivityIndicator />
            <Text className="text-text-secondary text-sm text-center">
              {t('measurements.bodyScan.reading', {
                defaultValue: 'Reading your result sheet...',
              })}
            </Text>
          </View>
        ) : review === null ? (
          <View className="gap-3">
            <Text className="text-text-secondary text-sm">
              {t('measurements.bodyScan.intro', {
                defaultValue:
                  'Choose an InBody, Tanita or similar result sheet. You check the values before anything is saved.',
              })}
            </Text>
            <Button
              variant="primary"
              onPress={async () =>
                handlePicked(await pickLabReportFromCamera())
              }
            >
              <ButtonLabel icon="camera" color="#fff" className="text-white">
                {t('measurements.bodyScan.takePhoto', {
                  defaultValue: 'Take a photo',
                })}
              </ButtonLabel>
            </Button>
            <Button
              variant="secondary"
              onPress={async () =>
                handlePicked(await pickLabReportFromLibrary())
              }
            >
              <ButtonLabel
                icon="photo-library"
                color={accentPrimary}
                className="text-accent-primary"
              >
                {t('measurements.bodyScan.choosePhoto', {
                  defaultValue: 'Choose a photo or screenshot',
                })}
              </ButtonLabel>
            </Button>
            <Button
              variant="secondary"
              onPress={async () => handlePicked(await pickLabReportPdf())}
            >
              <ButtonLabel
                icon="document-text"
                color={accentPrimary}
                className="text-accent-primary"
              >
                {t('measurements.bodyScan.choosePdf', {
                  defaultValue: 'Choose a PDF',
                })}
              </ButtonLabel>
            </Button>
            <Text className="text-xs text-text-muted">
              {t('measurements.bodyScan.privacy', {
                defaultValue:
                  'The sheet is sent to your AI provider, including any name, age or ID printed on it. Sparky does not keep the file.',
              })}
            </Text>
            {(pickMessage || scanError) && (
              <Text className="text-sm text-danger">
                {pickMessage ?? scanError}
              </Text>
            )}
            {needsAiSetup && (
              <Button
                variant="secondary"
                onPress={() => navigation.navigate('AiSettings', {})}
              >
                {t('measurements.bodyScan.aiSettings', {
                  defaultValue: 'Open AI settings',
                })}
              </Button>
            )}
          </View>
        ) : (
          <>
            {review.preview && (
              <TouchableOpacity
                activeOpacity={0.7}
                onPress={() => setZoomed((value) => !value)}
                accessibilityRole="imagebutton"
                accessibilityLabel={t('measurements.bodyScan.zoom', {
                  defaultValue: 'Zoom the sheet',
                })}
              >
                <Image
                  source={{ uri: review.preview }}
                  resizeMode="contain"
                  style={{ width: '100%', height: zoomed ? 620 : 240 }}
                />
              </TouchableOpacity>
            )}

            <View className="gap-1.5">
              <Text className="text-text-secondary text-sm font-medium">
                {t('measurements.bodyScan.date', {
                  defaultValue: 'Date of test',
                })}
              </Text>
              <TouchableOpacity
                activeOpacity={0.7}
                onPress={() => calendarRef.current?.present()}
                className="flex-row items-center px-3 py-2.5 rounded-lg border border-border-subtle bg-raised min-h-11"
                accessibilityRole="button"
              >
                <Text className="text-base text-text-primary">
                  {formatCalendarDay(review.date)}
                </Text>
              </TouchableOpacity>
              {review.scan.test_date === null && (
                <Text className="text-xs text-text-muted">
                  {t('measurements.bodyScan.noDate', {
                    defaultValue:
                      'No date was found on the sheet. Check the date above.',
                  })}
                </Text>
              )}
              {review.scan.test_date !== null &&
                otherDate !== null &&
                !review.dateConfirmed && (
                  <View className="gap-2">
                    <Text className="text-sm text-warning">
                      {t('measurements.bodyScan.ambiguousDate', {
                        defaultValue:
                          'The date on the sheet can be read two ways. Which one is it?',
                      })}
                    </Text>
                    {[review.scan.test_date, otherDate].map((option) => (
                      <Button
                        key={option}
                        variant="secondary"
                        onPress={() => chooseDate(option)}
                      >
                        {formatCalendarDay(option)}
                      </Button>
                    ))}
                  </View>
                )}
            </View>

            <View className="flex-row items-center gap-2">
              <Text className="text-text-secondary text-sm mr-1">
                {t('measurements.bodyScan.sheetUnit', {
                  defaultValue: 'Sheet unit',
                })}
              </Text>
              {(['kg', 'lb'] as const).map((unit) => (
                <Button
                  key={unit}
                  variant={review.massUnit === unit ? 'primary' : 'secondary'}
                  onPress={() =>
                    setReview((prev) =>
                      prev ? { ...prev, massUnit: unit } : prev
                    )
                  }
                >
                  {unit}
                </Button>
              ))}
            </View>

            <View className="flex-row justify-end gap-4">
              <TouchableOpacity
                activeOpacity={0.7}
                onPress={() => selectAll(true)}
                accessibilityRole="button"
              >
                <Text className="text-sm font-semibold text-accent-primary">
                  {t('measurements.bodyScan.selectAll', {
                    defaultValue: 'Select all',
                  })}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                activeOpacity={0.7}
                onPress={() => selectAll(false)}
                accessibilityRole="button"
              >
                <Text className="text-sm font-semibold text-accent-primary">
                  {t('measurements.bodyScan.selectNone', {
                    defaultValue: 'Select none',
                  })}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                activeOpacity={0.7}
                onPress={() => resetSelection()}
                accessibilityRole="button"
              >
                <Text className="text-sm font-semibold text-accent-primary">
                  {t('measurements.bodyScan.resetSelection', {
                    defaultValue: 'Reset',
                  })}
                </Text>
              </TouchableOpacity>
            </View>

            {dayFailed && (
              <View className="gap-2">
                <Text className="text-sm text-danger">
                  {t('measurements.bodyScan.dayFailed', {
                    defaultValue: 'Could not check what that day already has.',
                  })}
                </Text>
                <Button
                  variant="secondary"
                  onPress={() => {
                    void day.refetch();
                    void custom.refetch();
                    void categories.refetch();
                  }}
                >
                  {t('common.retry', { defaultValue: 'Retry' })}
                </Button>
              </View>
            )}

            <View className="bg-surface rounded-xl overflow-hidden">
              {rows.map((row, index) => {
                const message = note(row);
                const existing = existingNote(row);
                return (
                  <View
                    key={row.field}
                    className={`px-4 py-3 ${
                      index > 0 ? 'border-t border-border-subtle' : ''
                    }`}
                  >
                    <View className="flex-row items-center">
                      <View className="flex-1 mr-3">
                        <Text className="text-base font-semibold text-text-primary">
                          {names[row.field]}
                        </Text>
                        {row.target.kind === 'check_in' && (
                          <Text className="text-xs text-text-muted mt-0.5">
                            {t('measurements.bodyScan.fills', {
                              defaultValue: 'Fills {{name}}',
                              name: names[row.field],
                            })}
                          </Text>
                        )}
                      </View>
                      <TextInput
                        value={row.text}
                        onChangeText={(text) =>
                          setEdits((prev) => ({ ...prev, [row.field]: text }))
                        }
                        keyboardType="decimal-pad"
                        selectTextOnFocus
                        className={`min-w-14 text-right text-base font-bold border-b px-1 py-0.5 ${
                          row.blocked
                            ? 'text-text-danger-subtle border-text-danger-subtle'
                            : 'text-text-primary border-border-subtle'
                        }`}
                        accessibilityLabel={t(
                          'measurements.bodyScan.valueFor',
                          {
                            defaultValue: 'Value for {{name}}',
                            name: names[row.field],
                          }
                        )}
                      />
                      <Text className="text-sm text-text-secondary w-9 ml-1">
                        {unitOf(row.field)}
                      </Text>
                      <Switch
                        value={row.included}
                        disabled={row.blocked !== null || row.alreadySaved}
                        onValueChange={(on) => toggle(row, on)}
                        accessibilityLabel={t('measurements.bodyScan.include', {
                          defaultValue: 'Include {{name}}',
                          name: names[row.field],
                        })}
                      />
                    </View>
                    <BodyScanDestinationPicker
                      row={row}
                      fieldName={names[row.field]}
                      categories={activeCategories}
                      onPick={(next) => {
                        setDestinations((prev) => ({
                          ...prev,
                          [row.field]: next,
                        }));
                        // A replace chosen for one measurement is not one for
                        // another.
                        setReplaceChoices((prev) => {
                          const rest = { ...prev };
                          delete rest[row.field];
                          return rest;
                        });
                      }}
                    />
                    {message && (
                      <Text className="text-xs text-warning mt-1">
                        {message}
                      </Text>
                    )}
                    {existing && (
                      <Text className="text-xs text-warning mt-1">
                        {existing}
                      </Text>
                    )}
                  </View>
                );
              })}
            </View>

            <Text className="text-xs text-text-muted">
              {t('measurements.bodyScan.segmental', {
                defaultValue: 'Segmental results are not imported.',
              })}
            </Text>
            <TouchableOpacity
              onPress={startOver}
              disabled={save.isPending}
              accessibilityRole="button"
              activeOpacity={0.7}
            >
              <Text className="text-sm font-semibold text-accent-primary text-center">
                {t('measurements.bodyScan.chooseAnother', {
                  defaultValue: 'Choose a different sheet',
                })}
              </Text>
            </TouchableOpacity>
          </>
        )}
      </ScrollView>
      {review !== null && !usesNativeHeader && (
        <FooterSaveBar
          onPress={handleSave}
          busy={save.isPending}
          disabled={!canSave}
          label={t('measurements.bodyScan.saveCount', {
            defaultValue: 'Save {{count}} measurements',
            defaultValue_one: 'Save {{count}} measurement',
            defaultValue_other: 'Save {{count}} measurements',
            count: chosen.length,
          })}
        />
      )}
      <CalendarSheet
        ref={calendarRef}
        selectedDate={review?.date ?? getTodayDate()}
        onSelectDate={(next) => {
          if (getDateRelationToToday(next) === 'future') return;
          chooseDate(next);
          calendarRef.current?.dismiss();
        }}
      />
    </View>
  );
};

export default BodyCompositionScanScreen;
