import { Info } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/** Shown for logged blood, or black or red stool. Information, not a diagnosis. */
export const BowelWarning = () => {
  const { t } = useTranslation();
  return (
    <div
      role="note"
      className="flex gap-2 rounded-lg border bg-muted/50 p-3 text-sm"
    >
      <Info className="h-4 w-4 shrink-0 mt-0.5" />
      <p>
        {t(
          'bowel.warning',
          'Blood, or black or red stool, is worth telling a doctor about. Get urgent help if the bleeding is heavy or does not stop.'
        )}
      </p>
    </div>
  );
};
