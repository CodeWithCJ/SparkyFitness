import { CopyTimeToggle, type CopyTimeChoice } from './CopyTimeToggle';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { CalendarIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { format } from 'date-fns';
import {
  addDays as addCalendarDays,
  dayToPickerDate,
  localDateToDay,
  pickMealTypeForTime,
  todayInZone,
  userHourMinute,
} from '@workspace/shared';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { usePreferences } from '@/contexts/PreferencesContext';
import { debug, info } from '@/utils/logging';
import { useMealTypes } from '@/hooks/Diary/useMealTypes';
import { getMealTypeLabels } from '@/utils/mealTypeLabels';

export type CopyQuickTarget = 'now' | 'today' | 'tomorrow';

// An untouched dialog follows today. Clearing the calendar instead leaves
// the destination empty until the user chooses a day.
type CopyTarget =
  { shortcut: CopyQuickTarget | null } | { day: string | undefined };

type CopyFoodEntryDialogProps = {
  copyTimeChoice?: CopyTimeChoice;
  selectionAction?: 'copy' | 'move';
  multipleSources?: boolean;
  shortcut?: CopyTimeChoice;
  isOpen: boolean;
  onClose: () => void;
  /** `quickTarget` is the quick choice behind the date, if one was used. */
  onCopy: (
    targetDate: string,
    targetMealTypeId: string,
    quickTarget: CopyQuickTarget | null
  ) => void;
  sourceDate?: string;
  isPending?: boolean;
} & (
  | { wholeDay: true; sourceMealTypeId?: never; foodName?: never }
  | { wholeDay?: false; sourceMealTypeId: string; foodName?: string }
);

const CopyFoodEntryDialog = ({
  copyTimeChoice,
  selectionAction,
  multipleSources,
  shortcut,
  isOpen,
  onClose,
  onCopy,
  sourceDate,
  isPending,
  sourceMealTypeId = '',
  wholeDay: isAllDayCopy = false,
  foodName,
}: CopyFoodEntryDialogProps) => {
  const { t } = useTranslation();
  const { loggingLevel, timezone } = usePreferences();
  const [target, setTarget] = useState<CopyTarget>({ shortcut: null });
  const quickTarget = 'shortcut' in target ? target.shortcut : null;
  // A mixed selection has no natural destination until the user chooses one.
  const initialMeal = multipleSources ? '' : sourceMealTypeId;
  const [mealChoice, setMealChoice] = useState<string | null>(initialMeal);
  const { data: mealTypes } = useMealTypes();
  const availableMealTypes = (mealTypes ?? []).filter(
    (meal) => meal.is_visible !== false
  );
  const labels = getMealTypeLabels(availableMealTypes, t);

  const isSingleFood = foodName !== undefined;
  const moving = selectionAction === 'move';
  const copyingRows = selectionAction === 'copy';
  const timeChoice =
    moving || isSingleFood || isAllDayCopy ? undefined : copyTimeChoice;
  // Now follows the diary clock until the user chooses a meal themselves.
  const selectedMealTypeId =
    mealChoice ??
    pickMealTypeForTime(availableMealTypes, userHourMinute(timezone))?.id ??
    sourceMealTypeId;

  const quickTargets: CopyQuickTarget[] =
    isSingleFood || copyingRows
      ? ['now', 'today', 'tomorrow']
      : ['today', 'tomorrow'];

  const applyQuickTarget = (shortcut: CopyQuickTarget) => {
    setTarget({ shortcut });
    setMealChoice(shortcut === 'now' ? null : selectedMealTypeId);
  };

  const quickTargetLabel = (target: CopyQuickTarget) => {
    if (target === 'now') return t('copyFoodEntryDialog.quick.now', 'Now');
    if (target === 'today')
      return t('copyFoodEntryDialog.quick.today', 'Today');
    return t('copyFoodEntryDialog.quick.tomorrow', 'Tomorrow');
  };

  const [prevIsOpen, setPrevIsOpen] = useState(isOpen);

  if (isOpen !== prevIsOpen) {
    setPrevIsOpen(isOpen);
    if (isOpen) {
      setTarget({ shortcut: null });
      setMealChoice(initialMeal);
    }
  }

  // Recalculate the default on render so it follows late timezone updates.
  const targetDay = () => {
    if ('day' in target) return target.day;
    const today = todayInZone(timezone);
    return target.shortcut === 'tomorrow' ? addCalendarDays(today, 1) : today;
  };
  const day = targetDay();
  const selectedDate = day ? dayToPickerDate(day) : undefined;

  const isSourceMeal = (day: string) =>
    !copyingRows &&
    !multipleSources &&
    !isSingleFood &&
    day === sourceDate &&
    (isAllDayCopy || selectedMealTypeId === sourceMealTypeId);
  const sameMeal = day && isSourceMeal(day);
  const canCopy =
    !!selectedDate &&
    !isPending &&
    !sameMeal &&
    !timeChoice?.retry &&
    (isAllDayCopy || labels.has(selectedMealTypeId));
  const handleCopyClick = () => {
    if (!canCopy) return;
    // Only explicit shortcuts follow the clock past midnight. Otherwise
    // copy to the day the user sees in the dialog.
    const formattedDate = quickTarget === null ? day : targetDay();
    if (!formattedDate || isSourceMeal(formattedDate)) return;
    info(
      loggingLevel,
      `Attempting to copy to date: ${formattedDate}, meal type: ${selectedMealTypeId}`
    );
    onCopy(formattedDate, selectedMealTypeId, quickTarget);
    if (isSingleFood) onClose();
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>
            {moving
              ? t('diarySelection.moveTitle', 'Move selected entries')
              : copyingRows
                ? t('diarySelection.copyTitle', 'Copy selected entries')
                : isSingleFood
                  ? t('copyFoodEntryDialog.titleFood', 'Copy {{food}}', {
                      food: foodName,
                    })
                  : isAllDayCopy
                    ? t('copyFoodEntryDialog.titleAll', 'Copy Entire Day')
                    : t('copyFoodEntryDialog.title', 'Copy Food Entries')}
          </DialogTitle>
          <DialogDescription>
            {moving
              ? t(
                  'diarySelection.moveDescription',
                  'Choose a date and meal. Eaten times will stay the same.'
                )
              : isSingleFood
                ? t(
                    'copyFoodEntryDialog.descriptionFood',
                    'Log this food again now, or pick a date and meal type.'
                  )
                : isAllDayCopy
                  ? t(
                      'copyFoodEntryDialog.descriptionAll',
                      'Select the target date to copy all food entries from this day.'
                    )
                  : t(
                      'copyFoodEntryDialog.description',
                      'Select the target date and meal type to copy the food entries.'
                    )}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-4">
          <div className="grid grid-cols-4 items-center gap-4">
            <Label className="text-right">
              {moving
                ? t('diarySelection.moveTo', 'Move to')
                : t('copyFoodEntryDialog.copyTo', 'Copy to')}
            </Label>
            <div className="col-span-3 flex flex-wrap gap-2">
              {quickTargets.map((target) => (
                <Button
                  key={target}
                  type="button"
                  size="sm"
                  variant={quickTarget === target ? 'default' : 'outline'}
                  aria-pressed={quickTarget === target}
                  onClick={() => applyQuickTarget(target)}
                >
                  {quickTargetLabel(target)}
                </Button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-4 items-center gap-4">
            <Label htmlFor="targetDate" className="text-right">
              {t('copyFoodEntryDialog.targetDate', 'Target Date')}
            </Label>
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant={'outline'}
                  className={cn(
                    'col-span-3 justify-start text-left font-normal',
                    !selectedDate && 'text-muted-foreground'
                  )}
                >
                  <CalendarIcon className="mr-2 h-4 w-4" />
                  {selectedDate ? (
                    <span>{format(selectedDate, 'PPP')}</span>
                  ) : (
                    <span>{t('common.pickADate', 'Pick a date')}</span>
                  )}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0">
                <Calendar
                  key={timezone}
                  mode="single"
                  defaultMonth={selectedDate}
                  selected={selectedDate}
                  onSelect={(date) => {
                    setTarget({ day: date && localDateToDay(date) });
                    setMealChoice(selectedMealTypeId);
                    debug(loggingLevel, 'Selected date in dialog:', date);
                  }}
                />
              </PopoverContent>
            </Popover>
          </div>
          {!isAllDayCopy && (
            <div className="grid grid-cols-4 items-center gap-4">
              <Label htmlFor="mealType" className="text-right">
                {t('copyFoodEntryDialog.mealType', 'Meal Type')}
              </Label>
              <Select
                onValueChange={(value) => {
                  setMealChoice(value);
                  debug(loggingLevel, 'Selected meal type in dialog:', value);
                }}
                value={selectedMealTypeId}
              >
                <SelectTrigger className="col-span-3">
                  <SelectValue
                    placeholder={t(
                      'copyFoodEntryDialog.selectMealTypePlaceholder',
                      'Select meal type'
                    )}
                  />
                </SelectTrigger>
                <SelectContent>
                  {availableMealTypes.length === 0 && (
                    <SelectItem value="loading" disabled>
                      {t('common.loading', 'Loading...')}
                    </SelectItem>
                  )}
                  {availableMealTypes.map((meal) => (
                    <SelectItem key={meal.id} value={meal.id}>
                      {labels.get(meal.id) ?? meal.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
        {timeChoice && (
          <CopyTimeToggle
            {...timeChoice}
            shortcut={shortcut}
            enabled={quickTarget === 'now' || timeChoice.enabled}
            change={(enabled) => {
              if (quickTarget === 'now') {
                setTarget({ day });
                setMealChoice(selectedMealTypeId);
              }
              timeChoice.change(enabled);
            }}
          />
        )}
        {sameMeal && (
          <p role="status" className="text-sm text-muted-foreground">
            {t(
              'copyFoodEntryDialog.sameMeal',
              'Choose a different date or meal type.'
            )}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button onClick={handleCopyClick} disabled={!canCopy}>
            {moving
              ? t('diarySelection.move', 'Move')
              : t('copyFoodEntryDialog.copyButton', 'Copy')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default CopyFoodEntryDialog;
