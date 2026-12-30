import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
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
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogDescription,
} from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { TimeInput } from '@/components/ui/TimeInput';
import { Plus, Trash2, Edit, Eye, X } from 'lucide-react';
import { useAuth } from '@/hooks/useAuth';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useWebFeatures } from '@/hooks/Settings/useWebFeatures';
import { toast } from '@/hooks/use-toast';
import { ROUTINE_UNIT, routineSummary, todayInZone } from '@workspace/shared';
import { weekdayLabel } from '@/utils/runPrograms';
import { formatTimeOfDayString } from '@/utils/timeFormatters';
import {
  useAddCategoryMutation,
  useCustomCategories,
  useDeleteCategoryMutation,
  useUpdateCategoryMutation,
} from '@/hooks/Settings/useCustomCategories';
import {
  CreateCustomCategoriesRequest,
  CustomCategoriesResponse,
  CustomCategoryDeleteMode,
} from '@workspace/shared';

const MAX_ROUTINE_REMINDERS = 3;

type RoutineScheduleType = 'daily' | 'specific_days' | 'every_n_days';

interface RoutineDraft {
  is_routine: boolean;
  routine_group: string;
  notes: string;
  schedule_type: RoutineScheduleType;
  schedule_days_of_week: number[];
  schedule_interval_days: string;
  schedule_start_date: string;
  reminder_times: string[];
}

function routineDraftFromCategory(
  category: Partial<CustomCategoriesResponse> | null,
  today: string
): RoutineDraft {
  const scheduleType = category?.schedule_type;
  return {
    is_routine: category?.is_routine === true,
    routine_group: category?.routine_group ?? '',
    notes: category?.notes ?? '',
    schedule_type:
      scheduleType === 'specific_days' || scheduleType === 'every_n_days'
        ? scheduleType
        : 'daily',
    schedule_days_of_week: category?.schedule_days_of_week ?? [],
    schedule_interval_days:
      category?.schedule_interval_days != null
        ? String(category.schedule_interval_days)
        : '',
    schedule_start_date: category?.schedule_start_date ?? today,
    reminder_times: category?.reminder_times ?? [],
  };
}

function routinePayloadFromDraft(
  draft: RoutineDraft,
  dataType?: string | null
) {
  if (dataType !== 'boolean' || !draft.is_routine) {
    return { is_routine: false };
  }
  const reminderTimes = draft.reminder_times
    .map((time) => time.trim())
    .filter((time) => time !== '')
    .slice(0, MAX_ROUTINE_REMINDERS);
  return {
    is_routine: true,
    routine_group: draft.routine_group.trim() || null,
    notes: draft.notes.trim() || null,
    schedule_type: draft.schedule_type,
    schedule_days_of_week:
      draft.schedule_type === 'specific_days'
        ? draft.schedule_days_of_week
        : null,
    schedule_interval_days:
      draft.schedule_type === 'every_n_days' && draft.schedule_interval_days
        ? Number(draft.schedule_interval_days)
        : null,
    schedule_start_date:
      draft.schedule_type === 'every_n_days' && draft.schedule_start_date
        ? draft.schedule_start_date
        : null,
    reminder_times: reminderTimes.length > 0 ? reminderTimes : null,
  };
}

interface RoutineFieldsEditorProps {
  idPrefix: string;
  draft: RoutineDraft;
  onChange: (next: RoutineDraft) => void;
  groups: string[];
}

