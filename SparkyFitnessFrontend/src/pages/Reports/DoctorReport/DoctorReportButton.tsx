import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { useWebFeatures } from '@/hooks/Settings/useWebFeatures';
import { DoctorReportDialog } from './DoctorReportDialog';

/** Opens the printable report. Owner only, and not with all of its features turned off. */
export function DoctorReportButton() {
  const { t } = useTranslation();
  const { isActingOnBehalf } = useActiveUser();
  const { isShown } = useWebFeatures();
  const [open, setOpen] = useState(false);
  if (isActingOnBehalf) return null;
  if (
    !isShown('bloodPressure') &&
    !isShown('medications') &&
    !isShown('bowelTracking')
  )
    return null;
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="gap-2 rounded-full"
        onClick={() => setOpen(true)}
      >
        <FileText className="h-4 w-4" />
        {t('doctorReport.open', 'Doctor report')}
      </Button>
      {open && <DoctorReportDialog onClose={() => setOpen(false)} />}
    </>
  );
}
