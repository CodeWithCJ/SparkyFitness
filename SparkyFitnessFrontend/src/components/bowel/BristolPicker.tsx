import { useTranslation } from 'react-i18next';
import { BRISTOL_SEVERITY, BRISTOL_TYPES } from '@workspace/shared';
import { cn } from '@/lib/utils';
import { BristolDrawing } from './BristolDrawing';
import {
  bristolDescription,
  bristolLabel,
  bristolMeaning,
} from './bowelLabels';

const SEVERITY_TEXT = {
  normal: 'text-green-700 dark:text-green-400',
  mild: 'text-orange-700 dark:text-orange-400',
  severe: 'text-red-700 dark:text-red-400',
};

interface BristolPickerProps {
  value: number | null;
  /** Picking the chosen type again sends null. */
  onChange: (type: number | null) => void;
  disabled?: boolean;
}

/** The seven Bristol types as buttons, each with its drawing and what it looks like. */
export const BristolPicker = ({
  value,
  onChange,
  disabled,
}: BristolPickerProps) => {
  const { t } = useTranslation();
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-[repeat(auto-fill,minmax(128px,1fr))] gap-2">
        {BRISTOL_TYPES.map((type) => (
          <button
            key={type}
            type="button"
            disabled={disabled}
            aria-pressed={value === type}
            aria-label={`${t('bowel.typeNumbered', 'Type {{type}}: {{name}}', {
              type,
              name: bristolLabel(t, type),
            })}, ${bristolMeaning(t, type)}`}
            onClick={() => onChange(value === type ? null : type)}
            className={cn(
              'flex flex-col items-center gap-1 rounded-lg border p-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50',
              value === type
                ? 'border-primary bg-primary/10 text-primary'
                : 'bg-background text-foreground hover:bg-muted'
            )}
          >
            <BristolDrawing type={type} className="h-auto w-full max-w-36" />
            <span className="text-lg font-bold">{type}</span>
            <span className="text-sm leading-tight text-muted-foreground text-center">
              {bristolDescription(t, type)}
            </span>
            <span
              className={cn(
                'text-sm font-medium leading-tight text-center',
                SEVERITY_TEXT[BRISTOL_SEVERITY[type]]
              )}
            >
              {bristolMeaning(t, type)}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
};