function RoutineFieldsEditor({
  idPrefix,
  draft,
  onChange,
  groups,
}: RoutineFieldsEditorProps) {
  const { t, i18n } = useTranslation();
  const { firstDayOfWeek, timezone } = usePreferences();
  const weekOrder = Array.from(
    { length: 7 },
    (_, index) => ((firstDayOfWeek ?? 0) + index) % 7
  );

  const toggleDay = (day: number) => {
    const selected = draft.schedule_days_of_week.includes(day)
      ? draft.schedule_days_of_week.filter((d) => d !== day)
      : [...draft.schedule_days_of_week, day].sort((a, b) => a - b);
    onChange({ ...draft, schedule_days_of_week: selected });
  };

  const setReminder = (index: number, value: string) => {
    const next = [...draft.reminder_times];
    next[index] = value;
    onChange({ ...draft, reminder_times: next });
  };

  return (
    <div className="space-y-3 rounded-md border p-3">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={`${idPrefix}-is-routine`}>
          {t(
            'customCategoryManager.routine.showAsRoutine',
            'Show as a routine'
          )}
        </Label>
        <Switch
          id={`${idPrefix}-is-routine`}
          checked={draft.is_routine}
          onCheckedChange={(checked) =>
            onChange({ ...draft, is_routine: checked })
          }
        />
      </div>
      {draft.is_routine && (
        <div className="space-y-3">
          <div>
            <Label htmlFor={`${idPrefix}-routine-group`}>
              {t('customCategoryManager.routine.group', 'Group (optional)')}
            </Label>
            <Input
              id={`${idPrefix}-routine-group`}
              list={`${idPrefix}-routine-groups`}
              value={draft.routine_group}
              maxLength={40}
              placeholder={t(
                'customCategoryManager.routine.groupPlaceholder',
                'e.g. Care'
              )}
              onChange={(e) =>
                onChange({
                  ...draft,
                  routine_group: e.target.value.slice(0, 40),
                })
              }
            />
            <datalist id={`${idPrefix}-routine-groups`}>
              {groups.map((group) => (
                <option key={group} value={group} />
              ))}
            </datalist>
          </div>
          <div>
            <Label htmlFor={`${idPrefix}-routine-notes`}>
              {t('customCategoryManager.routine.notes', 'Notes (optional)')}
            </Label>
            <Textarea
              id={`${idPrefix}-routine-notes`}
              value={draft.notes}
              maxLength={500}
              rows={2}
              onChange={(e) =>
                onChange({ ...draft, notes: e.target.value.slice(0, 500) })
              }
            />
          </div>
          <div>
            <Label htmlFor={`${idPrefix}-routine-schedule`}>
              {t('customCategoryManager.routine.schedule', 'Schedule')}
            </Label>
            <Select
              value={draft.schedule_type}
              onValueChange={(value) => {
                const scheduleType = value as RoutineScheduleType;
                onChange({
                  ...draft,
                  schedule_type: scheduleType,
                  schedule_days_of_week:
                    scheduleType === 'specific_days' &&
                    draft.schedule_days_of_week.length === 0
                      ? [0, 1, 2, 3, 4, 5, 6]
                      : draft.schedule_days_of_week,
                  schedule_interval_days:
                    scheduleType === 'every_n_days' &&
                    draft.schedule_interval_days === ''
                      ? '3'
                      : draft.schedule_interval_days,
                  schedule_start_date:
                    scheduleType === 'every_n_days' &&
                    draft.schedule_start_date === ''
                      ? todayInZone(timezone)
                      : draft.schedule_start_date,
                });
              }}
            >
              <SelectTrigger id={`${idPrefix}-routine-schedule`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="daily">
                  {t('customCategoryManager.routine.everyDay', 'Every day')}
                </SelectItem>
                <SelectItem value="specific_days">
                  {t(
                    'customCategoryManager.routine.specificDays',
                    'Specific days'
                  )}
                </SelectItem>
                <SelectItem value="every_n_days">
                  {t(
                    'customCategoryManager.routine.everyNDays',
                    'Every N days'
                  )}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          {draft.schedule_type === 'specific_days' && (
            <div className="flex flex-wrap gap-1.5">
              {weekOrder.map((day) => {
                const selected = draft.schedule_days_of_week.includes(day);
                return (
                  <Button
                    key={day}
                    type="button"
                    size="sm"
                    variant={selected ? 'default' : 'outline'}
                    aria-pressed={selected}
                    className="h-8 min-w-10 px-2 text-xs"
                    onClick={() => toggleDay(day)}
                  >
                    {weekdayLabel(day, i18n.language || 'en')}
                  </Button>
                );
              })}
            </div>
          )}
          {draft.schedule_type === 'every_n_days' && (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label htmlFor={`${idPrefix}-routine-interval`}>
                  {t(
                    'customCategoryManager.routine.intervalDays',
                    'Every N days'
                  )}
                </Label>
                <Input
                  id={`${idPrefix}-routine-interval`}
                  type="number"
                  min={1}
                  max={365}
                  value={draft.schedule_interval_days}
                  onChange={(e) =>
                    onChange({
                      ...draft,
                      schedule_interval_days: e.target.value,
                    })
                  }
                />
              </div>
              <div>
                <Label htmlFor={`${idPrefix}-routine-start`}>
                  {t('customCategoryManager.routine.startDate', 'Start date')}
                </Label>
                <Input
                  id={`${idPrefix}-routine-start`}
                  type="date"
                  value={draft.schedule_start_date}
                  onChange={(e) =>
                    onChange({
                      ...draft,
                      schedule_start_date: e.target.value,
                    })
                  }
                />
              </div>
            </div>
          )}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label>
                {t(
                  'customCategoryManager.routine.reminderTimes',
                  'Reminder times'
                )}
              </Label>
              {draft.reminder_times.length < MAX_ROUTINE_REMINDERS && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() =>
                    onChange({
                      ...draft,
                      reminder_times: [...draft.reminder_times, '08:00'],
                    })
                  }
                >
                  <Plus className="mr-1 h-3 w-3" />
                  {t('customCategoryManager.routine.addReminder', 'Add time')}
                </Button>
              )}
            </div>
            {draft.reminder_times.map((time, index) => (
              <div key={index} className="flex items-center gap-2">
                <TimeInput
                  aria-label={t(
                    'customCategoryManager.routine.reminderTimeLabel',
                    'Reminder time {{number}}',
                    { number: index + 1 }
                  )}
                  value={time}
                  onChange={(value) => setReminder(index, value)}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={t(
                    'customCategoryManager.routine.removeReminder',
                    'Remove reminder time'
                  )}
                  onClick={() =>
                    onChange({
                      ...draft,
                      reminder_times: draft.reminder_times.filter(
                        (_, i) => i !== index
                      ),
                    })
                  }
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
            ))}
            <p className="text-xs text-muted-foreground">
              {t(
                'customCategoryManager.routine.reminderHint',
                'Reminders are sent by the mobile app.'
              )}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

const COMMON_UNITS = [
  { unit: 'kcal', icon: '🔥' },
  { unit: 'mmHg', icon: '🩸' },
  { unit: 'bpm', icon: '❤️' },
  { unit: 'g', icon: '⚖️' },
  { unit: 'km', icon: '🏃' },
  { unit: 'miles', icon: '🏁' },
  { unit: '%', icon: '📊' },
  { unit: '°C', icon: '🌡️' },
  { unit: '°F', icon: '🌡️' },
];

const CustomCategoryManager = () => {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const { timezone, timeFormat } = usePreferences();
  const { isShown } = useWebFeatures();
  const routinesShown = isShown('routines');
  const today = todayInZone(timezone);
  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false);
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const { data: categories = [] } = useCustomCategories(user?.activeUserId);
  const { mutateAsync: addCategory } = useAddCategoryMutation(
    user?.activeUserId
  );
  const { mutateAsync: updateCategory, isPending: isUpdating } =
    useUpdateCategoryMutation(user?.activeUserId);
  const { mutateAsync: deleteCategory, isPending: isDeleting } =
    useDeleteCategoryMutation(user?.activeUserId);
  const activeCategories = categories.filter(
    (category) => !category.is_archived
  );
  const hiddenCategories = categories.filter(
    (category) => category.is_archived
  );
  const [removal, setRemoval] = useState<{
    category: CustomCategoriesResponse;
    permanent: boolean;
  } | null>(null);
  const removalName = removal?.category.display_name || removal?.category.name;
  const [editingCategory, setEditingCategory] =
    useState<CustomCategoriesResponse | null>(null);
  const [newCategory, setNewCategory] = useState<CreateCustomCategoriesRequest>(
    {
      name: '',
      display_name: '',
      measurement_type: '',
      frequency: 'Daily',
      data_type: 'numeric',
    }
  );
  const [newRoutine, setNewRoutine] = useState<RoutineDraft>(() =>
    routineDraftFromCategory(null, today)
  );
  const [editRoutine, setEditRoutine] = useState<RoutineDraft>(() =>
    routineDraftFromCategory(null, today)
  );
  // `?add=routine` (the routine setup links) opens the usual Add dialog with
  // Yes / No and Show as a routine already chosen.
  const [searchParams, setSearchParams] = useSearchParams();
  const addingRoutine = routinesShown && searchParams.get('add') === 'routine';
  const [routinePreset, setRoutinePreset] = useState(false);
  if (addingRoutine !== routinePreset) {
    setRoutinePreset(addingRoutine);
    setNewCategory((current) => ({
      ...current,
      measurement_type: addingRoutine ? ROUTINE_UNIT : '',
      data_type: addingRoutine ? 'boolean' : 'numeric',
    }));
    setNewRoutine((current) => ({ ...current, is_routine: addingRoutine }));
  }
  const setAddDialogOpen = (open: boolean) => {
    setIsAddDialogOpen(open);
    if (!open && searchParams.has('add')) {
      const next = new URLSearchParams(searchParams);
      next.delete('add');
      setSearchParams(next, { replace: true });
    }
  };
  const routineGroups = Array.from(
    new Set(
      categories
        .filter((category) => category.is_routine && category.routine_group)
        .map((category) => category.routine_group as string)
    )
  ).sort((a, b) => a.localeCompare(b));

  const categoryRoutineSummary = (
    category: CustomCategoriesResponse
  ): string | null => {
    if (!routinesShown) return null;
    return routineSummary(category, {
      routine: t('customCategoryManager.routine.badge', 'Routine'),
      everyDay: t('customCategoryManager.routine.everyDay', 'Every day'),
      specificDays: t(
        'customCategoryManager.routine.specificDays',
        'Specific days'
      ),
      everyNDays: (days) =>
        t(
          'customCategoryManager.routine.everyNDaysCount',
          'Every {{days}} days',
          { days }
        ),
      reminders: (times) =>
        t(
          'customCategoryManager.routine.remindersValue',
          'Reminder times: {{times}}',
          { times: times.join(', ') }
        ),
      weekday: (day) => weekdayLabel(day, i18n.language || 'en'),
      formatTime: (time) => formatTimeOfDayString(time, timeFormat),
    });
  };

  const handleAddCategory = async () => {
    if (
      !user ||
      !newCategory.name?.trim() ||
      !newCategory.measurement_type?.trim()
    ) {
      toast({
        title: t('common.errorOccurred', 'Error'),
        description: t(
          'customCategoryManager.fillAllFieldsError',
          'Please fill in all fields'
        ),
        variant: 'destructive',
      });
      return;
    }

    try {
      await addCategory({
        user_id: user.id,
        name: newCategory.name.trim(),
        display_name: newCategory.display_name?.trim() || undefined,
        measurement_type: newCategory.measurement_type.trim(),
        frequency: newCategory.frequency,
        data_type: newCategory.data_type,
        ...(routinesShown
          ? routinePayloadFromDraft(newRoutine, newCategory.data_type)
          : {}),
      }); // Pass loggingLevel
      setNewCategory({
        name: '',
        display_name: '',
        measurement_type: '',
        frequency: 'Daily',
        data_type: 'numeric',
      });
      setNewRoutine(routineDraftFromCategory(null, today));
      setAddDialogOpen(false);
    } catch (error) {
      console.error('Error adding custom category:', error);
    }
  };

  const handleEditCategory = async () => {
    if (
      !user ||
      !editingCategory ||
      !editingCategory.name.trim() ||
      !editingCategory.measurement_type.trim()
    ) {
      toast({
        title: t('common.errorOccurred', 'Error'),
        description: t(
          'customCategoryManager.fillAllFieldsError',
          'Please fill in all fields'
        ),
        variant: 'destructive',
      });
      return;
    }

    try {
      await updateCategory({
        categoryId: editingCategory.id,
        categoryData: {
          name: editingCategory.name.trim(),
          display_name: editingCategory.display_name?.trim() || undefined,
          measurement_type: editingCategory.measurement_type.trim(),
          frequency: editingCategory.frequency,
          data_type: editingCategory.data_type,
          ...(routinesShown
            ? routinePayloadFromDraft(editRoutine, editingCategory.data_type)
            : {}),
        },
      });
      setEditingCategory(null);
      setIsEditDialogOpen(false);
    } catch (error) {
      console.error('Error updating custom category:', error);
    }
  };

  const handleDeleteCategory = async (mode: CustomCategoryDeleteMode) => {
    if (!removal) return;
    const categoryId = removal.category.id;
    const idToDelete = String(categoryId || ''); // Ensure it's a string here, fallback to empty
    if (!idToDelete || idToDelete === 'undefined' || idToDelete === 'null') {
      console.error(
        'Attempted to delete a category with an invalid ID:',
        idToDelete
      );
      toast({
        title: t('common.errorOccurred', 'Error'),
        description: t(
          'customCategoryManager.invalidIdError',
          'Cannot delete category: Invalid ID.'
        ),
        variant: 'destructive',
      });
      return;
    }

    if (!user || !user.id) {
      console.error('User or User ID is missing for delete operation.');
      toast({
        title: t('common.errorOccurred', 'Error'),
        description: t(
          'customCategoryManager.userNotAuthenticatedError',
          'Cannot delete category: User not authenticated.'
        ),
        variant: 'destructive',
      });
      return;
    }

    try {
      await deleteCategory({ categoryId: idToDelete, mode });
      setRemoval(null);
    } catch (error) {
      console.error('Error deleting custom category:', error);
    }
  };

  const openEditDialog = (category: CustomCategoriesResponse) => {
    setEditingCategory({ ...category, id: String(category.id || '') }); // Ensure ID is string, fallback to empty
    setEditRoutine(routineDraftFromCategory(category, today));
    setIsEditDialogOpen(true);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-end">
        <Dialog
          open={isAddDialogOpen || addingRoutine}
          onOpenChange={setAddDialogOpen}
        >
          <DialogTrigger asChild>
            <Button size="sm">
              <Plus className="w-4 h-4 mr-2" />
              {t('customCategoryManager.addCategoryButton', 'Add Category')}
            </Button>
          </DialogTrigger>
          <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>
                {t(
                  'customCategoryManager.addCategoryDialogTitle',
                  'Add Custom Category'
                )}
              </DialogTitle>
              <DialogDescription>
                {t(
                  'customCategoryManager.addCategoryDialogDescription',
                  'Fill in the details for your new custom measurement category.'
                )}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div>
                <Label htmlFor="name">
                  {t(
                    'customCategoryManager.nameLabel',
                    'Name (max 50 characters)'
                  )}
                </Label>
                <Input
                  id="name"
                  value={newCategory.name}
                  onChange={(e) =>
                    setNewCategory({
                      ...newCategory,
                      name: e.target.value.slice(0, 50),
                    })
                  }
                  placeholder={t(
                    'customCategoryManager.namePlaceholder',
                    'e.g., Blood Sugar'
                  )}
                  maxLength={50}
                />
                <p className="text-xs text-gray-500 mt-1">
                  {t(
                    'customCategoryManager.nameHelp',
                    'Internal identifier used for syncing'
                  )}
                </p>
              </div>
              <div>
                <Label htmlFor="display_name">
                  {t(
                    'customCategoryManager.displayNameLabel',
                    'Display Name (optional, max 100 characters)'
                  )}
                </Label>
                <Input
                  id="display_name"
                  value={newCategory.display_name ?? ''}
                  onChange={(e) =>
                    setNewCategory({
                      ...newCategory,
                      display_name: e.target.value.slice(0, 100),
                    })
                  }
                  placeholder={t(
                    'customCategoryManager.displayNamePlaceholder',
                    'e.g., Morning Blood Sugar Level'
                  )}
                  maxLength={100}
                />
                <p className="text-xs text-gray-500 mt-1">
                  {t(
                    'customCategoryManager.displayNameHelp',
                    'Optional custom name shown in the app'
                  )}
                </p>
              </div>
              <div>
                <Label htmlFor="measurement_type">
                  {t(
                    'customCategoryManager.measurementTypeLabel',
                    'Measurement Type (max 50 characters)'
                  )}
                </Label>
                <Input
                  id="measurement_type"
                  value={newCategory.measurement_type}
                  onChange={(e) =>
                    setNewCategory({
                      ...newCategory,
                      measurement_type: e.target.value.slice(0, 50),
                    })
                  }
                  placeholder={t(
                    'customCategoryManager.measurementTypePlaceholder',
                    'e.g., mg/dL'
                  )}
                  maxLength={50}
                />
                <div className="flex flex-wrap gap-2 mt-2">
                  {COMMON_UNITS.map(({ unit, icon }) => (
                    <Button
                      key={unit}
                      variant="outline"
                      size="sm"
                      className="text-[10px] h-7 px-2"
                      onClick={() =>
                        setNewCategory({
                          ...newCategory,
                          measurement_type: unit,
                        })
                      }
                    >
                      {icon} {unit}
                    </Button>
                  ))}
                </div>
                <p className="text-[10px] text-muted-foreground mt-2 italic">
                  {t(
                    'customCategoryManager.usingStandardUnitsLikeKcal',
                    '💡 Using standard units (like kcal, mmHg, BPM) automatically optimizes chart precision.'
                  )}
                </p>
              </div>
              <div>
                <Label htmlFor="data_type">
                  {t('customCategoryManager.dataTypeLabel', 'Data Type')}
                </Label>
                <Select
                  value={newCategory.data_type ?? ''}
                  onValueChange={(value) =>
                    setNewCategory({ ...newCategory, data_type: value })
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="numeric">
                      {t('customCategoryManager.numericDataType', 'Numeric')}
                    </SelectItem>
                    <SelectItem value="text">
                      {t('customCategoryManager.textDataType', 'Text')}
                    </SelectItem>
                    <SelectItem value="boolean">
                      {t('customCategoryManager.booleanDataType', 'Yes / No')}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {routinesShown && newCategory.data_type === 'boolean' && (
                <RoutineFieldsEditor
                  idPrefix="new"
                  draft={newRoutine}
                  onChange={setNewRoutine}
                  groups={routineGroups}
                />
              )}
              <div>
                <Label htmlFor="frequency">
                  {t('customCategoryManager.frequencyLabel', 'Frequency')}
                </Label>
                <Select
                  value={newCategory.frequency}
                  onValueChange={(value) =>
                    setNewCategory({ ...newCategory, frequency: value })
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="All">
                      {t(
                        'customCategoryManager.frequencyAll',
                        'All (unlimited entries)'
                      )}
                    </SelectItem>
                    <SelectItem value="Daily">
                      {t(
                        'customCategoryManager.frequencyDaily',
                        'Daily (one per day)'
                      )}
                    </SelectItem>
                    <SelectItem value="Hourly">
                      {t(
                        'customCategoryManager.frequencyHourly',
                        'Hourly (one per hour)'
                      )}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <Button onClick={handleAddCategory} className="w-full">
                {t('customCategoryManager.addCategoryAction', 'Add Category')}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>
      {categories.length === 0 ? (
        <p className="text-gray-500 text-center py-4">
          {t(
            'customCategoryManager.noCustomCategories',
            'No custom categories yet. Add one to get started!'
          )}
        </p>
      ) : (
        <div className="space-y-2">
          {activeCategories.map((category, index) => (
            <div
              key={category.id || `UNDEFINED_ID-${index}`}
              className="flex items-center justify-between p-3 border rounded"
            >
              <div>
                <div className="font-medium">
                  {category.display_name || category.name}
                </div>
                {category.display_name && (
                  <div className="text-xs text-gray-400">({category.name})</div>
                )}
                <div className="text-sm text-gray-500">
                  {category.measurement_type} • {category.frequency} •{' '}
                  <span>{category.data_type}</span>
                </div>
                {categoryRoutineSummary(category) ? (
                  <div className="text-sm text-gray-600">
                    {categoryRoutineSummary(category)}
                  </div>
                ) : null}
              </div>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={t(
                    'customCategoryManager.editCategoryButton',
                    'Edit'
                  )}
                  onClick={() => openEditDialog(category)}
                >
                  <Edit className="w-4 h-4" />
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={t(
                    'customCategoryManager.deleteCategoryButton',
                    'Delete'
                  )}
                  onClick={() => setRemoval({ category, permanent: false })}
                >
                  <Trash2 className="w-4 h-4" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {hiddenCategories.length > 0 && (
        <div className="flex flex-col gap-2">
          <h4 className="text-sm font-semibold">
            {t('customCategoryManager.hidden', 'Hidden')}
          </h4>
          <ul className="flex flex-col divide-y rounded-lg border">
            {hiddenCategories.map((category) => (
              <li
                key={category.id}
                className="flex flex-wrap items-center justify-between gap-2 p-2.5 text-sm text-muted-foreground"
              >
                <span className="break-words">
                  {category.display_name || category.name}
                </span>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={isUpdating}
                    onClick={async () => {
                      try {
                        await updateCategory({
                          categoryId: category.id,
                          categoryData: { is_archived: false },
                        });
                      } catch (error) {
                        console.error(
                          'Error restoring custom category:',
                          error
                        );
                      }
                    }}
                  >
                    <Eye className="mr-1 h-3.5 w-3.5" />
                    {t('customCategoryManager.showAgain', 'Show again')}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-destructive"
                    onClick={() => setRemoval({ category, permanent: true })}
                  >
                    {t('customCategoryManager.deleteCategoryButton', 'Delete')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <Dialog
        open={!!removal}
        onOpenChange={(open) => {
          if (!open && !isDeleting) setRemoval(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="break-words">
              {removal?.permanent
                ? t(
                    'customCategoryManager.permanentTitle',
                    'Delete permanently?'
                  )
                : t(
                    'customCategoryManager.removeTitle',
                    'Hide or delete {{name}}?',
                    { name: removalName }
                  )}
            </DialogTitle>
            <DialogDescription className="break-words">
              {removal?.permanent
                ? t(
                    'customCategoryManager.permanentMessage',
                    'This permanently deletes {{name}} and all measurements logged under it. This cannot be undone.',
                    { name: removalName }
                  )
                : t(
                    'customCategoryManager.removeMessage',
                    'Hide this category to keep its history and remove it from new check-ins. You can show it again later. Deleting it also removes its history.'
                  )}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            {removal?.permanent ? (
              <Button
                variant="destructive"
                disabled={isDeleting}
                onClick={() => handleDeleteCategory('delete_with_history')}
              >
                {t(
                  'customCategoryManager.deletePermanently',
                  'Delete permanently'
                )}
              </Button>
            ) : (
              <>
                <Button
                  disabled={isDeleting}
                  onClick={() => handleDeleteCategory('hide')}
                >
                  {t('customCategoryManager.hide', 'Hide (keep history)')}
                </Button>
                <Button
                  variant="destructive"
                  disabled={isDeleting}
                  onClick={() =>
                    removal && setRemoval({ ...removal, permanent: true })
                  }
                >
                  {t(
                    'customCategoryManager.deleteWithHistory',
                    'Delete including history'
                  )}
                </Button>
              </>
            )}
            <Button
              variant="outline"
              disabled={isDeleting}
              onClick={() => setRemoval(null)}
            >
              {t('common.cancel', 'Cancel')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Edit Dialog */}
      <Dialog open={isEditDialogOpen} onOpenChange={setIsEditDialogOpen}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {t(
                'customCategoryManager.editCategoryDialogTitle',
                'Edit Custom Category'
              )}
            </DialogTitle>
            <DialogDescription>
              {t(
                'customCategoryManager.editCategoryDialogDescription',
                'Update the details for your custom measurement category.'
              )}
            </DialogDescription>
          </DialogHeader>
          {editingCategory && (
            <div className="space-y-4">
              <div>
                <Label htmlFor="edit-name">
                  {t(
                    'customCategoryManager.nameLabel',
                    'Name (max 50 characters)'
                  )}
                </Label>
                <Input
                  id="edit-name"
                  value={editingCategory.name}
                  onChange={(e) =>
                    setEditingCategory({
                      ...editingCategory,
                      name: e.target.value.slice(0, 50),
                    })
                  }
                  placeholder={t(
                    'customCategoryManager.namePlaceholder',
                    'e.g., Blood Sugar'
                  )}
                  maxLength={50}
                  disabled
                />
                <p className="text-xs text-gray-500 mt-1">
                  {t(
                    'customCategoryManager.nameHelp',
                    'Internal identifier used for syncing'
                  )}
                </p>
              </div>
              <div>
                <Label htmlFor="edit-display_name">
                  {t(
                    'customCategoryManager.displayNameLabel',
                    'Display Name (optional, max 100 characters)'
                  )}
                </Label>
                <Input
                  id="edit-display_name"
                  value={editingCategory.display_name || ''}
                  onChange={(e) =>
                    setEditingCategory({
                      ...editingCategory,
                      display_name: e.target.value.slice(0, 100) || null,
                    })
                  }
                  placeholder={t(
                    'customCategoryManager.displayNamePlaceholder',
                    'e.g., Morning Blood Sugar Level'
                  )}
                  maxLength={100}
                />
                <p className="text-xs text-gray-500 mt-1">
                  {t(
                    'customCategoryManager.displayNameHelp',
                    'Optional custom name shown in the app'
                  )}
                </p>
              </div>
              <div>
                <Label htmlFor="edit-measurement_type">
                  {t(
                    'customCategoryManager.measurementTypeLabel',
                    'Measurement Type (max 50 characters)'
                  )}
                </Label>
                <Input
                  id="edit-measurement_type"
                  value={editingCategory.measurement_type}
                  onChange={(e) =>
                    setEditingCategory({
                      ...editingCategory,
                      measurement_type: e.target.value.slice(0, 50),
                    })
                  }
                  placeholder={t(
                    'customCategoryManager.measurementTypePlaceholder',
                    'e.g., mg/dL'
                  )}
                  maxLength={50}
                />
                <div className="flex flex-wrap gap-2 mt-2">
                  {COMMON_UNITS.map(({ unit, icon }) => (
                    <Button
                      key={unit}
                      variant="outline"
                      size="sm"
                      className="text-[10px] h-7 px-2"
                      onClick={() =>
                        setEditingCategory({
                          ...editingCategory,
                          measurement_type: unit,
                        })
                      }
                    >
                      {icon} {unit}
                    </Button>
                  ))}
                </div>
              </div>
              <div>
                <Label htmlFor="edit-data_type">
                  {t('customCategoryManager.dataTypeLabel', 'Data Type')}
                </Label>
                <Select
                  value={editingCategory.data_type ?? ''}
                  onValueChange={(value) =>
                    setEditingCategory({ ...editingCategory, data_type: value })
                  }
                  disabled
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="numeric">
                      {t('customCategoryManager.numericDataType', 'Numeric')}
                    </SelectItem>
                    <SelectItem value="text">
                      {t('customCategoryManager.textDataType', 'Text')}
                    </SelectItem>
                    <SelectItem value="boolean">
                      {t('customCategoryManager.booleanDataType', 'Yes / No')}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {routinesShown && editingCategory.data_type === 'boolean' && (
                <RoutineFieldsEditor
                  idPrefix="edit"
                  draft={editRoutine}
                  onChange={setEditRoutine}
                  groups={routineGroups}
                />
              )}
              <div>
                <Label htmlFor="edit-frequency">
                  {t('customCategoryManager.frequencyLabel', 'Frequency')}
                </Label>
                <Select
                  value={editingCategory.frequency}
                  onValueChange={(value) =>
                    setEditingCategory({ ...editingCategory, frequency: value })
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="All">
                      {t(
                        'customCategoryManager.frequencyAll',
                        'All (unlimited entries)'
                      )}
                    </SelectItem>
                    <SelectItem value="Daily">
                      {t(
                        'customCategoryManager.frequencyDaily',
                        'Daily (one per day)'
                      )}
                    </SelectItem>
                    <SelectItem value="Hourly">
                      {t(
                        'customCategoryManager.frequencyHourly',
                        'Hourly (one per hour)'
                      )}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <Button onClick={handleEditCategory} className="w-full">
                {t(
                  'customCategoryManager.updateCategoryAction',
                  'Update Category'
                )}
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default CustomCategoryManager;
