import React, { useRef, useState } from 'react';
import { useOnChange } from '@/hooks/useOnChange';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  areSessionAdjustmentsOn,
  todayInZone,
  type SessionAdjustmentChange,
} from '@workspace/shared';
import { useWorkoutCoachingSettings } from '@/hooks/Exercises/useWorkoutCoaching';
import { formatDateToYYYYMMDD } from '@/lib/utils';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Plus,
  Edit,
  Trash2,
  CalendarPlus,
  Layers,
  Dumbbell,
  CheckSquare,
  Play,
  X,
  MoreHorizontal,
  CopyPlus,
  Watch,
  Share2,
  SlidersHorizontal,
  Upload,
  Timer,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
  DropdownMenuLabel,
} from '@/components/ui/dropdown-menu';
import { toast } from '@/hooks/use-toast';
import { useAuth } from '@/hooks/useAuth';
import { useExportWorkoutProgramMutation } from '@/hooks/Exercises/useWorkoutPrograms';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import ImportWorkoutProgramDialog from './ImportWorkoutProgramDialog';
import HybridRaceDialog from './HybridRaceDialog';
import type { WorkoutPreset } from '@/types/workout';
import WorkoutPresetForm from './WorkoutPresetForm';
import {
  useCreateWorkoutPresetMutation,
  useDeleteWorkoutPresetMutation,
  useUpdateWorkoutPresetMutation,
  useWorkoutPresets,
} from '@/hooks/Exercises/useWorkoutPresets';
import { useLogWorkoutPresetMutation } from '@/hooks/Exercises/useExerciseEntries';
import {
  useGarminLinked,
  usePushStrengthWorkoutToGarminMutation,
} from '@/hooks/Integrations/useGarminWorkoutPush';
import { usePreferences } from '@/contexts/PreferencesContext';
import {
  adjustPreset,
  createWorkoutPlaybackRouteState,
} from '@/utils/workoutPlayback';
import SessionAdjustmentCard from '@/components/SessionAdjustmentCard';
import { formatWeight } from '@/utils/numberFormatting';
import WorkoutPresetSelector from './WorkoutPresetSelector';

import { useBulkSelection } from '@/hooks/useBulkSelection';
import BulkActionToolbar from '@/components/BulkActionToolbar';
import BulkDeleteDialog from '@/components/BulkDeleteDialog';
import { Checkbox } from '@/components/ui/checkbox';
import { DataTable } from '@/components/ui/DataTable';
import { ColumnDef, RowSelectionState } from '@tanstack/react-table';
import { type DataTableFeatures } from '@/components/ui/dataTableFeatures';
import { useIsMobile } from '@/hooks/use-mobile';
import { Badge } from '@/components/ui/badge';

// Matches workout_presets.name VARCHAR(255) in the database.
const MAX_PRESET_NAME_LENGTH = 255;

