import React from 'react';
import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/input';
import { FORMULA_MAX_LENGTH } from '@workspace/shared';
import {
  matchingFormulaFields,
  wordAt,
  wordEnd,
  type FormulaField,
} from './formulaSuggestions';

interface FormulaInputProps {
  id: string;
  value: string;
  fields: readonly FormulaField[];
  invalid: boolean;
  onChange: (value: string) => void;
}

/** The formula box: it suggests metrics and series as their names are typed. */
export function FormulaInput({
  id,
  value,
  fields,
  invalid,
  onChange,
}: FormulaInputProps) {
  const { t } = useTranslation();
  const inputRef = React.useRef<HTMLInputElement>(null);
  const pendingCaret = React.useRef<number | null>(null);
  const [caret, setCaret] = React.useState(value.length);
  const [open, setOpen] = React.useState(false);
  const [active, setActive] = React.useState(0);

  const { word, start } = wordAt(value, Math.min(caret, value.length));
  const suggestions = open ? matchingFormulaFields(fields, word) : [];
  const showing = suggestions.length > 0;
  const current = Math.min(active, suggestions.length - 1);
  const listId = `${id}-suggestions`;

  React.useLayoutEffect(() => {
    const position = pendingCaret.current;
    if (position === null) return;
    pendingCaret.current = null;
    inputRef.current?.setSelectionRange(position, position);
  }, [value]);

  const accept = (field: FormulaField) => {
    const end = wordEnd(value, Math.min(caret, value.length));
    const next = value.slice(0, start) + field.name + value.slice(end);
    // The box's own length limit only holds typing back. A completion that would not
    // fit is not made, rather than cut into a name that means something else.
    if (next.length > FORMULA_MAX_LENGTH) {
      setOpen(false);
      return;
    }
    const position = start + field.name.length;
    // The caret is restored after the new value renders. Completing a word that was
    // already whole changes nothing, so nothing renders and it is moved now.
    pendingCaret.current = next === value ? null : position;
    if (next === value) inputRef.current?.setSelectionRange(position, position);
    setCaret(position);
    setOpen(false);
    onChange(next);
    inputRef.current?.focus();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    // While an input method is composing, Enter and the arrows belong to it.
    if (!showing || event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((current + step + suggestions.length) % suggestions.length);
    } else if (
      event.key === 'Enter' ||
      (event.key === 'Tab' && !event.shiftKey)
    ) {
      // Shift+Tab is left alone: it moves back, and leaving the box closes the list.
      event.preventDefault();
      accept(suggestions[current]!);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
    }
  };

  return (
    <div className="relative">
      <Input
        ref={inputRef}
        id={id}
        className="font-mono"
        value={value}
        maxLength={FORMULA_MAX_LENGTH}
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
        placeholder="protein / weight"
        aria-invalid={invalid}
        aria-autocomplete="list"
        aria-controls={showing ? listId : undefined}
        aria-activedescendant={showing ? `${listId}-${current}` : undefined}
        // Tells the dialog that Escape belongs to the list while it is open.
        data-suggesting={showing}
        onChange={(event) => {
          setCaret(event.target.selectionStart ?? event.target.value.length);
          setActive(0);
          setOpen(true);
          onChange(event.target.value);
        }}
        onSelect={(event) =>
          setCaret(event.currentTarget.selectionStart ?? value.length)
        }
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(false)}
      />
      {showing && (
        <ul
          id={listId}
          role="listbox"
          aria-label={t('reports.custom.suggestions', 'Matching fields')}
          className="absolute z-50 mt-1 max-h-64 w-full overflow-auto rounded-md border bg-popover p-1 text-sm text-popover-foreground shadow-md"
        >
          {suggestions.map((field, index) => (
            <li
              key={field.name}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === current}
              className={`flex cursor-pointer items-center justify-between gap-3 rounded px-2 py-1.5 ${
                index === current ? 'bg-accent text-accent-foreground' : ''
              }`}
              // Keep the focus in the box, or the list closes before the click lands.
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActive(index)}
              onClick={() => accept(field)}
            >
              <span>
                <span className="font-mono">{field.name}</span>
                <span className="ml-2 text-muted-foreground">
                  {field.label}
                </span>
              </span>
              <span className="text-xs text-muted-foreground">
                {field.group}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
