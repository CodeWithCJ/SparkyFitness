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
import { debug, info, warn } from '@/utils/logging';
import { useMealTypes } from '@/hooks/Diary/useMealTypes';

export type CopyQuickTarget = 'now' | 'today' | 'tomorrow';

// An untouched dialog follows today. Clearing the calendar instead leaves
// the destination empty until the user chooses a day.
type CopyTarget =
  { shortcut: CopyQuickTarget | null } | { day: string | undefined };

interface CopyFoodEntryDialogProps {
  copyTimeChoice?: CopyTimeChoice;
  shortcut?: CopyTimeChoice;
  isOpen: boolean;
  onClose: () => void;
  /** `quickTarget` is the quick choice behind the date, if one was used. */
  onCopy: (
    targetDate: string,
    targetMealType: string,
    quickTarget: CopyQuickTarget | null
  ) => void;
  sourceMealType: string;
  /** Set when copying one food instead of a whole meal or day. */
  foodName?: string;
}

const CopyFoodEntryDialog = ({
  copyTimeChoice,
  shortcut,
  isOpen,
  onClose,
  onCopy,
  sourceMealType,
  foodName,
}: CopyFoodEntryDialogProps) => {
  const { t } = useTranslation();
  const { loggingLevel, timezone } = usePreferences();
  const [target, setTarget] = useState<CopyTarget>({ shortcut: null });
  const quickTarget = 'shortcut' in target ? target.shortcut : null;
  const [mealChoice, setMealChoice] = useState<string | null>(sourceMealType);
  const { data: availableMealTypes } = useMealTypes();

  const isAllDayCopy = sourceMealType === 'all';
  const isSingleFood = foodName !== undefined;
  const timeChoice = isSingleFood || isAllDayCopy ? undefined : copyTimeChoice;
  // Now follows the diary clock until the user chooses a meal themselves.
  const selectedMealType =
    mealChoice ??
    pickMealTypeForTime(availableMealTypes ?? [], userHourMinute(timezone))
      ?.name ??
    sourceMealType;

  // Single foods have their own Now shortcut.
  const quickTargets: CopyQuickTarget[] = isSingleFood
    ? ['now', 'today', 'tomorrow']
    : ['today', 'tomorrow'];

  const applyQuickTarget = (shortcut: CopyQuickTarget) => {
    setTarget({ shortcut });
    setMealChoice(shortcut === 'now' ? null : selectedMealType);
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
      setMealChoice(sourceMealType);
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

  const handleCopyClick = () => {
    if (timeChoice?.retry) return;
    // Only explicit shortcuts follow the clock past midnight. Otherwise
    // copy to the day the user sees in the dialog.
    const formattedDate = quickTarget === null ? day : targetDay();
    if (formattedDate) {
      info(
        loggingLevel,
        `Attempting to copy to date: ${formattedDate}, meal type: ${selectedMealType}`
      );
      onCopy(formattedDate, selectedMealType, quickTarget);
      onClose();
    } else {
      warn(loggingLevel, 'No date selected for copying.');
    }
  };

  const getDisplayName = (name: string) => {
    const lower = name.toLowerCase();
    if (lower === 'breakfast') return t('common.breakfast', 'Breakfast');
    if (lower === 'lunch') return t('common.lunch', 'Lunch');
    if (lower === 'dinner') return t('common.dinner', 'Dinner');
    if (lower === 'snacks') return t('common.snacks', 'Snacks');
    return name;
  };

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>
            {isSingleFood
              ? t('copyFoodEntryDialog.titleFood', 'Copy {{food}}', {
                  food: foodName,
                })
              : isAllDayCopy
                ? t('copyFoodEntryDialog.titleAll', 'Copy Entire Day')
                : t('copyFoodEntryDialog.title', 'Copy Food Entries')}
          </DialogTitle>
          <DialogDescription>
            {isSingleFood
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
              {t('copyFoodEntryDialog.copyTo', 'Copy to')}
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
                    setMealChoice(selectedMealType);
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
                value={selectedMealType}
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
                  {availableMealTypes?.length === 0 && (
                    <SelectItem value="loading" disabled>
                      {t('common.loading', 'Loading...')}
                    </SelectItem>
                  )}
                  {availableMealTypes?.map((meal) => (
                    <SelectItem key={meal.id} value={meal.name}>
                      {getDisplayName(meal.name)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
        {timeChoice && <CopyTimeToggle {...timeChoice} shortcut={shortcut} />}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button
            onClick={handleCopyClick}
            disabled={!selectedDate || !!timeChoice?.retry}
          >
            {t('copyFoodEntryDialog.copyButton', 'Copy')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default CopyFoodEntryDialog;