const WorkoutPresetsManager = () => {
  const { t } = useTranslation();
  const { mutate: exportProgram, isPending: isExporting } =
    useExportWorkoutProgramMutation();
  // Importing adds to the person's own library, so it is off while acting
  // on behalf of someone (the server route is owner-only).
  const { isActingOnBehalf } = useActiveUser();
  const [isImportDialogOpen, setIsImportDialogOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const { activeUserId } = useActiveUser();
  const garminLinked = useGarminLinked(!isActingOnBehalf);
  const { mutate: pushPresetToGarmin, isPending: isPushingToGarmin } =
    usePushStrengthWorkoutToGarminMutation();
  const isMobile = useIsMobile();
  const { weightUnit, timezone } = usePreferences();

  const [isAddPresetDialogOpen, setIsAddPresetDialogOpen] = useState(false);
  const [isStartWorkoutDialogOpen, setIsStartWorkoutDialogOpen] =
    useState(false);
  const { data: coachingSettings } = useWorkoutCoachingSettings();
  const adjustmentsOn = areSessionAdjustmentsOn(coachingSettings);
  // The workout being adjusted for today, and what was accepted for it.
  const [adjusting, setAdjusting] = useState<{
    preset: WorkoutPreset;
    accepted: SessionAdjustmentChange[];
  } | null>(null);
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [selectedPreset, setSelectedPreset] = useState<WorkoutPreset | null>(
    null
  );
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);

  const { data, isLoading, isFetching } = useWorkoutPresets(
    user?.id,
    currentPage,
    itemsPerPage
  );

  const { mutateAsync: createPreset } = useCreateWorkoutPresetMutation();
  const { mutateAsync: updatePreset } = useUpdateWorkoutPresetMutation();
  const { mutateAsync: deletePreset } = useDeleteWorkoutPresetMutation();
  const { mutateAsync: logWorkoutPreset } = useLogWorkoutPresetMutation();

  const presets = React.useMemo(() => data?.presets ?? [], [data]);
  const totalPresets = data?.total ?? 0;
  const totalPages = Math.ceil(totalPresets / itemsPerPage);

  // Deleting every preset on the last page (or shrinking the page size) can
  // leave the request pointing past the end of the list, which would render an
  // empty table next to a stale page number. Fall back to the last real page.
  const overshotPage =
    data && totalPages > 0 && currentPage > totalPages ? totalPages : null;
  useOnChange([overshotPage, currentPage], () => {
    if (overshotPage !== null) setCurrentPage(overshotPage);
  });

  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});

  const selectedIdsFromTable = React.useMemo(() => {
    return new Set<string>(Object.keys(rowSelection));
  }, [rowSelection]);

  const {
    selectedIds,
    selectAll,
    clearSelection,
    selectedCount,
    isEditMode,
    toggleEditMode,
  } = useBulkSelection(selectedIdsFromTable);

  const [showBulkDeleteDialog, setShowBulkDeleteDialog] = useState(false);
  const [isRaceDialogOpen, setIsRaceDialogOpen] = useState(false);
  const raceOpenerRef = useRef<HTMLButtonElement>(null);

  const editablePresetIds = presets
    .filter((p) => p.user_id === user?.id)
    .map((p) => p.id.toString());

  const allSelected =
    editablePresetIds.length > 0 && selectedCount === editablePresetIds.length;

  const handleBulkDeleteConfirm = async () => {
    try {
      await Promise.all(Array.from(selectedIds).map((id) => deletePreset(id)));
    } catch (err) {
      // Error handling is handled by mutation
    } finally {
      clearSelection();
      setRowSelection({});
      setShowBulkDeleteDialog(false);
    }
  };

  const handleCreatePreset = async (
    newPresetData: Omit<
      WorkoutPreset,
      'id' | 'created_at' | 'updated_at' | 'user_id'
    >
  ) => {
    if (!user?.id) return;
    await createPreset({ ...newPresetData, user_id: user.id });
    setIsAddPresetDialogOpen(false);
  };

  const userId = user?.id;
  const handleDuplicatePreset = React.useCallback(
    async (preset: WorkoutPreset) => {
      if (!userId) return;
      // The server always inserts fresh rows for exercises/sets on create and
      // ignores any incoming id (see workoutPresetRepository.createWorkoutPreset),
      // so the original's exercises/sets can be sent as-is. Defaults to
      // private regardless of the source's visibility — duplicating someone
      // else's public preset shouldn't silently re-share it under this user.
      // sort_order is the one field that can't be sent as-is: the read
      // queries never select wpe.sort_order, so preset.exercises[].sort_order
      // is always undefined here and every duplicated row would insert with
      // the same value, relying on id-ASC as a display-order tiebreak.
      // preset.exercises already arrives in display order (server sorts by
      // sort_order then id), so the array index is the real sort_order.
      // workout_presets.name is VARCHAR(255) with no client-side length cap on
      // creation, so a max-length preset name must be truncated here to leave
      // room for the localized suffix — otherwise the duplicate insert fails.
      const suffixOnly = t('workoutPresetsManager.duplicateNameSuffix', {
        name: '',
      });
      const availableNameLength = Math.max(
        0,
        MAX_PRESET_NAME_LENGTH - suffixOnly.length
      );
      const truncatedName =
        preset.name.length > availableNameLength
          ? preset.name.slice(0, availableNameLength)
          : preset.name;

      await createPreset({
        user_id: userId,
        name: t('workoutPresetsManager.duplicateNameSuffix', {
          name: truncatedName,
        }),
        description: preset.description,
        is_public: false,
        exercises: preset.exercises.map((exercise, index) => ({
          ...exercise,
          // Machines (#3990) belong to the preset's owner; a copy of someone
          // else's preset can't link them.
          ...(preset.user_id === userId ? {} : { machine_id: null }),
          sort_order: index,
        })),
      });
    },
    [createPreset, userId, t]
  );

  const handleUpdatePreset = async (
    presetId: string,
    updatedPresetData: Partial<WorkoutPreset>
  ) => {
    await updatePreset({ id: presetId, data: updatedPresetData });
    setIsEditDialogOpen(false);
    setSelectedPreset(null);
  };

  const handleDeletePreset = React.useCallback(
    async (presetId: string) => {
      await deletePreset(presetId);
    },
    [deletePreset]
  );

  const handleLogPresetToDiary = React.useCallback(
    async (preset: WorkoutPreset) => {
      if (!preset.exercises || preset.exercises.length === 0) {
        toast({
          title: t('common.error', 'Error'),
          description: t(
            'workoutPresetsManager.emptyPresetError',
            'Cannot log a workout preset with no exercises.'
          ),
          variant: 'destructive',
        });
        return;
      }
      try {
        const today = formatDateToYYYYMMDD(new Date());
        await logWorkoutPreset({ presetId: preset.id, date: today });
        toast({
          title: t('common.success', 'Success'),
          description: t('workoutPresetsManager.logSuccess', {
            presetName: preset.name,
          }),
        });
      } catch (err) {
        toast({
          title: t('common.error', 'Error'),
          description: t('workoutPresetsManager.logError', {
            presetName: preset.name,
          }),
          variant: 'destructive',
        });
      }
    },
    [logWorkoutPreset, t]
  );

  const handleStartWorkoutPlayback = React.useCallback(
    (preset: WorkoutPreset) => {
      if (!preset.exercises || preset.exercises.length === 0) {
        toast({
          title: t('common.error', 'Error'),
          description: t(
            'workoutPresetsManager.emptyPresetError',
            'Cannot start a workout preset with no exercises.'
          ),
          variant: 'destructive',
        });
        return;
      }
      const today = formatDateToYYYYMMDD(new Date());
      const routeState = createWorkoutPlaybackRouteState(
        preset,
        today,
        activeUserId,
        `${location.pathname}${location.search}`
      );

      navigate(`/workout-playback?date=${today}`, {
        state: routeState,
      });
    },
    [activeUserId, location.pathname, location.search, navigate, t]
  );

  const columns = React.useMemo<ColumnDef<DataTableFeatures, WorkoutPreset>[]>(
    () => [
      {
        id: 'select',
        header: ({ table }) => (
          <Checkbox
            checked={table.getIsAllPageRowsSelected()}
            onCheckedChange={(value) =>
              table.toggleAllPageRowsSelected(!!value)
            }
            aria-label={t('common.selectAll', 'Select all')}
          />
        ),
        cell: ({ row }) => (
          <Checkbox
            checked={row.getIsSelected()}
            onCheckedChange={(value) => row.toggleSelected(!!value)}
            aria-label={t('common.selectRow', 'Select row')}
            disabled={row.original.user_id !== user?.id}
          />
        ),
        enableSorting: false,
        enableHiding: false,
      },
      {
        accessorKey: 'name',
        header: t('workoutPresetsManager.name', 'Name'),
        cell: ({ row }) => {
          const preset = row.original;
          return (
            <div className="flex flex-col">
              <span className="font-semibold">{preset.name}</span>
              {preset.description && (
                <span className="text-xs text-muted-foreground truncate max-w-[200px]">
                  {preset.description}
                </span>
              )}
            </div>
          );
        },
      },
      {
        id: 'exercises',
        header: t('workoutPresetsManager.exercises', 'Exercises'),
        cell: ({ row }) => {
          const count = row.original.exercises?.length || 0;
          return (
            <Badge variant="secondary" className="font-normal">
              {count} {count === 1 ? 'exercise' : 'exercises'}
            </Badge>
          );
        },
      },
      {
        id: 'stats',
        header: t('workoutPresetsManager.stats', 'Stats'),
        cell: ({ row }) => {
          const preset = row.original;
          const totalSets =
            preset.exercises?.reduce(
              (sum, ex) => sum + (ex.sets?.length || 0),
              0
            ) ?? 0;
          const totalWeight =
            preset.exercises?.reduce((sum, ex) => {
              const vol =
                ex.sets?.reduce(
                  (s, set) => s + (set.weight || 0) * (set.reps || 0),
                  0
                ) ?? 0;
              return sum + vol;
            }, 0) ?? 0;
          return (
            <div className="flex items-center gap-4 text-xs">
              <div className="flex items-center gap-1">
                <Layers className="w-3 h-3 text-blue-500" />
                <span>
                  {t(
                    'exercises.workoutPresetsManager.sets',
                    '{{totalSets}} sets',
                    { totalSets }
                  )}
                </span>
              </div>
              <div className="flex items-center gap-1">
                <Dumbbell className="w-3 h-3 text-indigo-500" />
                <span>{formatWeight(totalWeight, weightUnit)}</span>
              </div>
            </div>
          );
        },
        meta: { hideOnMobile: true, colSpan: 2 },
      },
      {
        id: 'actions',
        header: t('common.actions', 'Actions'),
        cell: ({ row }) => {
          const preset = row.original;
          const isOwned = preset.user_id === user?.id;
          return (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" className="h-8 w-8 p-0">
                  <span className="sr-only">
                    {t('exercises.workoutPresetsManager.openMenu', 'Open menu')}
                  </span>
                  <MoreHorizontal className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>
                  {t('common.actions', 'Actions')}
                </DropdownMenuLabel>
                <DropdownMenuItem
                  onClick={() => handleStartWorkoutPlayback(preset)}
                >
                  <Play className="mr-2 h-4 w-4" />
                  {t('workoutPresetsManager.startWorkout', 'Start Workout')}
                </DropdownMenuItem>
                {adjustmentsOn &&
                  coachingSettings?.session_adjustments !== undefined &&
                  (preset.workout_format ?? 'standard') === 'standard' &&
                  preset.exercises.length > 0 && (
                    <DropdownMenuItem
                      onClick={() => setAdjusting({ preset, accepted: [] })}
                    >
                      <SlidersHorizontal className="mr-2 h-4 w-4" />
                      {t(
                        'workoutPresetsManager.adjustForToday',
                        'Adjust for today'
                      )}
                    </DropdownMenuItem>
                  )}
                <DropdownMenuItem
                  onClick={() => handleLogPresetToDiary(preset)}
                >
                  <CalendarPlus className="mr-2 h-4 w-4" />
                  {t('workoutPresetsManager.logToDiary', 'Log to Diary')}
                </DropdownMenuItem>
                {garminLinked && !isActingOnBehalf && (
                  <DropdownMenuItem
                    disabled={
                      isPushingToGarmin || preset.exercises.length === 0
                    }
                    onClick={() =>
                      pushPresetToGarmin({
                        presetId: preset.id,
                        date: todayInZone(timezone),
                      })
                    }
                  >
                    <Watch className="mr-2 h-4 w-4" />
                    {t('workoutPresetsManager.sendToGarmin', 'Send to Garmin')}
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onClick={() => handleDuplicatePreset(preset)}>
                  <CopyPlus className="mr-2 h-4 w-4" />
                  {t('workoutPresetsManager.duplicate', 'Duplicate')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={isExporting}
                  onClick={() =>
                    exportProgram({
                      kind: 'preset',
                      id: preset.id,
                      name: preset.name,
                    })
                  }
                >
                  <Share2 className="mr-2 h-4 w-4" />
                  {t('workoutPrograms.export.action', 'Share as file')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!isOwned}
                  onClick={() => {
                    setSelectedPreset(preset);
                    setIsEditDialogOpen(true);
                  }}
                >
                  <Edit className="mr-2 h-4 w-4" />
                  {t('common.edit', 'Edit')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  disabled={!isOwned}
                  className="text-destructive focus:text-destructive"
                  onClick={() => handleDeletePreset(preset.id.toString())}
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  {t('common.delete', 'Delete')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          );
        },
      },
    ],
    [
      adjustmentsOn,
      coachingSettings?.session_adjustments,
      t,
      exportProgram,
      isExporting,
      user?.id,
      weightUnit,
      timezone,
      garminLinked,
      isActingOnBehalf,
      isPushingToGarmin,
      pushPresetToGarmin,
      handleLogPresetToDiary,
      handleDuplicatePreset,
      handleDeletePreset,
      handleStartWorkoutPlayback,
    ]
  );

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
          <CardTitle className="text-xl sm:text-2xl font-bold tracking-tight">
            {t(
              'exercise.databaseManager.workoutPresetsCardTitle',
              'Workout Presets'
            )}
          </CardTitle>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size={isMobile ? 'icon' : 'default'}
              onClick={toggleEditMode}
              className={`shrink-0 ${
                isEditMode
                  ? 'bg-blue-50 border-blue-200 text-blue-600 dark:bg-blue-900/30 dark:border-blue-800 dark:text-blue-400'
                  : ''
              }`}
              title={
                isEditMode
                  ? t('common.cancel', 'Cancel')
                  : t('common.select', 'Select')
              }
            >
              {isEditMode ? (
                isMobile ? (
                  <X className="w-5 h-5" />
                ) : (
                  t('common.cancel', 'Cancel')
                )
              ) : isMobile ? (
                <CheckSquare className="w-5 h-5" />
              ) : (
                t('common.select', 'Select')
              )}
            </Button>
            <Button
              variant="outline"
              size={isMobile ? 'icon' : 'default'}
              onClick={() => setIsStartWorkoutDialogOpen(true)}
              className="shrink-0"
              title={t('workoutPresetsManager.startWorkout', 'Start Workout')}
            >
              <Play className={isMobile ? 'w-5 h-5' : 'h-4 w-4 mr-2'} />
              {!isMobile && (
                <span>
                  {t('workoutPresetsManager.startWorkout', 'Start Workout')}
                </span>
              )}
            </Button>
            {!isActingOnBehalf && (
              <Button
                ref={raceOpenerRef}
                variant="outline"
                size={isMobile ? 'icon' : 'default'}
                onClick={() => setIsRaceDialogOpen(true)}
                className="shrink-0"
                title={t('splitClock.hybridRace', 'Hybrid race')}
              >
                <Timer className={isMobile ? 'w-5 h-5' : 'h-4 w-4 mr-2'} />
                {!isMobile && (
                  <span>{t('splitClock.hybridRace', 'Hybrid race')}</span>
                )}
              </Button>
            )}
            {!isActingOnBehalf && (
              <Button
                variant="outline"
                size={isMobile ? 'icon' : 'default'}
                onClick={() => setIsImportDialogOpen(true)}
                className="shrink-0"
                title={t('workoutPrograms.import.fromFile', 'Import from file')}
              >
                <Upload className={isMobile ? 'w-5 h-5' : 'h-4 w-4 mr-2'} />
                {!isMobile && (
                  <span>
                    {t('workoutPrograms.import.fromFile', 'Import from file')}
                  </span>
                )}
              </Button>
            )}
            <Button
              onClick={() => setIsAddPresetDialogOpen(true)}
              size={isMobile ? 'icon' : 'default'}
              className="shrink-0"
              title={t('workoutPresetsManager.addPresetButton', 'Add presets')}
            >
              <Plus className={isMobile ? 'w-5 h-5' : 'h-4 w-4 mr-2'} />
              {!isMobile && (
                <span>
                  {t('workoutPresetsManager.addPresetButton', 'Add presets')}
                </span>
              )}
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {presets.length === 0 && !isLoading ? (
            <p className="text-center text-gray-400 py-10 italic">
              {t(
                'workoutPresetsManager.noPresetsFound',
                'No workout presets found.'
              )}
            </p>
          ) : (
            <DataTable
              titleColumnId="name"
              getRowId={(row) => row.id.toString()}
              onRowDoubleClick={(preset) => {
                if (preset.user_id === user?.id) {
                  setSelectedPreset(preset);
                  setIsEditDialogOpen(true);
                }
              }}
              rowSelection={rowSelection}
              onRowSelectionChange={setRowSelection}
              columns={
                isEditMode ? columns : columns.filter((c) => c.id !== 'select')
              }
              data={presets}
              isLoading={isLoading || isFetching}
              manualPagination
              pageCount={totalPages}
              pagination={{
                pageIndex: currentPage - 1,
                pageSize: itemsPerPage,
              }}
              onPaginationChange={(pageIndex, pageSize) => {
                if (pageSize !== itemsPerPage) {
                  setItemsPerPage(pageSize);
                  setCurrentPage(1);
                } else {
                  setCurrentPage(pageIndex + 1);
                }
              }}
            />
          )}
        </CardContent>
        {isRaceDialogOpen && (
          <HybridRaceDialog
            open
            onClose={() => setIsRaceDialogOpen(false)}
            returnFocusTo={raceOpenerRef}
          />
        )}
        <ImportWorkoutProgramDialog
          open={isImportDialogOpen}
          onClose={() => setIsImportDialogOpen(false)}
          onImported={() => setIsImportDialogOpen(false)}
        />
      </Card>

      <Dialog
        open={isStartWorkoutDialogOpen}
        onOpenChange={setIsStartWorkoutDialogOpen}
      >
        <DialogContent className="sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>
              {t('workoutPresetsManager.startWorkout', 'Start Workout')}
            </DialogTitle>
          </DialogHeader>
          <WorkoutPresetSelector
            onPresetSelected={handleStartWorkoutPlayback}
          />
        </DialogContent>
      </Dialog>

      <Dialog
        open={adjusting !== null}
        onOpenChange={(open) => {
          if (!open) setAdjusting(null);
        }}
      >
        {adjusting && (
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>{adjusting.preset.name}</DialogTitle>
              <DialogDescription>
                {t(
                  'workoutPresetsManager.adjustForTodayHint',
                  'Suggestions for tired muscles or a shorter workout show here. Changes apply to this workout only.'
                )}
              </DialogDescription>
            </DialogHeader>
            <SessionAdjustmentCard
              target={{ workout_preset_id: Number(adjusting.preset.id) }}
              accepted={adjusting.accepted}
              onAcceptedChange={(accepted) =>
                setAdjusting({ preset: adjusting.preset, accepted })
              }
            />
            <DialogFooter>
              <Button
                onClick={() =>
                  handleStartWorkoutPlayback(
                    adjustPreset(adjusting.preset, adjusting.accepted)
                  )
                }
              >
                <Play className="mr-2 h-4 w-4" />
                {t('workoutPresetsManager.startWorkout', 'Start Workout')}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>

      <BulkActionToolbar
        selectedCount={selectedCount}
        totalCount={editablePresetIds.length}
        allSelected={allSelected}
        onClear={() => {
          clearSelection();
          setRowSelection({});
        }}
        onDelete={() => setShowBulkDeleteDialog(true)}
        onSelectAll={(checked) => {
          if (checked) {
            selectAll(editablePresetIds);
            // Sync with table
            const newSelection: RowSelectionState = {};
            presets.forEach((p) => {
              if (p.user_id === user?.id) newSelection[p.id.toString()] = true;
            });
            setRowSelection(newSelection);
          } else {
            clearSelection();
            setRowSelection({});
          }
        }}
      />

      <BulkDeleteDialog
        isOpen={showBulkDeleteDialog}
        onOpenChange={setShowBulkDeleteDialog}
        selectedCount={selectedCount}
        entityName={t('workoutPresetsManager.presets', 'presets')}
        onConfirm={handleBulkDeleteConfirm}
      />

      <WorkoutPresetForm
        isOpen={isAddPresetDialogOpen}
        onClose={() => setIsAddPresetDialogOpen(false)}
        onSave={handleCreatePreset}
      />

      {selectedPreset && (
        <WorkoutPresetForm
          isOpen={isEditDialogOpen}
          onClose={() => {
            setIsEditDialogOpen(false);
            setSelectedPreset(null);
          }}
          onSave={(updatedData) =>
            handleUpdatePreset(selectedPreset.id.toString(), updatedData)
          }
          initialPreset={selectedPreset}
        />
      )}
    </div>
  );
};

export default WorkoutPresetsManager;
