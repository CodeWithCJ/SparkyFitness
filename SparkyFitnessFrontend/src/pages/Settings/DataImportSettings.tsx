import { useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { invalidateClinicalRecords } from '@/hooks/ClinicalRecords/useClinicalRecords';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Utensils,
  NotebookPen,
  HeartPulse,
  Dumbbell,
  Upload,
  Activity,
  FileSpreadsheet,
  CalendarHeart,
  FileArchive,
  type LucideIcon,
} from 'lucide-react';
import ClinicalRecordImportDialog from '@/pages/Settings/ClinicalRecordImportDialog';
import { GoogleTakeoutImportDialog } from '@/pages/Settings/GoogleTakeoutImportDialog';
import { useTranslation } from 'react-i18next';
import { useWebFeatures } from '@/hooks/Settings/useWebFeatures';
import { toast } from '@/hooks/use-toast';
import FoodImportFromCSV from '@/pages/Foods/FoodImportFromCSV';
import FoodDiaryImportCSV from '@/pages/Diary/FoodDiaryImportCSV';
import HealthDataImportCSV from '@/pages/CheckIn/HealthDataImportCSV';
import ExerciseImportCSV, {
  type ExerciseCSVData,
} from '@/pages/Exercises/ExerciseImportCSV';
import ExerciseEntryHistoryImportCSV from '@/pages/Exercises/ExerciseEntryHistoryImportCSV';
import ExerciseImportFit from '@/pages/Exercises/ExerciseImportFit';
import CycleHistoryImport from '@/pages/Cycle/CycleHistoryImport';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { useImportCsvMutation } from '@/hooks/Foods/useFoods';
import { useImportFoodDiaryCsvMutation } from '@/hooks/Diary/useFoodEntries';
import { useImportExercisesJsonMutation } from '@/hooks/Exercises/useExercises';
import type { FoodDataForBackend } from '@/types/food';
import type { FoodDiaryImportRow, FoodDiaryImportScope } from '@/types/diary';

interface ImportConflictError {
  status?: number;
  data?: { duplicates?: { name: string }[] };
}

// A single import tool: a labelled row with an "Import" button that opens the
// existing importer component in a large confirm-on-close dialog. Centralizing
// them here keeps the infrequent bulk-import tools out of the daily screens.
const ImportLauncher = ({
  icon: Icon,
  title,
  description,
  children,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  children: (
    close: () => void,
    onDirtyChange: (dirty: boolean) => void
  ) => ReactNode;
}) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  const openDialog = () => {
    setDirty(false);
    setOpen(true);
  };
  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (!nextOpen) setDirty(false);
  };
  return (
    <div className="flex items-start justify-between gap-4 rounded-md border p-3">
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
        <div className="space-y-1">
          <p className="font-medium">{title}</p>
          <p className="text-xs text-muted-foreground">{description}</p>
        </div>
      </div>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <Button
          variant="outline"
          className="flex shrink-0 items-center gap-2"
          onClick={openDialog}
        >
          <Upload className="h-4 w-4" />
          {t('settings.dataImport.importButton', 'Import')}
        </Button>
        <DialogContent
          requireConfirmation
          confirmWhen={dirty}
          className="w-[98vw] max-w-[1800px] h-[92vh] max-h-[92vh] overflow-y-auto"
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          {children(() => setOpen(false), setDirty)}
        </DialogContent>
      </Dialog>
    </div>
  );
};

