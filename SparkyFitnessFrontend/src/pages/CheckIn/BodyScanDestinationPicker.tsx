import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronsUpDown, Plus } from 'lucide-react';
import {
  bodyScanDestinationOptions,
  type BodyScanDestination,
  type BodyScanRow,
  type CustomCategoriesResponse,
} from '@workspace/shared';
import { Input } from '@/components/ui/input';

interface BodyScanDestinationPickerProps {
  row: BodyScanRow;
  /** The scanned value's name, for the button's label. */
  fieldName: string;
  categories: CustomCategoriesResponse[];
  onPick: (destination: BodyScanDestination) => void;
}

/** Where a custom value is saved: an existing measurement or a new one. */
const BodyScanDestinationPicker = ({
  row,
  fieldName,
  categories,
  onPick,
}: BodyScanDestinationPickerProps) => {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const { target, destination } = row;
  if (target.kind !== 'custom' || !destination) return null;

  const options = bodyScanDestinationOptions(row.field, categories, query);
  const kind = [
    t('checkIn.bodyScan.number', 'Numeric'),
    target.unit === 'N/A' ? null : target.unit,
    t('checkIn.bodyScan.daily', 'Daily'),
  ]
    .filter(Boolean)
    .join(' · ');

  const pick = (next: BodyScanDestination) => {
    onPick(next);
    setOpen(false);
    setQuery('');
  };

  return (
    <div className="mt-1">
      <button
        type="button"
        className="flex items-center gap-1 text-xs text-muted-foreground underline-offset-2 hover:underline"
        aria-expanded={open}
        aria-label={t('checkIn.bodyScan.saveTo', 'Save {{name}} to', {
          name: fieldName,
        })}
        onClick={() => setOpen((value) => !value)}
      >
        {row.isNew
          ? t('checkIn.bodyScan.createNamed', 'New: {{name}}', {
              name: destination.name,
            })
          : t('checkIn.bodyScan.toNamed', 'Saves to {{name}}', {
              name: destination.name,
            })}
        <ChevronsUpDown className="h-3 w-3" />
      </button>
      {open && (
        <div className="mt-1 space-y-1 rounded-md border p-2">
          <Input
            autoFocus
            className="h-8"
            maxLength={50}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t(
              'checkIn.bodyScan.search',
              'Search, or type a new name'
            )}
            aria-label={t(
              'checkIn.bodyScan.search',
              'Search, or type a new name'
            )}
          />
          <div className="max-h-40 overflow-y-auto">
            {options.createName && (
              <button
                type="button"
                className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-sm hover:bg-accent"
                onClick={() => pick({ name: options.createName as string })}
              >
                <Plus className="h-4 w-4 shrink-0" />
                <span>
                  {t('checkIn.bodyScan.createOption', 'Create "{{name}}"', {
                    name: options.createName,
                  })}
                  <span className="block text-xs text-muted-foreground">
                    {kind}
                  </span>
                </span>
              </button>
            )}
            {options.existing.map((option) => (
              <button
                key={option.id}
                type="button"
                className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-sm hover:bg-accent"
                onClick={() => pick({ category_id: option.id })}
              >
                <Check
                  className={`h-4 w-4 shrink-0 ${
                    option.id === destination.categoryId ? '' : 'invisible'
                  }`}
                />
                {option.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default BodyScanDestinationPicker;
