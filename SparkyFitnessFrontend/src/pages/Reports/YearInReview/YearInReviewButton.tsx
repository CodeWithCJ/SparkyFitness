import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Sparkles } from 'lucide-react';
import { yearInReviewYear } from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { useUserToday } from '@/hooks/useUserToday';
import { YearInReviewDialog } from './YearInReviewDialog';

/** Reports' own way in, all year round. Owner only, like the data. */
export function YearInReviewButton() {
  const { t } = useTranslation();
  const { isActingOnBehalf } = useActiveUser();
  const today = useUserToday();
  const [open, setOpen] = useState(false);
  if (isActingOnBehalf) return null;
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="gap-2 rounded-full"
        onClick={() => setOpen(true)}
      >
        <Sparkles className="h-4 w-4" />
        {t('yearInReview.open', 'Year in Review')}
      </Button>
      {open && (
        <YearInReviewDialog
          year={yearInReviewYear(today)}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
