import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import Toast from 'react-native-toast-message';
import {
  immunizationImportBody,
  immunizationImportProblem,
  isStillRecorded,
  planImmunizationImport,
  type ImmunizationImportRow,
} from '@workspace/shared';
import FormInput from '../components/FormInput';
import CalendarSheet, {
  type CalendarSheetRef,
} from '../components/CalendarSheet';
import { FooterSaveBar } from '../components/FormScreenChrome';
import Button from '../components/ui/Button';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import { useScreenHeader } from '../hooks/useScreenHeader';
import {
  useImportImmunizations,
  useScanImmunizations,
} from '../hooks/useImmunizations';
// The picker is not specific to lab reports: it reads any PDF or photo.
import {
  pickLabReportFromCamera,
  pickLabReportFromLibrary,
  pickLabReportPdf,
  type PickedLabReport,
} from '../services/labReportPicker';
import { useToday } from '../hooks/useDeviceClock';
import { accountGeneration } from '../offline/accountGeneration';
import { formatCalendarDay } from '../utils/dayLabel';
import type { RootStackScreenProps } from '../types/navigation';

type Props = RootStackScreenProps<'ImmunizationImport'>;

/** Reads a vaccine record with the user's AI and saves the vaccines they keep. */
const ImmunizationImportScreen: React.FC<Props> = ({ navigation }) => {
  const { t } = useTranslation();
  const usesNativeHeader = useNativeIOSHeadersActive();
  const scan = useScanImmunizations();
  const importRecords = useImportImmunizations();

  const today = useToday();
  const dateSheet = useRef<CalendarSheetRef>(null);

  const [rows, setRows] = useState<ImmunizationImportRow[] | null>(null);
  // The row whose date the calendar sets.
  const [datingKey, setDatingKey] = useState<string | null>(null);
  const [pickMessage, setPickMessage] = useState<string | null>(null);
  // The account the records were read under; a save under another is refused.
  const scannedUnder = useRef<number | null>(null);

  const handlePicked = async (picked: PickedLabReport) => {
    switch (picked.status) {
      case 'cancelled':
        return;
      case 'denied':
        setPickMessage(
          t('immunizations.import.cameraDenied', {
            defaultValue: 'Camera access is needed to take a photo.',
          })
        );
        return;
      case 'too_large':
        setPickMessage(
          t('immunizations.import.tooLarge', {
            defaultValue: 'That PDF is too large to read (limit 14 MB).',
          })
        );
        return;
      case 'failed':
        setPickMessage(
          t('immunizations.import.pickFailed', {
            defaultValue: 'Could not open that file.',
          })
        );
        return;
      case 'ok':
        break;
    }
    setPickMessage(null);
    try {
      const startedUnder = accountGeneration();
      const response = await scan.mutateAsync({
        document: picked.document,
        mimeType: picked.mimeType,
      });
      scannedUnder.current = startedUnder;
      setRows(planImmunizationImport(response.records));
    } catch {
      // The error text is shown from scan.error below.
    }
  };

  const chosen = (rows ?? []).filter((row) => row.included);
  // What is being saved is what was sent; a change now would be lost.
  const isSaving = importRecords.isPending;
  const canSave =
    chosen.length > 0 &&
    !chosen.some((row) => immunizationImportProblem(row, today)) &&
    !importRecords.isPending;

  const handleSave = async () => {
    if (!canSave) return;
    if (scannedUnder.current !== accountGeneration()) {
      Toast.show({
        type: 'error',
        text1: t('immunizations.import.accountChanged', {
          defaultValue:
            'The account changed after this record was read. Nothing was saved. Import the record again.',
        }),
      });
      return;
    }
    let created: number;
    try {
      const result = await importRecords.mutateAsync(
        immunizationImportBody(chosen)
      );
      created = result.created;
    } catch {
      Toast.show({
        type: 'error',
        text1: t('immunizations.import.saveFailed', {
          defaultValue:
            'Could not confirm the records were saved. Check your immunizations list before trying again.',
        }),
      });
      return;
    }
    Toast.show({
      type: 'success',
      text1:
        created > 0
          ? t('immunizations.import.saved', {
              defaultValue_one: 'Saved {{count}} immunization',
              defaultValue_other: 'Saved {{count}} immunizations',
              defaultValue: 'Saved {{count}} immunizations',
              count: created,
            })
          : t('immunizations.import.nothingNew', {
              defaultValue:
                'Nothing new was saved. Those immunizations were already recorded.',
            }),
    });
    navigation.goBack();
  };

  const header = useScreenHeader({
    title: t('screens.immunizationImport', {
      defaultValue: 'Import record',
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
        busy: importRecords.isPending,
        disabled: !canSave,
        placement: 'native-only',
        identifier: 'immunization-import-save',
      },
    ],
  });

  const edit = (key: string, change: Partial<ImmunizationImportRow>) =>
    setRows(
      (current) =>
        current?.map((row) =>
          row.key === key ? { ...row, ...change } : row
        ) ?? null
    );

  const problemText = {
    name: t('immunizations.nameRequired', {
      defaultValue: 'Enter the vaccine name.',
    }),
    date: t('immunizations.dateRequired', {
      defaultValue: 'Enter the date it was given.',
    }),
    future: t('immunizations.dateFuture', {
      defaultValue: 'The date given cannot be in the future.',
    }),
  };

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
              {t('immunizations.import.reading', {
                defaultValue: 'Reading your record...',
              })}
            </Text>
          </View>
        ) : rows === null ? (
          <View className="gap-3">
            <Text className="text-text-secondary text-sm">
              {t('immunizations.import.intro', {
                defaultValue:
                  'Choose a vaccine record PDF, or a photo or screenshot of one. Your AI provider reads it and you review the vaccines before anything is saved. The file itself is not stored.',
              })}
            </Text>
            <Button
              variant="primary"
              onPress={async () => handlePicked(await pickLabReportPdf())}
            >
              {t('immunizations.import.choosePdf', {
                defaultValue: 'Choose a PDF',
              })}
            </Button>
            <Button
              variant="secondary"
              onPress={async () =>
                handlePicked(await pickLabReportFromLibrary())
              }
            >
              {t('immunizations.import.choosePhoto', {
                defaultValue: 'Choose a photo or screenshot',
              })}
            </Button>
            <Button
              variant="secondary"
              onPress={async () =>
                handlePicked(await pickLabReportFromCamera())
              }
            >
              {t('immunizations.import.takePhoto', {
                defaultValue: 'Take a photo',
              })}
            </Button>
            {(pickMessage || scan.isError) && (
              <Text className="text-sm text-danger">
                {pickMessage ??
                  scan.error?.message ??
                  t('immunizations.import.scanFailed', {
                    defaultValue: 'Could not read that record.',
                  })}
              </Text>
            )}
          </View>
        ) : (
          <>
            <Text className="text-xs text-text-muted">
              {t('immunizations.import.editHint', {
                defaultValue:
                  'Compare the names and dates with your record and correct them here. Vaccines you already have, and ones marked for a check, start off.',
              })}
            </Text>
            {scan.data?.text_only && (
              <Text className="text-sm text-text-warning">
                {t('immunizations.import.textOnly', {
                  defaultValue:
                    'Only the text of this PDF could be read. Vaccines shown in its images may be missing.',
                })}
              </Text>
            )}
            <View className="bg-surface rounded-xl overflow-hidden">
              {rows.map((row, index) => {
                const { key, record } = row;
                const problem = row.included
                  ? immunizationImportProblem(row, today)
                  : null;
                const details = [
                  record.dose_number &&
                    t('immunizations.doseShort', {
                      defaultValue: 'Dose {{n}}',
                      n: record.dose_number,
                    }),
                  record.administered_by,
                ].filter(Boolean);
                const reasons = [
                  record.administered_on === null &&
                    t('immunizations.import.reason.noDate', {
                      defaultValue: 'No date could be read.',
                    }),
                  record.review_reasons?.includes('hard_to_read') &&
                    t('immunizations.import.reason.hardToRead', {
                      defaultValue: 'Hard to read. Check the name and date.',
                    }),
                  record.review_reasons?.includes('out_of_order') &&
                    t('immunizations.import.reason.outOfOrder', {
                      defaultValue:
                        'This date is out of order with the entries around it.',
                    }),
                ].filter(Boolean);
                return (
                  <View
                    key={key}
                    className={`px-4 py-3 flex-row items-center ${
                      index > 0 ? 'border-t border-border-subtle' : ''
                    }`}
                  >
                    <View className="flex-1 mr-3 gap-1.5">
                      <FormInput
                        value={row.name}
                        onChangeText={(name) => edit(key, { name })}
                        maxLength={200}
                        editable={!isSaving}
                        accessibilityLabel={t('immunizations.import.nameFor', {
                          defaultValue: 'Vaccine name for {{name}}',
                          name: record.vaccine_name,
                        })}
                      />
                      <TouchableOpacity
                        activeOpacity={0.7}
                        disabled={isSaving}
                        onPress={() => {
                          setDatingKey(key);
                          dateSheet.current?.present();
                        }}
                        className="flex-row items-center px-3 py-2.5 rounded-lg border border-border-subtle bg-raised min-h-11"
                        accessibilityRole="button"
                        accessibilityLabel={t('immunizations.import.dateFor', {
                          defaultValue: 'Date given for {{name}}',
                          name: record.vaccine_name,
                        })}
                        accessibilityValue={{ text: row.date }}
                      >
                        <Text className="text-base text-text-primary">
                          {row.date
                            ? formatCalendarDay(row.date)
                            : t('immunizations.notSet', {
                                defaultValue: 'Not set',
                              })}
                        </Text>
                      </TouchableOpacity>
                      {details.length > 0 && (
                        <Text className="text-xs text-text-muted">
                          {details.join(' · ')}
                        </Text>
                      )}
                      {isStillRecorded(row) && (
                        <Text className="text-xs text-text-warning">
                          {t('immunizations.import.alreadyRecorded', {
                            defaultValue: 'Already recorded',
                          })}
                        </Text>
                      )}
                      {reasons.map((reason) => (
                        <Text
                          key={String(reason)}
                          className="text-xs text-text-warning"
                        >
                          {reason}
                        </Text>
                      ))}
                      {problem && (
                        <Text className="text-xs text-text-danger-subtle">
                          {problemText[problem]}
                        </Text>
                      )}
                    </View>
                    <Switch
                      value={row.included}
                      disabled={isSaving}
                      onValueChange={(included) => edit(key, { included })}
                      accessibilityLabel={t('immunizations.import.include', {
                        defaultValue: 'Include {{name}}',
                        name: row.name.trim() || record.vaccine_name,
                      })}
                    />
                  </View>
                );
              })}
            </View>
            <TouchableOpacity
              activeOpacity={0.7}
              disabled={isSaving}
              onPress={() => {
                setRows(null);
                scan.reset();
              }}
              accessibilityRole="button"
            >
              <Text className="text-sm font-semibold text-accent-primary text-center">
                {t('immunizations.import.chooseAnother', {
                  defaultValue: 'Choose a different record',
                })}
              </Text>
            </TouchableOpacity>
          </>
        )}
      </ScrollView>
      <CalendarSheet
        ref={dateSheet}
        selectedDate={rows?.find((row) => row.key === datingKey)?.date || today}
        maxDate={today}
        onSelectDate={(date) => {
          if (datingKey !== null && !isSaving) edit(datingKey, { date });
          dateSheet.current?.dismiss();
        }}
      />
      {rows !== null && !usesNativeHeader && (
        <FooterSaveBar
          onPress={handleSave}
          busy={importRecords.isPending}
          disabled={!canSave}
          label={t('immunizations.import.saveCount', {
            defaultValue_one: 'Save {{count}} immunization',
            defaultValue_other: 'Save {{count}} immunizations',
            defaultValue: 'Save {{count}} immunizations',
            count: chosen.length,
          })}
        />
      )}
    </View>
  );
};

export default ImmunizationImportScreen;
