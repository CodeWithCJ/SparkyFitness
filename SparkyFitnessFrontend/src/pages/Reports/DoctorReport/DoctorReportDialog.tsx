import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Printer } from 'lucide-react';
import { addDays } from '@workspace/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { useDoctorReport } from '@/hooks/Reports/useDoctorReport';
import { useWebFeatures } from '@/hooks/Settings/useWebFeatures';
import { useUserToday } from '@/hooks/useUserToday';
import {
  DOCTOR_REPORT_DAYS,
  type DoctorReportDays,
  type DoctorReportSections,
} from './doctorReportData';
import { DoctorReportPage } from './DoctorReportPage';

/** While this class is on the body, printing prints only the report (see index.css). */
const PRINTING_CLASS = 'printing-doctor-report';
/** Fits the text width of an A4 or Letter page. */
const PRINT_CHART_WIDTH = 660;

/** Choose what the report covers, see it as it will print, and print it or save it as a PDF. */
export function DoctorReportDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { isShown } = useWebFeatures();
  const today = useUserToday();
  const [days, setDays] = useState<DoctorReportDays>(90);
  const [picked, setPicked] = useState<DoctorReportSections>({
    bloodPressure: true,
    medications: true,
    associations: true,
    // Sensitive, so the person adds it on purpose.
    bowel: false,
  });
  const offers: DoctorReportSections = {
    bloodPressure: isShown('bloodPressure'),
    medications: isShown('medications'),
    associations: isShown('bloodPressure') && isShown('medications'),
    bowel: isShown('bowelTracking'),
  };
  const sections: DoctorReportSections = {
    bloodPressure: offers.bloodPressure && picked.bloodPressure,
    medications: offers.medications && picked.medications,
    associations: offers.associations && picked.associations,
    bowel: offers.bowel && picked.bowel,
  };
  const startDate = addDays(today, 1 - days);
  const report = useDoctorReport(sections, startDate, today);

  useEffect(() => {
    document.body.classList.add(PRINTING_CLASS);
    return () => document.body.classList.remove(PRINTING_CLASS);
  }, []);

  const choices: { key: keyof DoctorReportSections; label: string }[] = [
    {
      key: 'bloodPressure',
      label: t('doctorReport.sections.bloodPressure', 'Blood pressure'),
    },
    {
      key: 'medications',
      label: t('doctorReport.sections.medications', 'Medications'),
    },
    {
      key: 'associations',
      label: t(
        'doctorReport.sections.associations',
        'Before and after each change'
      ),
    },
    {
      key: 'bowel',
      label: t('doctorReport.sections.bowel', 'Bowel movements'),
    },
  ];
  const nothingPicked = !Object.values(sections).some(Boolean);
  const page = {
    startDate,
    endDate: today,
    sections,
    report,
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[92vh] max-w-4xl flex-col gap-4 overflow-hidden">
        <div className="space-y-1">
          <DialogTitle>{t('doctorReport.open', 'Doctor report')}</DialogTitle>
          <DialogDescription>
            {t(
              'doctorReport.description',
              'Print this for a visit, or choose "Save as PDF" in the print window.'
            )}
          </DialogDescription>
        </div>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <div
            className="flex gap-1"
            role="group"
            aria-label={t('doctorReport.days', 'Days covered')}
          >
            {DOCTOR_REPORT_DAYS.map((choice) => (
              <Button
                key={choice}
                size="sm"
                variant={choice === days ? 'secondary' : 'ghost'}
                aria-pressed={choice === days}
                onClick={() => setDays(choice)}
              >
                {t('doctorReport.dayCount', {
                  defaultValue: '{{count}} days',
                  defaultValue_one: '{{count}} day',
                  count: choice,
                })}
              </Button>
            ))}
          </div>
          {choices
            .filter(({ key }) => offers[key])
            .map(({ key, label }) => (
              <div key={key} className="flex items-center gap-2">
                <Checkbox
                  id={`doctor-report-${key}`}
                  checked={picked[key]}
                  onCheckedChange={(checked) =>
                    setPicked((current) => ({
                      ...current,
                      [key]: checked === true,
                    }))
                  }
                />
                <Label htmlFor={`doctor-report-${key}`}>{label}</Label>
              </div>
            ))}
          <Button
            size="sm"
            className="sm:ml-auto"
            disabled={nothingPicked || report.isLoading || report.isError}
            onClick={() => window.print()}
          >
            <Printer className="mr-2 h-4 w-4" />
            {t('doctorReport.print', 'Print or save as PDF')}
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto rounded-md border">
          <DoctorReportPage {...page} />
        </div>
      </DialogContent>
      {createPortal(
        <div className="doctor-report-print" aria-hidden="true">
          <DoctorReportPage {...page} chartWidth={PRINT_CHART_WIDTH} />
        </div>,
        document.body
      )}
    </Dialog>
  );
}
