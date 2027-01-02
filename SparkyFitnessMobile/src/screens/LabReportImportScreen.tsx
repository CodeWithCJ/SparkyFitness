import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  ScrollView,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useFocusEffect } from '@react-navigation/native';
import { useCSSVariable } from 'uniwind';
import Toast from 'react-native-toast-message';
import {
  labRangeStatus,
  type ImportLabReportBody,
  type LabReportScanResult,
} from '@workspace/shared';
import CalendarSheet, {
  type CalendarSheetRef,
} from '../components/CalendarSheet';
import { FooterSaveBar } from '../components/FormScreenChrome';
import Button from '../components/ui/Button';
import Icon from '../components/Icon';
import LabMarkerSourceTag from '../components/labs/LabMarkerSourceTag';
import LabStatusBadge from '../components/labs/LabStatusBadge';
import LabFastingPicker from '../components/labs/LabFastingPicker';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { useMobileFeatures } from '../hooks/useMobileFeatures';
import {
  useLabMarkerAliases,
  useLabMarkerNames,
  useLabMarkers,
} from '../hooks/useLabResults';
import { useProfile } from '../hooks/useProfile';
import {
  useImportLabReport,
  useScanLabReport,
} from '../hooks/useLabReportImport';
import {
  pickLabReportFromCamera,
  pickLabReportFromLibrary,
  pickLabReportPdf,
  type PickedLabReport,
} from '../services/labReportPicker';
import {
  formatDateLabel,
  getDateRelationToToday,
  getTodayDate,
} from '../utils/dateUtils';
import { useLabMarkerLabels } from '../utils/labMarkerLabels';
import {
  labImportBody,
  labImportAliases,
  planLabImport,
  rememberLabImportUnits,
  type LabImportBlock,
  type LabImportEdit,
  type LabImportRow,
  type LabImportWarning,
} from '../utils/labReportImport';
import {
  formatLabRange,
  labSexFromGender,
  parseLabValue,
} from '../utils/labResults';
import type { RootStackScreenProps } from '../types/navigation';
import { newUuid } from '../utils/ids';
import { ApiError } from '../services/api/errors';

type Props = RootStackScreenProps<'LabReportImport'>;

interface ScannedReport {
  labName: string | null;
  results: LabReportScanResult[];
  date: string;
  /** The report's date was not read (or is in the future), so `date` is today. */
  dateNotRead: boolean;
  /**
   * Made once per scanned report and sent with every try to save it, so a
   * retry after a lost answer gets the saved report back, not a second copy.
   */
  requestId: string;
  /** Whether the report's samples were taken fasting; null when not recorded. */
  fasting: boolean | null;
  /**
   * Set after a save that may have been stored (no answer, or a server
   * error): the review is locked so a retry sends exactly the same report
   * under the same key. Choosing the report again starts a new review.
   */
  locked: boolean;
  /**
   * What that save sent. A retry sends it again as it was, even if the
   * markers or the profile have changed what the rows would plan to.
   */
  sentBody?: ImportLabReportBody;
  /**
   * The rows that body was made from. A locked review shows them, so a
   * marker refetched in the meantime does not show a range the retry does
   * not send.
   */
  sentRows?: LabImportRow[];
}

const todayOrEarlier = (date: string | null): string =>
  date && getDateRelationToToday(date) !== 'future' ? date : getTodayDate();

