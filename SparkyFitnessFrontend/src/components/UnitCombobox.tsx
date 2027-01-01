import { useId, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown } from 'lucide-react';
import { checkFoodUnitName } from '@workspace/shared';
import { Input } from '@/components/ui/input';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { cn } from '@/lib/utils';

export interface UnitComboboxItem {
  value: string;
  /** Plain text of the row, which typing filters on. */
  label: string;
  /** Richer row content; the label is shown when omitted. */
  content?: ReactNode;
}

export interface UnitComboboxGroup {
  label?: string;
  items: UnitComboboxItem[];
}

interface UnitComboboxProps {
  value: string;
  groups: UnitComboboxGroup[];
  onSelect: (value: string) => void;
  /** Adds a typed unit. Omit to offer only the listed ones. */
  onCreate?: (name: string) => void;
  /** Units a typed name must not repeat. */
  existingUnits?: readonly string[];
  /**
   * Lists something other than units: the typed name to add, or null when it
   * cannot be added. Replaces the unit name check.
   */
  createNameFor?: (query: string) => string | null;
  /** The search field's hint; asks for a unit when omitted. */
  placeholder?: string;
  /** What the closed control shows; the selected item when omitted. */
  triggerContent?: ReactNode;
  id?: string;
  className?: string;
  disabled?: boolean;
}

const CREATE_VALUE = '__create-unit__';

/** A unit list you can pick from or type into. */
export function UnitCombobox({
  value,
  groups,
  onSelect,
  onCreate,
  existingUnits = [],
  createNameFor,
  placeholder: placeholderText,
  triggerContent,
  id,
  className,
  disabled,
}: UnitComboboxProps) {
  const { t } = useTranslation();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  const needle = query.trim().toLowerCase();
  const shownGroups = groups
    .map((group) => ({
      ...group,
      items: needle
        ? group.items.filter((item) =>
            item.label.toLowerCase().includes(needle)
          )
        : group.items,
    }))
    .filter((group) => group.items.length > 0);
  const typed =
    onCreate && needle && !createNameFor
      ? checkFoodUnitName(query, existingUnits)
      : null;
  // A name already in the list is picked there, never added again.
  const unitName =
    typed?.ok &&
    !groups.some((group) =>
      group.items.some(
        (item) => item.label.toLowerCase() === typed.name.toLowerCase()
      )
    )
      ? typed.name
      : null;
  const createName =
    onCreate && needle && createNameFor ? createNameFor(query) : unitName;
  const values = [
    ...shownGroups.flatMap((group) => group.items.map((item) => item.value)),
    ...(createName ? [CREATE_VALUE] : []),
  ];
  const activeValue = values[Math.min(active, values.length - 1)];
  const optionId = (optionValue: string) =>
    `${listId}-option-${values.indexOf(optionValue)}`;
  const selected = groups
    .flatMap((group) => group.items)
    .find((item) => item.value === value);

  const setOpenState = (next: boolean) => {
    setOpen(next);
    setQuery('');
    const start = groups
      .flatMap((group) => group.items)
      .findIndex((item) => item.value === value);
    setActive(Math.max(0, start));
  };

  const choose = (optionValue: string) => {
    setOpenState(false);
    if (optionValue === CREATE_VALUE) {
      if (createName) onCreate?.(createName);
    } else {
      onSelect(optionValue);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      if (values.length > 0) {
        setActive((current) => {
          const from = Math.min(current, values.length - 1);
          return (from + step + values.length) % values.length;
        });
      }
    } else if (event.key === 'Enter') {
      // Enter picks a unit; it never submits the form around the control.
      event.preventDefault();
      if (activeValue !== undefined) choose(activeValue);
    }
  };

  const optionClass = (optionValue: string) =>
    cn(
      'flex w-full items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-left text-sm',
      optionValue === activeValue && 'bg-accent text-accent-foreground'
    );

  const renderOption = (
    optionValue: string,
    content: ReactNode,
    isSelected: boolean
  ) => (
    <button
      key={optionValue}
      id={optionId(optionValue)}
      type="button"
      role="option"
      tabIndex={-1}
      aria-selected={isSelected}
      data-value={optionValue}
      className={optionClass(optionValue)}
      onPointerMove={() => setActive(values.indexOf(optionValue))}
      onClick={() => choose(optionValue)}
      ref={(node) => {
        if (node && optionValue === activeValue) {
          node.scrollIntoView?.({ block: 'nearest' });
        }
      }}
    >
      <span className="flex min-w-0 items-center gap-1.5">{content}</span>
      {isSelected && <Check className="h-4 w-4 shrink-0" />}
    </button>
  );

  const placeholder =
    placeholderText ?? t('unitCombobox.placeholder', 'Pick or type a unit');

  return (
    // Modal, so the list scrolls and takes focus inside a dialog.
    <Popover open={open} onOpenChange={setOpenState} modal>
      <PopoverTrigger asChild>
        <button
          type="button"
          id={id}
          disabled={disabled}
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={open}
          // The label is cut to the control's width; the full text is a hover away.
          title={
            typeof triggerContent === 'string'
              ? triggerContent
              : (selected?.label ?? (value || undefined))
          }
          className={cn(
            'flex h-10 w-full min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
            className
          )}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setOpenState(true);
            }
          }}
        >
          <span className="truncate">
            {triggerContent ?? selected?.content ?? selected?.label ?? value}
          </span>
          <ChevronDown className="h-4 w-4 shrink-0 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-1">
        <Input
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={
            activeValue === undefined ? undefined : optionId(activeValue)
          }
          aria-label={placeholder}
          placeholder={placeholder}
          autoComplete="off"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={handleKeyDown}
          className="mb-1 h-9"
        />
        <div
          id={listId}
          role="listbox"
          aria-label={placeholder}
          className="max-h-60 overflow-y-auto"
        >
          {shownGroups.map((group, index) => (
            <div
              key={group.label ?? index}
              role="group"
              aria-label={group.label}
              className={cn(index > 0 && 'mt-1 border-t pt-1')}
            >
              {group.label && (
                <div className="px-2 py-1 text-xs font-semibold text-muted-foreground">
                  {group.label}
                </div>
              )}
              {group.items.map((item) =>
                renderOption(
                  item.value,
                  item.content ?? item.label,
                  item.value === value
                )
              )}
            </div>
          ))}
          {createName &&
            renderOption(
              CREATE_VALUE,
              t('unitCombobox.useTyped', {
                name: createName,
                defaultValue: `Use "${createName}"`,
              }),
              false
            )}
          {values.length === 0 && (
            <p className="px-2 py-1.5 text-sm text-muted-foreground">
              {t('unitCombobox.noMatches', 'No matches')}
            </p>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
