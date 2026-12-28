import type React from 'react';
import { useTranslation } from 'react-i18next';
import { Link2 } from 'lucide-react';

/** Marks a diary row as one workout made of several linked entries. */
const LinkedEntriesChip: React.FC<{ count: number }> = ({ count }) => {
  const { t } = useTranslation();
  return (
    <span className="inline-flex flex-shrink-0 items-center gap-1 rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-semibold text-blue-700 dark:bg-blue-900/50 dark:text-blue-300">
      <Link2 className="h-3 w-3" />
      {t('exercise.linkedWorkout.chip', {
        count,
        defaultValue: '{{count}} linked entries',
      })}
    </span>
  );
};

export default LinkedEntriesChip;
