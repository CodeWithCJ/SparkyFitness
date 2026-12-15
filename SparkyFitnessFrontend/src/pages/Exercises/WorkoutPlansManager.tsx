import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

import {
  Plus,
  Edit,
  Trash2,
  CalendarDays,
  CheckSquare,
  X,
  MoreHorizontal,
  Repeat,
  Watch,
  Share2,
  Upload,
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
import {
  useGarminLinked,
  usePushStrengthPlanToGarminMutation,
} from '@/hooks/Integrations/useGarminWorkoutPush';
import { useExportWorkoutProgramMutation } from '@/hooks/Exercises/useWorkoutPrograms';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import ImportWorkoutProgramDialog from './ImportWorkoutProgramDialog';
import { usePreferences } from '@/contexts/PreferencesContext';
import { error } from '@/utils/logging';
import type { WorkoutPlanTemplate } from '@/types/workout';
import AddWorkoutPlanDialog from './AddWorkoutPlanDialog';
import { formatDateToYYYYMMDD } from '@/lib/utils';
import {
  useCreateWorkoutPlanTemplateMutation,
  useDeleteWorkoutPlanTemplateMutation,
  useUpdateWorkoutPlanTemplateMutation,
  useWorkoutPlanTemplates,
  useActiveWorkoutPlan,
} from '@/hooks/Exercises/useWorkoutPlans';

import { useBulkSelection } from '@/hooks/useBulkSelection';
import BulkActionToolbar from '@/components/BulkActionToolbar';
import BulkDeleteDialog from '@/components/BulkDeleteDialog';
import { Checkbox } from '@/components/ui/checkbox';
import { DataTable } from '@/components/ui/DataTable';
import { ColumnDef, RowSelectionState } from '@tanstack/react-table';
import { type DataTableFeatures } from '@/components/ui/dataTableFeatures';
import { useIsMobile } from '@/hooks/use-mobile';
import { Badge } from '@/components/ui/badge';

const WorkoutPlansManager = () => {
  const { t } = useTranslation();
  const { mutate: exportProgram, isPending: isExporting } =
    useExportWorkoutProgramMutation();
  // Importing adds to the person's own library, so it is off while acting
  // on behalf of someone (the server route is owner-only).
  const { isActingOnBehalf } = useActiveUser();
  const [isImportDialogOpen, setIsImportDialogOpen] = useState(false);
  const { user } = useAuth();
  const { isActingOnBehalf } = useActiveUser();
  const garminLinked = useGarminLinked(!isActingOnBehalf);
  const { mutate: pushPlanToGarmin, isPending: isPushingToGarmin } =
    usePushStrengthPlanToGarminMutation();
  const { loggingLevel } = usePreferences();
  const isMobile = useIsMobile();

  const [isAddPlanDialogOpen, setIsAddPlanDialogOpen] = useState(false);
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [selectedPlan, setSelectedPlan] = useState<WorkoutPlanTemplate | null>(
    null
  );

  const { data: plans } = useWorkoutPlanTemplates(user?.id);
  const { data: activePlan } = useActiveWorkoutPlan(
    formatDateToYYYYMMDD(new Date()),
    user?.id
  );
  const { mutateAsync: createWorkoutPlanTemplate } =
    useCreateWorkoutPlanTemplateMutation();
  const { mutateAsync: updateWorkoutPlanTemplate } =
    useUpdateWorkoutPlanTemplateMutation();
  const { mutateAsync: deleteWorkoutPlanTemplate } =
    useDeleteWorkoutPlanTemplateMutation();

  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});

  const selectedIdsFromTable = React.useMemo(() => {
    const selected = new Set<string>();
    Object.keys(rowSelection).forEach((index) => {
      const plan = plans?.[parseInt(index)];
      if (plan) selected.add(plan.id);
    });
    return selected;
  }, [rowSelection, plans]);

  const {
    selectedIds,
    selectAll,
    clearSelection,
    selectedCount,
    isEditMode,
    toggleEditMode,
  } = useBulkSelection(selectedIdsFromTable);

  const [showBulkDeleteDialog, setShowBulkDeleteDialog] = useState(false);

  const editablePlanIds = (plans || []).map((p) => p.id);

  const allSelected =
    editablePlanIds.length > 0 && selectedCount === editablePlanIds.length;

  const handleBulkDeleteConfirm = async () => {
    try {
      await Promise.all(
        Array.from(selectedIds).map((id) => deleteWorkoutPlanTemplate(id))
      );
    } catch (err) {
      // Error handling is handled by mutation
    } finally {
      clearSelection();
      setRowSelection({});
      setShowBulkDeleteDialog(false);
    }
  };

  const handleCreatePlan = async (
    newPlanData: Omit<
      WorkoutPlanTemplate,
      'id' | 'user_id' | 'created_at' | 'updated_at'
    >
  ) => {
    if (!user?.id) return;
    try {
      await createWorkoutPlanTemplate({ userId: user.id, data: newPlanData });
      setIsAddPlanDialogOpen(false);
    } catch (err) {
      error(loggingLevel, 'Error creating workout plan:', err);
    }
  };

  // The plan save commits even when the diary refresh after it fails;
  // surface that state instead of showing a plain success.
  const showRegenerationFailedToast = React.useCallback(() => {
    toast({
      title: t('common.error'),
      description: t(
        'workoutPlansManager.regenerationFailed',
        'Saved, but refreshing the diary failed. Please try again.'
      ),
      variant: 'destructive',
    });
  }, [t]);

  const handleUpdatePlan = async (
    planId: string,
    updatedPlanData: Partial<WorkoutPlanTemplate>
  ) => {
    if (!user?.id) return;
    try {
      const result = await updateWorkoutPlanTemplate({
        id: planId,
        data: updatedPlanData,
      });
      if (result?.regeneration_failed) {
        showRegenerationFailedToast();
      }
      setIsEditDialogOpen(false);
      setSelectedPlan(null);
    } catch (err) {
      error(loggingLevel, 'Error updating workout plan:', err);
    }
  };

  const handleDeletePlan = React.useCallback(
    async (planId: string) => {
      if (!user?.id) return;
      try {
        await deleteWorkoutPlanTemplate(planId);
      } catch (err) {
        error(loggingLevel, 'Error deleting workout plan:', err);
      }
    },
    [user?.id, deleteWorkoutPlanTemplate, loggingLevel]
  );

  const handleTogglePlanActive = React.useCallback(
    async (planId: string, isActive: boolean) => {
      if (!user?.id) return;
      try {
        const planToUpdate = plans?.find((p) => p.id === planId);
        if (!planToUpdate) {
          toast({
            title: t('common.error'),
            description: t(
              'workoutPlansManager.updateStatusError',
              'Could not find the plan to update.'
            ),
            variant: 'destructive',
          });
          return;
        }
        const result = await updateWorkoutPlanTemplate({
          id: planId,
          data: { ...planToUpdate, is_active: isActive },
        });
        if (result?.regeneration_failed) {
          showRegenerationFailedToast();
        }
      } catch (err) {
        error(loggingLevel, 'Error toggling workout plan active status:', err);
      }
    },
    [
      user?.id,
      plans,
      t,
      updateWorkoutPlanTemplate,
      showRegenerationFailedToast,
      loggingLevel,
    ]
  );

  const columns = React.useMemo<
    ColumnDef<DataTableFeatures, WorkoutPlanTemplate>[]
  >(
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
          />
        ),
        enableSorting: false,
        enableHiding: false,
      },
      {
        accessorKey: 'plan_name',
        header: t('workoutPlansManager.planName', 'Plan Name'),
        cell: ({ row }) => {
          const plan = row.original;
          return (
            <div className="flex flex-col">
              <span className="font-semibold">{plan.plan_name}</span>
              {plan.description && (
                <span className="text-xs text-muted-foreground truncate max-w-[200px]">
                  {plan.description}
                </span>
              )}
            </div>
          );
        },
      },
      {
        accessorKey: 'schedule_type',
        header: t('workoutPlansManager.scheduleType', 'Mode'),
        cell: ({ row }) => {
          const plan = row.original;
          const isSequential = plan.schedule_type === 'sequential';
          return (
            <Badge
              variant="outline"
              className="font-normal text-[10px] gap-1 py-0.5"
            >
              {isSequential ? (
                <>
                  <Repeat className="h-2.5 w-2.5 text-primary" />
                  {t('workoutPlansManager.sequentialMode', 'Sequential')}
                </>
              ) : (
                <>
                  <CalendarDays className="h-2.5 w-2.5 text-muted-foreground" />
                  {plan.entry_mode === 'prompt'
                    ? t(
                        'workoutPlansManager.weeklyPromptMode',
                        'Weekly (Prompt)'
                      )
                    : t(
                        'workoutPlansManager.weeklyPrefillMode',
                        'Weekly (Pre-fill)'
                      )}
                </>
              )}
            </Badge>
          );
        },
      },
      {
        accessorKey: 'is_active',
        header: t('workoutPlansManager.status', 'Status'),
        cell: ({ row }) => {
          const plan = row.original;
          return (
            <Badge
              variant={plan.is_active ? 'default' : 'secondary'}
              className="font-normal text-[10px] cursor-pointer hover:opacity-80 transition-opacity"
              onClick={(e) => {
                e.stopPropagation();
                handleTogglePlanActive(plan.id, !plan.is_active);
              }}
            >
              {plan.is_active
                ? t('workoutPlansManager.activeStatus')
                : t('workoutPlansManager.inactiveStatus')}
            </Badge>
          );
        },
      },
      {
        id: 'dates',
        header: t('workoutPlansManager.duration', 'Duration'),
        cell: ({ row }) => {
          const plan = row.original;
          return (
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <CalendarDays className="h-3 w-3" />
              <span>{new Date(plan.start_date!).toLocaleDateString()}</span>
              <span>-</span>
              <span>
                {plan.end_date
                  ? new Date(plan.end_date).toLocaleDateString()
                  : t('workoutPlansManager.ongoingStatus', 'Ongoing')}
              </span>
            </div>
          );
        },
        meta: { colSpan: 2 },
      },
      {
        id: 'actions',
        header: t('common.actions', 'Actions'),
        cell: ({ row }) => {
          const plan = row.original;
          return (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" className="h-8 w-8 p-0">
                  <span className="sr-only">
                    {t('exercises.workoutPlansManager.openMenu', 'Open menu')}
                  </span>
                  <MoreHorizontal className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>
                  {t('common.actions', 'Actions')}
                </DropdownMenuLabel>
                <DropdownMenuItem
                  onClick={() => {
                    setSelectedPlan(plan);
                    setIsEditDialogOpen(true);
                  }}
                >
                  <Edit className="mr-2 h-4 w-4" />
                  {t('common.edit', 'Edit')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() =>
                    handleTogglePlanActive(plan.id, !plan.is_active)
                  }
                >
                  {plan.is_active ? (
                    <>
                      <X className="mr-2 h-4 w-4" />
                      {t('workoutPlansManager.deactivate', 'Deactivate')}
                    </>
                  ) : (
                    <>
                      <CheckSquare className="mr-2 h-4 w-4" />
                      {t('workoutPlansManager.activate', 'Activate')}
                    </>
                  )}
                </DropdownMenuItem>
                {garminLinked &&
                  !isActingOnBehalf &&
                  plan.schedule_type === 'weekly' && (
                    <DropdownMenuItem
                      disabled={isPushingToGarmin}
                      onClick={() => pushPlanToGarmin({ planId: plan.id })}
                    >
                      <Watch className="mr-2 h-4 w-4" />
                      {t(
                        'workoutPlansManager.sendToGarmin',
                        'Send next 4 weeks to Garmin'
                      )}
                    </DropdownMenuItem>
                  )}
                <DropdownMenuItem
                  disabled={isExporting}
                  onClick={() =>
                    exportProgram({
                      kind: 'plan',
                      id: plan.id,
                      name: plan.plan_name,
                    })
                  }
                >
                  <Share2 className="mr-2 h-4 w-4" />
                  {t('workoutPrograms.export.action', 'Share as file')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-destructive focus:text-destructive"
                  onClick={() => handleDeletePlan(plan.id)}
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
      t,
      handleTogglePlanActive,
      handleDeletePlan,
      exportProgram,
      isExporting,
      garminLinked,
      isActingOnBehalf,
      isPushingToGarmin,
      pushPlanToGarmin,
    ]
  );

  if (!plans) return null;

  return (
    <div className="space-y-6">
      {activePlan && activePlan.next_assignment && (
        <div className="p-4 rounded-xl border border-primary/30 bg-primary/5 flex items-center justify-between shadow-xs">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Badge variant="default" className="text-xs font-semibold gap-1">
                {activePlan.schedule_type === 'sequential' ? (
                  <>
                    <Repeat className="h-3 w-3" />
                    {t(
                      'workoutPlansManager.upNextBadge',
                      'Up Next in Sequence'
                    )}
                  </>
                ) : (
                  <>
                    <CalendarDays className="h-3 w-3" />
                    {t(
                      'workoutPlansManager.scheduledTodayBadge',
                      'Scheduled Today'
                    )}
                  </>
                )}
              </Badge>
              <span className="font-semibold text-sm">
                {activePlan.sequence_position?.session_name ||
                  activePlan.next_assignment.session_name ||
                  activePlan.next_assignment.workout_preset_name ||
                  activePlan.next_assignment.exercise_name ||
                  t('workoutPlansManager.scheduledWorkout', 'Workout Session')}
              </span>
              {activePlan.sequence_position && (
                <span className="text-xs text-muted-foreground font-medium">
                  {t(
                    'workoutPlansManager.currentOfTotal',
                    '({{current}} of {{total}})',
                    {
                      current: activePlan.sequence_position.current,
                      total: activePlan.sequence_position.total,
                    }
                  )}
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              {t(
                'workoutPlansManager.activePlanLabel',
                'Active plan: {{name}}',
                { name: activePlan.plan_name }
              )}
            </p>
          </div>
        </div>
      )}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-4">
          <CardTitle className="text-xl sm:text-2xl font-bold tracking-tight">
            {t(
              'exercise.databaseManager.workoutPlansCardTitle',
              'Workout Plans'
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
              onClick={() => setIsAddPlanDialogOpen(true)}
              size={isMobile ? 'icon' : 'default'}
              className="shrink-0"
              title={t('workoutPlansManager.addPlanButton', 'Add Plan')}
            >
              <Plus className={isMobile ? 'h-5 w-5' : 'h-4 w-4 mr-2'} />
              {!isMobile && (
                <span>
                  {t('workoutPlansManager.addPlanButton', 'Add Plan')}
                </span>
              )}
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {plans.length === 0 ? (
            <p className="text-center text-gray-400 py-10 italic">
              {t(
                'workoutPlansManager.noPlansFound',
                'No workout plans found. Create one to get started!'
              )}
            </p>
          ) : (
            <DataTable
              titleColumnId="plan_name"
              onRowDoubleClick={(plan) => {
                setSelectedPlan(plan);
                setIsEditDialogOpen(true);
              }}
              rowSelection={rowSelection}
              onRowSelectionChange={setRowSelection}
              columns={
                isEditMode ? columns : columns.filter((c) => c.id !== 'select')
              }
              data={plans}
            />
          )}
        </CardContent>
        <ImportWorkoutProgramDialog
          open={isImportDialogOpen}
          onClose={() => setIsImportDialogOpen(false)}
          onImported={() => setIsImportDialogOpen(false)}
        />
      </Card>

      <BulkActionToolbar
        selectedCount={selectedCount}
        totalCount={editablePlanIds.length}
        allSelected={allSelected}
        onClear={() => {
          clearSelection();
          setRowSelection({});
        }}
        onDelete={() => setShowBulkDeleteDialog(true)}
        onSelectAll={(checked) => {
          if (checked) {
            selectAll(editablePlanIds);
            const newSelection: RowSelectionState = {};
            plans.forEach((_, index) => {
              newSelection[index] = true;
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
        entityName={t('workoutPlansManager.plans', 'plans')}
        onConfirm={handleBulkDeleteConfirm}
      />

      <AddWorkoutPlanDialog
        key={`add-${isAddPlanDialogOpen ? 'open' : 'closed'}`}
        isOpen={isAddPlanDialogOpen}
        onClose={() => setIsAddPlanDialogOpen(false)}
        onSave={handleCreatePlan}
        initialData={null}
      />

      <AddWorkoutPlanDialog
        key={`edit-${selectedPlan?.id ?? (isEditDialogOpen ? 'open' : 'closed')}`}
        isOpen={isEditDialogOpen}
        onClose={() => {
          setIsEditDialogOpen(false);
          setSelectedPlan(null);
        }}
        onSave={handleCreatePlan}
        initialData={selectedPlan}
        onUpdate={handleUpdatePlan}
      />
    </div>
  );
};

export default WorkoutPlansManager;