const LabReportImportScreen: React.FC<Props> = ({ navigation, route }) => {
  const { t, i18n } = useTranslation();
  const usesNativeHeader = useNativeIOSHeadersActive();
  const dateLocale = i18n.language.startsWith('pl') ? 'pl-PL' : 'en-US';
  const calendarRef = useRef<CalendarSheetRef>(null);
  const [textSecondary] = useCSSVariable(['--color-text-secondary']) as [
    string,
  ];
  const { isEnabled } = useMobileFeatures();
  const featureOn = isEnabled('labResults');

  const { markers, labels: namedLabels } = useLabMarkers();
  const aliases = useLabMarkerAliases();
  const names = useLabMarkerNames();
  const catalogLabels = useLabMarkerLabels();
  const labels = namedLabels ?? catalogLabels;
  const { profile } = useProfile();
  const sex = labSexFromGender(profile?.gender);
  const scan = useScanLabReport();
  const importReport = useImportLabReport();

  const [report, setReport] = useState<ScannedReport | null>(null);
  // Rows the person unticked. A blocked row is left out until a correction
  // unblocks it, its own or another row's, and then counts again.
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const [pickMessage, setPickMessage] = useState<string | null>(null);
  // Typed corrections to a scanned value, by row key.
  const [valueEdits, setValueEdits] = useState<Record<string, string>>({});
  // Marker, unit and range corrections from the row form, by row key.
  const [edits, setEdits] = useState<Record<string, LabImportEdit>>({});

  // A screen reached after the feature was turned off (an old navigation
  // state or link) closes instead of letting a report be imported, unless a
  // save is in flight or already locked in, which it is left to finish.
  const closeIfFeatureOff = useCallback(() => {
    if (!featureOn && !importReport.isPending && !report?.locked) {
      navigation.goBack();
    }
  }, [featureOn, importReport.isPending, report?.locked, navigation]);
  useEffect(() => {
    closeIfFeatureOff();
  }, [closeIfFeatureOff]);
  useFocusEffect(closeIfFeatureOff);

  const aliasLookups = useMemo(
    () => labImportAliases(aliases.data, names.data, aliases.isSuccess),
    [aliases.isSuccess, aliases.data, names.data]
  );
  const plannedRows = useMemo(
    () =>
      report
        ? planLabImport(
            report.results,
            markers,
            labels,
            sex,
            edits,
            aliasLookups
          )
        : [],
    [report, markers, labels, sex, edits, aliasLookups]
  );
  if (report && !report.locked) {
    const remembered = rememberLabImportUnits(plannedRows, edits);
    if (remembered !== edits) setEdits(remembered);
  }
  const rows = (report?.locked && report.sentRows) || plannedRows;

  // The report on screen, for a save that finishes after another was chosen.
  const shownRequestId = useRef<string | null>(null);
  useEffect(() => {
    shownRequestId.current = report?.requestId ?? null;
  }, [report?.requestId]);

  // A row form hands its corrections back through the route. Each one
  // arrives as a new params object and is applied once.
  const rowEdit = route.params?.rowEdit;
  const [appliedRowEdit, setAppliedRowEdit] = useState(rowEdit);
  if (rowEdit !== appliedRowEdit) {
    setAppliedRowEdit(rowEdit);
    // A form still open when the review was locked brings nothing back.
    if (rowEdit && !report?.locked && !importReport.isPending) {
      // A lookup can succeed in the review while the row screen is open.
      setEdits((prev) => {
        const firstUnit = prev[rowEdit.key]?.firstUnit;
        return {
          ...prev,
          [rowEdit.key]: firstUnit
            ? { ...rowEdit.edit, firstUnit }
            : rowEdit.edit,
        };
      });
      setValueEdits((prev) => ({ ...prev, [rowEdit.key]: rowEdit.value }));
    }
  }

  const blockedText = (reason: LabImportBlock): string => {
    switch (reason) {
      case 'duplicate':
        return t('labs.import.blocked.duplicate', {
          defaultValue: 'Already included from this report.',
        });
      case 'name_too_long':
        return t('labs.import.blocked.nameTooLong', {
          defaultValue:
            'This name is too long for a marker. Pick a marker, or search for a shorter name and add it.',
        });
      case 'unit_too_long':
        return t('labs.import.blocked.unitTooLong', {
          defaultValue:
            'This unit is too long. Shorten it to 40 characters or fewer.',
        });
    }
  };

  const warningText = (
    row: LabImportRow,
    warning: LabImportWarning
  ): string => {
    switch (warning) {
      case 'unit_differs':
        return t('labs.import.warning.unit', {
          defaultValue:
            'Your earlier results use {{earlierUnit}}, but this report uses {{reportUnit}}. Units are not converted.',
          earlierUnit: row.earlierUnit ?? '',
          reportUnit: row.unit,
        });
    }
  };

  const handlePicked = async (picked: PickedLabReport) => {
    switch (picked.status) {
      case 'cancelled':
        return;
      case 'denied':
        setPickMessage(
          t('labs.import.cameraDenied', {
            defaultValue: 'Camera access is needed to take a photo.',
          })
        );
        return;
      case 'too_large':
        setPickMessage(
          t('labs.import.tooLarge', {
            defaultValue: 'That PDF is too large to read (limit 14 MB).',
          })
        );
        return;
      case 'failed':
        setPickMessage(
          t('labs.import.pickFailed', {
            defaultValue: 'Could not open that file.',
          })
        );
        return;
      case 'ok':
        break;
    }
    setPickMessage(null);
    try {
      const response = await scan.mutateAsync({
        document: picked.document,
        mimeType: picked.mimeType,
      });
      setExcluded(new Set());
      const date = todayOrEarlier(response.report.collected_on);
      setValueEdits({});
      setEdits({});
      setReport({
        labName: response.report.lab_name,
        results: response.report.results,
        date,
        dateNotRead: date !== response.report.collected_on,
        requestId: newUuid(),
        fasting: response.report.fasting ?? null,
        locked: false,
      });
    } catch {
      // The error text is shown from scan.error below.
    }
  };

  const rowValue = (row: LabImportRow): number | null =>
    row.key in valueEdits
      ? parseLabValue(valueEdits[row.key])
      : row.result.value;

  const valueText = (row: LabImportRow): string =>
    row.key in valueEdits ? valueEdits[row.key] : String(row.result.value);

  const included = useMemo(
    () =>
      rows.filter(
        (r) =>
          !excluded.has(r.key) &&
          !r.blocked &&
          (r.key in valueEdits
            ? parseLabValue(valueEdits[r.key]) !== null
            : true)
      ),
    [rows, excluded, valueEdits]
  );

  const handleSave = async () => {
    if (!report || included.length === 0 || importReport.isPending) return;
    const values: Record<string, number> = {};
    for (const row of included) {
      values[row.key] = rowValue(row) ?? row.result.value;
    }
    const body =
      (report.locked && report.sentBody) ||
      labImportBody(included, {
        labName: report.labName,
        date: report.date,
        values,
        // Left out when not recorded, so an older server sees the same body.
        ...(report.fasting !== null ? { fasting: report.fasting } : {}),
        clientRequestId: report.requestId,
      });
    try {
      await importReport.mutateAsync(body);
    } catch (error) {
      // A 4xx answer means the server refused it and nothing was saved; any
      // other failure may have been stored, so the review is locked.
      const refused =
        error instanceof ApiError &&
        error.statusCode >= 400 &&
        error.statusCode < 500;
      if (!refused) {
        // A different report chosen while this one was saving is not locked.
        setReport((prev) =>
          prev && prev.requestId === report.requestId
            ? { ...prev, locked: true, sentBody: body, sentRows: rows }
            : prev
        );
      }
      Toast.show({
        type: 'error',
        text1: refused
          ? t('labs.import.saveFailed', {
              defaultValue: 'Could not save the report. Nothing was saved.',
            })
          : t('labs.import.saveUnconfirmed', {
              defaultValue:
                'Could not confirm the report was saved. Save again: it is stored only once.',
            }),
      });
      return;
    }
    Toast.show({
      type: 'success',
      text1: t('labs.import.saved', {
        defaultValue_one: 'Saved {{count}} result',
        defaultValue_other: 'Saved {{count}} results',
        defaultValue: 'Saved {{count}} results',
        count: body.results.length,
      }),
    });
    // A different report chosen while this one was saving stays on screen.
    if (shownRequestId.current === report.requestId && navigation.isFocused())
      navigation.goBack();
  };

  const canSave = included.length > 0 && !importReport.isPending;
  // While a save is under way, or after one that may have been stored, the
  // rows cannot be changed: the report being saved is the one on screen.
  const frozen = !!report?.locked || importReport.isPending;

  const header = useScreenHeader({
    title: t('screens.labReportImport', { defaultValue: 'Import report' }),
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
        busy: importReport.isPending,
        disabled: !canSave,
        placement: 'native-only',
        identifier: 'lab-report-save',
      },
    ],
  });

  const toggleRow = (key: string, on: boolean) =>
    setExcluded((prev) => {
      const next = new Set(prev);
      if (on) next.delete(key);
      else next.add(key);
      return next;
    });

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
              {t('labs.import.reading', {
                defaultValue: 'Reading your report...',
              })}
            </Text>
          </View>
        ) : report === null ? (
          <View className="gap-3">
            <Text className="text-text-secondary text-sm">
              {t('labs.import.intro', {
                defaultValue:
                  'Choose a lab report PDF, or a photo or screenshot of one. Your AI provider reads it and you review the results before anything is saved. The report itself is not stored.',
              })}
            </Text>
            <Button
              variant="primary"
              onPress={async () => handlePicked(await pickLabReportPdf())}
            >
              {t('labs.import.choosePdf', { defaultValue: 'Choose a PDF' })}
            </Button>
            <Button
              variant="secondary"
              onPress={async () =>
                handlePicked(await pickLabReportFromLibrary())
              }
            >
              {t('labs.import.choosePhoto', {
                defaultValue: 'Choose a photo or screenshot',
              })}
            </Button>
            <Button
              variant="secondary"
              onPress={async () =>
                handlePicked(await pickLabReportFromCamera())
              }
            >
              {t('labs.import.takePhoto', { defaultValue: 'Take a photo' })}
            </Button>
            {(pickMessage || scan.isError) && (
              <Text className="text-sm text-danger">
                {pickMessage ??
                  scan.error?.message ??
                  t('labs.import.scanFailed', {
                    defaultValue: 'Could not read that report.',
                  })}
              </Text>
            )}
          </View>
        ) : (
          <>
            {report.labName && (
              <Text className="text-text-muted text-xs">{report.labName}</Text>
            )}

            <LabFastingPicker
              label={t('labs.fasting.reportLabel', {
                defaultValue: 'Were these samples taken fasting?',
              })}
              value={report.fasting}
              disabled={frozen}
              onChange={(fasting) =>
                setReport((prev) => (prev ? { ...prev, fasting } : prev))
              }
            />
            {report.fasting === null &&
              rows.some((row) => row.fasting !== null) && (
                <Text className="text-text-muted text-xs">
                  {t('labs.fasting.rowHint', {
                    defaultValue:
                      'The report marks some results as fasting or not; they are saved that way. A choice above applies to every result.',
                  })}
                </Text>
              )}

            <View className="gap-1.5">
              <Text className="text-text-secondary text-sm font-medium">
                {t('labs.date', { defaultValue: 'Date of test' })}
              </Text>
              <TouchableOpacity
                onPress={() => calendarRef.current?.present()}
                disabled={frozen}
                className="flex-row items-center px-3 py-2.5 rounded-lg border border-border-subtle bg-raised min-h-11"
                accessibilityRole="button"
                accessibilityLabel={t('labs.date', {
                  defaultValue: 'Date of test',
                })}
              >
                <Text className="text-base text-text-primary">
                  {formatDateLabel(report.date, t, dateLocale)}
                </Text>
              </TouchableOpacity>
              {report.dateNotRead && (
                <Text className="text-text-secondary text-xs">
                  {t('labs.import.dateNotRead', {
                    defaultValue:
                      'The test date could not be read, so this is today. Check it against your report.',
                  })}
                </Text>
              )}
            </View>

            {report.locked && (
              <Text className="text-sm text-text-secondary">
                {t('labs.import.lockedAfterFailedSave', {
                  defaultValue:
                    'Saving did not finish, so this review is locked: Save again sends exactly the same report, and it is stored only once. To change values, choose the report again.',
                })}
              </Text>
            )}

            <Text className="text-xs text-text-muted">
              {t('labs.import.editHint', {
                defaultValue:
                  'Check the values against your report. Tap a value to correct it, or tap a name to change its marker, unit or range. Each result is saved with the unit and reference range the report printed.',
              })}
            </Text>

            <View className="bg-surface rounded-xl overflow-hidden">
              {rows.map((row, index) => {
                const rangeText = formatLabRange(
                  row.range.low,
                  row.range.high,
                  row.unit
                );
                const value = rowValue(row);
                const valueInvalid = value === null;
                const isIncluded =
                  !excluded.has(row.key) && !row.blocked && !valueInvalid;
                return (
                  <View
                    key={row.key}
                    className={`px-4 py-3 flex-row items-center ${
                      index > 0 ? 'border-t border-border-subtle' : ''
                    }`}
                    style={{ opacity: row.blocked ? 0.6 : 1 }}
                  >
                    <TouchableOpacity
                      className="flex-1 mr-3"
                      activeOpacity={0.7}
                      disabled={frozen}
                      onPress={() =>
                        navigation.navigate('LabImportRowEdit', {
                          row,
                          edit: edits[row.key] ?? {},
                          value: valueText(row),
                        })
                      }
                      accessibilityRole="button"
                      accessibilityLabel={t('labs.import.editRow', {
                        defaultValue: 'Edit {{name}}',
                        name: row.title,
                      })}
                    >
                      <View className="flex-row items-center gap-1">
                        <Text
                          className="text-base font-semibold text-text-primary shrink"
                          numberOfLines={2}
                        >
                          {row.title}
                        </Text>
                        {!frozen && (
                          <Icon
                            name="chevron-forward"
                            size={16}
                            color={textSecondary}
                          />
                        )}
                      </View>
                      {report.fasting === null && row.fasting !== null && (
                        <Text className="text-xs text-text-secondary mt-0.5">
                          {row.fasting
                            ? t('labs.fasting.yes', { defaultValue: 'Fasting' })
                            : t('labs.fasting.no', {
                                defaultValue: 'Not fasting',
                              })}
                        </Text>
                      )}
                      <View className="flex-row items-center flex-wrap gap-1.5 mt-1">
                        <LabMarkerSourceTag target={row.target} />
                        {rangeText && (
                          <Text className="text-xs text-text-muted">
                            {rangeText}
                          </Text>
                        )}
                      </View>
                      {row.blocked && (
                        <Text className="text-xs text-icon-warning mt-0.5">
                          {blockedText(row.blocked)}
                        </Text>
                      )}
                      {!row.blocked && row.warning && (
                        <Text className="text-xs text-icon-warning mt-0.5">
                          {warningText(row, row.warning)}
                        </Text>
                      )}
                    </TouchableOpacity>
                    <View className="items-end mr-3">
                      <View className="flex-row items-center gap-1">
                        <TextInput
                          value={valueText(row)}
                          onChangeText={(text) =>
                            setValueEdits((prev) => ({
                              ...prev,
                              [row.key]: text,
                            }))
                          }
                          editable={row.blocked === null && !frozen}
                          keyboardType="decimal-pad"
                          selectTextOnFocus
                          className={`min-w-14 text-right text-base font-bold border-b px-1 py-0.5 ${
                            valueInvalid
                              ? 'text-text-danger-subtle border-text-danger-subtle'
                              : 'text-text-primary border-border-subtle'
                          }`}
                          accessibilityLabel={t('labs.import.valueFor', {
                            defaultValue: 'Result for {{name}}',
                            name: row.title,
                          })}
                        />
                        <Text className="text-sm text-text-secondary">
                          {row.unit}
                        </Text>
                      </View>
                      {value !== null && (
                        <LabStatusBadge
                          status={labRangeStatus(
                            value,
                            row.range.low,
                            row.range.high
                          )}
                        />
                      )}
                    </View>
                    <Switch
                      value={isIncluded}
                      disabled={row.blocked !== null || frozen}
                      onValueChange={(on) => toggleRow(row.key, on)}
                      accessibilityLabel={t('labs.import.includeRow', {
                        defaultValue: 'Include {{name}}',
                        name: row.title,
                      })}
                    />
                  </View>
                );
              })}
            </View>

            <TouchableOpacity
              onPress={() => {
                setReport(null);
                setEdits({});
                scan.reset();
              }}
              accessibilityRole="button"
            >
              <Text className="text-sm font-semibold text-accent-primary text-center">
                {t('labs.import.chooseAnother', {
                  defaultValue: 'Choose a different report',
                })}
              </Text>
            </TouchableOpacity>
          </>
        )}
      </ScrollView>
      {report !== null && !usesNativeHeader && (
        <FooterSaveBar
          onPress={handleSave}
          busy={importReport.isPending}
          disabled={!canSave}
          label={t('labs.import.saveCount', {
            defaultValue_one: 'Save {{count}} result',
            defaultValue_other: 'Save {{count}} results',
            defaultValue: 'Save {{count}} results',
            count: included.length,
          })}
        />
      )}
      <CalendarSheet
        ref={calendarRef}
        selectedDate={report?.date ?? getTodayDate()}
        onSelectDate={(d) => {
          if (getDateRelationToToday(d) === 'future') return;
          // A calendar still open when the save started changes nothing.
          if (frozen) {
            calendarRef.current?.dismiss();
            return;
          }
          setReport((prev) =>
            prev ? { ...prev, date: d, dateNotRead: false } : prev
          );
          calendarRef.current?.dismiss();
        }}
      />
    </View>
  );
};

export default LabReportImportScreen;