export const DataImportSettings = () => {
  const { t } = useTranslation();
  const { isShown, isEnabled } = useWebFeatures();
  const { isActingOnBehalf } = useActiveUser();
  // Cycle data is the owner's alone (#1819), so the import is offered only
  // to the owner, and only while cycle tracking is on.
  const showCycleImport = !isActingOnBehalf && isEnabled('cycle');
  const queryClient = useQueryClient();
  const showLabs = isShown('labResults');
  const [clinicalImportOpen, setClinicalImportOpen] = useState(false);
  const [googleTakeoutOpen, setGoogleTakeoutOpen] = useState(false);
  const { mutateAsync: importFoodsCsv } = useImportCsvMutation();
  const { mutateAsync: importFoodDiaryCsv } = useImportFoodDiaryCsvMutation();
  const { mutateAsync: importExercisesJson } = useImportExercisesJsonMutation();

  const handleFoodSave = async (
    foods: FoodDataForBackend[],
    overwrite: boolean
  ) => {
    await importFoodsCsv({ foods, overwrite });
  };

  const handleFoodDiarySave = (
    entries: FoodDiaryImportRow[],
    scope: FoodDiaryImportScope,
    overrideNutrition: boolean,
    nutritionBasis?: 'per_portion' | 'per_serving'
  ) =>
    importFoodDiaryCsv({
      entries,
      scope,
      overrideNutrition,
      nutritionBasis,
    });

  // Mirrors AddExerciseDialog.handleImportFromCSV: surfaces the 409 duplicate
  // conflict as a toast instead of failing silently.
  const handleExerciseSave = async (
    exercises: Omit<ExerciseCSVData, 'id'>[]
  ) => {
    try {
      await importExercisesJson(exercises);
    } catch (err: unknown) {
      const error = err as ImportConflictError;
      if (error?.status === 409 && error.data?.duplicates) {
        const duplicateList = error.data.duplicates
          .map((d) => `"${d.name}"`)
          .join(', ');
        toast({
          title: t(
            'exercise.addExerciseDialog.importDuplicateTitle',
            'Import Failed: Duplicate Items Found'
          ),
          description: t(
            'exercise.addExerciseDialog.importDuplicateDescription',
            'The following items already exist: {{duplicateList}}. Please remove them from your file and try again.',
            { duplicateList }
          ),
          variant: 'destructive',
          duration: 10000,
        });
      }
      throw err;
    }
  };

  return (
    <div className="flex flex-col gap-2 border-t pt-6">
      <h3 id="data-import" className="text-lg font-medium">
        {t('settings.dataImport.title', 'Data Import')}
      </h3>
      <p className="text-sm text-muted-foreground">
        {t(
          'settings.dataImport.description',
          'Bulk-import your data from CSV files. These tools are for one-time migrations and periodic backfills, so they live here rather than on the daily screens.'
        )}
      </p>

      <div className="mt-4 flex flex-col gap-3">
        <ImportLauncher
          icon={Utensils}
          title={t('settings.dataImport.food.title', 'Food Database (CSV)')}
          description={t(
            'settings.dataImport.food.description',
            'Add reusable foods (with servings and nutrition) to your food library.'
          )}
        >
          {(_, onDirtyChange) => (
            <FoodImportFromCSV
              onSave={handleFoodSave}
              onDirtyChange={onDirtyChange}
            />
          )}
        </ImportLauncher>
        <ImportLauncher
          icon={NotebookPen}
          title={t('settings.dataImport.diary.title', 'Food Diary (CSV)')}
          description={t(
            'settings.dataImport.diary.description',
            'Log past meals to your food diary by date and meal type, matching or creating foods as needed.'
          )}
        >
          {(_, onDirtyChange) => (
            <FoodDiaryImportCSV
              onSave={handleFoodDiarySave}
              onDirtyChange={onDirtyChange}
            />
          )}
        </ImportLauncher>

        <ImportLauncher
          icon={HeartPulse}
          title={t(
            'settings.dataImport.checkin.title',
            'Check-in & Health Data (CSV)'
          )}
          description={t(
            'settings.dataImport.checkin.description',
            'Import body measurements, sleep, vitals, activity, hydration, and mood.'
          )}
        >
          {(_, onDirtyChange) => (
            <HealthDataImportCSV onDirtyChange={onDirtyChange} />
          )}
        </ImportLauncher>

        <ImportLauncher
          icon={Dumbbell}
          title={t(
            'settings.dataImport.exercise.title',
            'Exercise Database (CSV)'
          )}
          description={t(
            'settings.dataImport.exercise.description',
            'Add reusable exercises to your exercise database.'
          )}
        >
          {(_, onDirtyChange) => (
            <ExerciseImportCSV
              onSave={handleExerciseSave}
              onDirtyChange={onDirtyChange}
            />
          )}
        </ImportLauncher>

        <ImportLauncher
          icon={Dumbbell}
          title={t(
            'settings.dataImport.exerciseHistory.title',
            'Workout History (CSV)'
          )}
          description={t(
            'settings.dataImport.exerciseHistory.description',
            'Import past workouts, sets, reps, and weights (supports SparkyFitness CSV, Hevy, FitNotes, Strong, StrongLifts 5×5, Fitbod, JEFIT, and Liftosaur).'
          )}
        >
          {(close, onDirtyChange) => (
            <ExerciseEntryHistoryImportCSV
              onImportComplete={close}
              onDirtyChange={onDirtyChange}
            />
          )}
        </ImportLauncher>

        <ImportLauncher
          icon={Activity}
          title={t(
            'settings.dataImport.workoutFiles.title',
            'Workout Activities (FIT, GPX, TCX)'
          )}
          description={t(
            'settings.dataImport.workoutFiles.description',
            'Import workouts with their route, heart rate and laps from .fit, .gpx and .tcx files.'
          )}
        >
          {(_, onDirtyChange) => (
            <ExerciseImportFit onDirtyChange={onDirtyChange} />
          )}
        </ImportLauncher>

        {showCycleImport && (
          <ImportLauncher
            icon={CalendarHeart}
            title={t(
              'settings.dataImport.cycle.title',
              'Period History (Flo or CSV)'
            )}
            description={t(
              'settings.dataImport.cycle.description',
              "Bring your periods, symptoms, moods and tests from Flo's data export or a CSV file."
            )}
          >
            {(_, onDirtyChange) => (
              <CycleHistoryImport onDirtyChange={onDirtyChange} />
            )}
          </ImportLauncher>
        )}

        <div className="flex items-start justify-between gap-4 rounded-md border p-3">
          <div className="flex items-start gap-3">
            <FileSpreadsheet className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
            <div className="space-y-1">
              <p className="font-medium">
                {t(
                  'settings.dataImport.clinical.launcherTitle',
                  'C-CDA Health Records'
                )}
              </p>
              <p className="text-xs text-muted-foreground">
                {showLabs
                  ? t(
                      'settings.dataImport.clinical.launcherDescription',
                      'Import vitals and lab panels from MyChart C-CDA XML or Lucy .zip packages.'
                    )
                  : t(
                      'settings.dataImport.clinical.launcherDescriptionVitalsOnly',
                      'Import vitals from MyChart C-CDA XML or Lucy .zip packages.'
                    )}
              </p>
            </div>
          </div>
          <Button
            variant="outline"
            className="flex shrink-0 items-center gap-2"
            onClick={() => setClinicalImportOpen(true)}
          >
            <Upload className="h-4 w-4" />
            {t('settings.dataImport.importButton', 'Import')}
          </Button>
        </div>
        {clinicalImportOpen && (
          <ClinicalRecordImportDialog
            open={clinicalImportOpen}
            onOpenChange={setClinicalImportOpen}
            onImportComplete={() => {
              invalidateClinicalRecords(queryClient);
            }}
          />
        )}

        <div className="flex items-start justify-between gap-4 rounded-md border p-3">
          <div className="flex items-start gap-3">
            <FileArchive className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
            <div className="space-y-1">
              <p className="font-medium">
                {t(
                  'settings.dataImport.googleTakeout.launcherTitle',
                  'Google Takeout (Google Fit / Health)'
                )}
              </p>
              <p className="text-xs text-muted-foreground">
                {t(
                  'settings.dataImport.googleTakeout.launcherDescription',
                  'Import all past steps, weight, body composition, sleep, workouts, TCX activity summaries, heart rate, and hydration from a Google Takeout .zip archive.'
                )}
              </p>
            </div>
          </div>
          <Button
            variant="outline"
            className="flex shrink-0 items-center gap-2"
            onClick={() => setGoogleTakeoutOpen(true)}
          >
            <Upload className="h-4 w-4" />
            {t('settings.dataImport.importButton', 'Import')}
          </Button>
        </div>
        {googleTakeoutOpen && (
          <GoogleTakeoutImportDialog
            open={googleTakeoutOpen}
            onOpenChange={setGoogleTakeoutOpen}
          />
        )}
      </div>
    </div>
  );
};
