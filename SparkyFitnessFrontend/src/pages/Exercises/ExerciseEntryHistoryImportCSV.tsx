import { useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { toast } from '@/hooks/use-toast';
import { Upload, Download, Loader2, Plus, Trash2, Copy } from 'lucide-react';
import { format } from 'date-fns';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { usePreferences } from '@/contexts/PreferencesContext';
import type { WorkoutAppId } from '@workspace/shared';
import {
  useExerciseHistoryImport,
  requiredHeaders,
} from '@/hooks/Exercises/useExerciseHistoryImport';

const WORKOUT_APP_LABELS: Record<WorkoutAppId, string> = {
  hevy: 'Hevy',
  fitnotes_android: 'FitNotes (Android)',
  fitnotes_ios: 'FitNotes 2 (iOS)',
  strong: 'Strong',
  stronglifts: 'StrongLifts 5×5',
  fitbod: 'Fitbod',
  jefit: 'JEFIT',
  liftosaur: 'Liftosaur',
};
import { useCsvFormat } from '@/hooks/useCsvFormat';
import CsvFormatBar from '@/components/CsvImport/CsvFormatBar';
import CsvFormatPreview from '@/components/CsvImport/CsvFormatPreview';
import CsvImportResultPanel from '@/components/CsvImport/CsvImportResultPanel';
import CsvHeaderMappingDialog from '@/components/CsvImport/CsvHeaderMappingDialog';

interface ExerciseEntryHistoryImportCSVProps {
  onImportComplete: () => void;
  onDirtyChange: (dirty: boolean) => void;
}

const ExerciseEntryHistoryImportCSV = ({
  onImportComplete,
  onDirtyChange,
}: ExerciseEntryHistoryImportCSVProps) => {
  const { t } = useTranslation();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { dateFormat: preferredDateFormat } = usePreferences();
  const csvFormat = useCsvFormat({ defaultDateFormat: preferredDateFormat });
  const {
    loading,
    file,
    csvText,
    loadedText,
    groupedEntries,
    result,
    detectedWorkoutApp,
    appFallbackWeightUnit,
    appFallbackDistanceUnit,
    handleAppFallbackUnitsChange,
    dropdownOptions,
    numericColumns,
    showMapping,
    setShowMapping,
    fileHeaders,
    headerMapping,
    setHeaderMapping,
    handleFileChange,
    handleTextChange,
    handleProcessFile,
    handleProcessText,
    handleConfirmMapping,
    handleCancelMapping,
    handleImportSubmit,
    handleClearData,
    handleAddNewEntry,
    handleDownloadTemplate,
    getSetDisplay,
    getActivityDetailsDisplay,
  } = useExerciseHistoryImport(
    fileInputRef,
    onImportComplete,
    csvFormat.options,
    onDirtyChange
  );
  const { dateFormat, weightUnit, distanceUnit } = usePreferences();

  const preview = useMemo(
    () => (loadedText ? csvFormat.parse(loadedText, { numericColumns }) : null),
    [loadedText, csvFormat, numericColumns]
  );

  const handleFileChangeWithReset: typeof handleFileChange = (event) => {
    csvFormat.resetForNewInput();
    handleFileChange(event);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {t(
            'exercise.importHistoryCSV.title',
            'Import Historical Exercise Entries'
          )}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <p className="mb-4">
          {t(
            'exercise.importHistoryCSV.description',
            "Upload a CSV file containing your historical exercise entries (or an export from Hevy, FitNotes, Strong, StrongLifts 5×5, Fitbod, JEFIT, or Liftosaur). The system will auto-detect supported app formats, create new exercises or presets if they don't exist, and import your entries, sets, and activity details."
          )}
        </p>
        <p className="mb-4">
          {t(
            'exercise.importHistoryCSV.customFieldsInfo',
            'Activity Field & Value are custom fields you can add to each exercise entry.'
          )}
        </p>

        <div className="mb-6 p-4 border rounded-lg bg-muted/50">
          <h3 className="text-lg font-semibold mb-2">
            {t(
              'exercise.importHistoryCSV.standardValuesForDropdowns',
              'Standard Values for Exercise Definition Dropdowns'
            )}
          </h3>
          <p className="text-sm text-muted-foreground mb-4">
            {t(
              'exercise.importHistoryCSV.standardValuesDescription',
              "When importing exercise definitions, ensure that values for 'Level', 'Force', and 'Mechanic' match these standard options."
            )}
          </p>
          <div className="grid grid-cols-1 gap-4">
            {Object.keys(dropdownOptions).map((field) => (
              <div key={field}>
                <h4 className="font-medium mb-1 capitalize">
                  {field.replace('exercise_', '').replace(/_/g, ' ')}:
                </h4>
                <div className="flex flex-wrap gap-2">
                  {dropdownOptions[field]?.map((value) => (
                    <TooltipProvider key={value}>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 px-2 flex items-center gap-1"
                            onClick={() => {
                              navigator.clipboard.writeText(value);
                              toast({
                                title: t(
                                  'exercise.importHistoryCSV.copied',
                                  'Copied!'
                                ),
                                description: t(
                                  'exercise.importHistoryCSV.copiedToClipboard',
                                  `'${value}' copied to clipboard.`,
                                  { value }
                                ),
                              });
                            }}
                          >
                            {value} <Copy className="h-3 w-3" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>
                          <p>
                            {t(
                              'exercise.importHistoryCSV.copyTooltip',
                              "Copy '{{value}}'",
                              { value }
                            )}
                          </p>
                        </TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>

        <p className="mb-4 text-sm text-muted-foreground">
          {t(
            'exercise.importHistoryCSV.unitsHint',
            'Expected units in CSV: Weight: {{weightUnit}}; Distance: {{distanceUnit}}; Duration: Minutes; Rest Time: Seconds; Calories Burned: Calories',
            {
              weightUnit: weightUnit === 'lbs' ? 'Lbs' : 'Kg',
              distanceUnit: distanceUnit === 'miles' ? 'Miles' : 'Km',
            }
          )}
        </p>
        <div className="flex flex-col space-y-4 mb-6">
          <div className="flex items-center space-x-2">
            <Input
              type="file"
              accept=".csv"
              ref={fileInputRef}
              onChange={handleFileChangeWithReset}
              className="grow"
            />
          </div>
          <div className="flex gap-2 items-center">
            <Textarea
              placeholder={t(
                'exercise.importHistoryCSV.pastePlaceholder',
                'Or paste CSV content here...'
              )}
              value={csvText}
              onChange={(e) => handleTextChange(e.target.value)}
              className="min-h-[80px]"
            />
            <Button
              type="button"
              onClick={handleProcessText}
              variant="secondary"
              className="whitespace-nowrap h-[40px]"
            >
              {t('exercise.importHistoryCSV.parseText', 'Parse Text')}
            </Button>
          </div>
          <CsvFormatBar
            capabilities={{
              delimiter: true,
              decimal: true,
              quote: true,
              date: true,
            }}
            value={csvFormat.options}
            onChange={csvFormat.setOptions}
            detection={
              preview
                ? {
                    delimiter: preview.detectedDelimiter,
                    delimiterFailed: preview.delimiterDetectionFailed,
                    decimal: preview.decimal,
                  }
                : undefined
            }
          />
          {preview && (
            <CsvFormatPreview
              headers={preview.headers}
              rows={preview.rows}
              options={csvFormat.options}
              decimalDetection={preview.decimal}
              numericColumns={numericColumns}
              dateColumn="entry_date"
              totalRowCount={preview.rows.length}
              totalRowCountIsPartial={preview.previewTruncated}
            />
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={handleProcessFile}
              disabled={loading || !file}
              className="grow"
            >
              {loading ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Upload className="mr-2 h-4 w-4" />
              )}
              {t('exercise.importHistoryCSV.processFile', 'Process File')}
            </Button>
            <Button
              onClick={handleDownloadTemplate}
              variant="outline"
              className="grow"
            >
              <Download className="mr-2 h-4 w-4" />
              {t(
                'exercise.importHistoryCSV.downloadTemplate',
                'Download Template'
              )}
            </Button>
            {detectedWorkoutApp && (
              <div className="mb-4 space-y-3 rounded-md border bg-muted/30 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge>{WORKOUT_APP_LABELS[detectedWorkoutApp]}</Badge>
                  <span className="text-sm text-muted-foreground">
                    {t(
                      'exercise.importHistoryCSV.detectedAppHint',
                      'Auto-detected {{app}} export. Review or edit entries below before importing.',
                      { app: WORKOUT_APP_LABELS[detectedWorkoutApp] }
                    )}
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label>
                      {t(
                        'settings.dataImport.workoutApps.sourceWeightUnit',
                        'Source file weight unit'
                      )}
                    </Label>
                    <Select
                      value={appFallbackWeightUnit}
                      onValueChange={(v) =>
                        handleAppFallbackUnitsChange(
                          v as 'kg' | 'lbs',
                          appFallbackDistanceUnit
                        )
                      }
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="kg">kg</SelectItem>
                        <SelectItem value="lbs">lbs</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label>
                      {t(
                        'settings.dataImport.workoutApps.sourceDistanceUnit',
                        'Source file distance unit'
                      )}
                    </Label>
                    <Select
                      value={appFallbackDistanceUnit}
                      onValueChange={(v) =>
                        handleAppFallbackUnitsChange(
                          appFallbackWeightUnit,
                          v as 'km' | 'miles'
                        )
                      }
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="km">km</SelectItem>
                        <SelectItem value="miles">miles</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>
            )}

            {groupedEntries.length > 0 && (
              <Button
                type="button"
                onClick={handleClearData}
                variant="destructive"
                className="grow"
              >
                <Trash2 size={16} className="mr-2" />
                {t('exercise.importHistoryCSV.clearData', 'Clear Data')}
              </Button>
            )}
            <Button
              type="button"
              onClick={handleAddNewEntry}
              variant="outline"
              className="grow"
            >
              <Plus size={16} className="mr-2" />
              {t('exercise.importHistoryCSV.addEmptyEntry', 'Add Empty Entry')}
            </Button>
          </div>
          <CsvImportResultPanel result={result} />
          <CsvHeaderMappingDialog
            open={showMapping}
            onOpenChange={setShowMapping}
            requiredHeaders={requiredHeaders}
            fileHeaders={fileHeaders}
            headerMapping={headerMapping}
            onHeaderMappingChange={setHeaderMapping}
            onConfirm={handleConfirmMapping}
            onCancel={handleCancelMapping}
          />
        </div>

        {detectedWorkoutApp && (
          <div className="mb-4 space-y-3 rounded-md border bg-muted/30 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge>{WORKOUT_APP_LABELS[detectedWorkoutApp]}</Badge>
              <span className="text-sm text-muted-foreground">
                {t(
                  'exercise.importHistoryCSV.detectedAppHint',
                  'Auto-detected {{app}} export. Review or edit entries below before importing.',
                  { app: WORKOUT_APP_LABELS[detectedWorkoutApp] }
                )}
              </span>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>
                  {t(
                    'settings.dataImport.workoutApps.sourceWeightUnit',
                    'Source file weight unit'
                  )}
                </Label>
                <Select
                  value={appFallbackWeightUnit}
                  onValueChange={(v) =>
                    handleAppFallbackUnitsChange(
                      v as 'kg' | 'lbs',
                      appFallbackDistanceUnit
                    )
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="kg">kg</SelectItem>
                    <SelectItem value="lbs">lbs</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>
                  {t(
                    'settings.dataImport.workoutApps.sourceDistanceUnit',
                    'Source file distance unit'
                  )}
                </Label>
                <Select
                  value={appFallbackDistanceUnit}
                  onValueChange={(v) =>
                    handleAppFallbackUnitsChange(
                      appFallbackWeightUnit,
                      v as 'km' | 'miles'
                    )
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="km">km</SelectItem>
                    <SelectItem value="miles">miles</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
        )}

        {groupedEntries.length > 0 && (
          <div className="mb-6">
            <h3 className="text-lg font-semibold mb-2">
              {t(
                'exercise.importHistoryCSV.preview',
                'Preview of Entries to Import'
              )}
            </h3>
            <div className="border rounded-md overflow-hidden">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>
                      {t('exercise.importHistoryCSV.table.date', 'Date')}
                    </TableHead>
                    <TableHead>
                      {t(
                        'exercise.importHistoryCSV.table.exercise',
                        'Exercise'
                      )}
                    </TableHead>
                    <TableHead>
                      {t('exercise.importHistoryCSV.table.preset', 'Preset')}
                    </TableHead>
                    <TableHead>
                      {t('exercise.importHistoryCSV.table.sets', 'Sets')}
                    </TableHead>
                    <TableHead>
                      {t(
                        'exercise.importHistoryCSV.table.activityDetails',
                        'Activity Details'
                      )}
                    </TableHead>
                    <TableHead>
                      {t('exercise.importHistoryCSV.table.notes', 'Notes')}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {groupedEntries.map((entry) => (
                    <TableRow key={entry.id}>
                      <TableCell>
                        {format(entry.entry_date, dateFormat)}
                      </TableCell>
                      <TableCell>{entry.exercise_name}</TableCell>
                      <TableCell>{entry.preset_name || '-'}</TableCell>
                      <TableCell>{getSetDisplay(entry.sets)}</TableCell>
                      <TableCell>
                        {getActivityDetailsDisplay(entry.activity_details)}
                      </TableCell>
                      <TableCell>{entry.entry_notes || '-'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <Button
              onClick={handleImportSubmit}
              disabled={loading}
              className="mt-4 w-full"
            >
              {loading ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Upload className="mr-2 h-4 w-4" />
              )}
              {t(
                'exercise.importHistoryCSV.confirmImport',
                'Confirm and Import {{count}} Entries',
                { count: groupedEntries.length }
              )}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
};

export default ExerciseEntryHistoryImportCSV;
