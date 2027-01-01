import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  averageBloodPressure,
  BOWEL_CONSISTENCIES,
  needsBowelWarning,
  formatDoseWithTotal,
  homeBloodPressureAverage,
  SINCE_STRETCH_MIN_DAYS,
  SINCE_STRETCH_MIN_VALUES,
  summarizeBloodPressure,
  type BloodPressureReading,
  type BowelHistoryResponse,
  type CompareSinceMedicationResponse,
} from '@workspace/shared';
import { consistencyLabel } from '@/components/bowel/bowelLabels';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { usePreferences } from '@/contexts/PreferencesContext';
import type {
  DoctorReportComparison,
  DoctorReportContent,
} from '@/hooks/Reports/useDoctorReport';
import { useMarkChangeText } from '@/hooks/Reports/useMarkLabel';
import { useProfileQuery } from '@/hooks/Settings/useProfile';
import type { Medication, MedicationSchedule } from '@/types/medications';
import type { LoggedBloodPressure } from '@/utils/bloodPressureReadings';
import { latestWeek, type DoctorReportSections } from './doctorReportData';
import { DoctorReportChart } from './DoctorReportChart';

interface DoctorReportPageProps {
  startDate: string;
  endDate: string;
  sections: DoctorReportSections;
  report: DoctorReportContent;
  /** The chart's width on paper; without it the chart fills the preview. */
  chartWidth?: number;
}

const CELL = 'py-1.5 pr-3 align-top';
const HEAD_ROW = 'border-b border-slate-400 text-left text-xs text-slate-600';
const ROW = 'break-inside-avoid border-b border-slate-200';
const NOTE = 'text-xs text-slate-600';

const Section = ({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) => (
  <section className="space-y-3">
    <h2 className="break-after-avoid border-b border-slate-300 pb-1 text-lg font-semibold">
      {title}
    </h2>
    {children}
  </section>
);

/** Scrolls sideways in a narrow preview; paper is always wide enough. */
const Table = ({ children }: { children: ReactNode }) => (
  <div className="overflow-x-auto print:overflow-visible">
    <table className="w-full text-sm">{children}</table>
  </div>
);

const pressure = (reading: BloodPressureReading | null) =>
  reading
    ? `${Math.round(reading.systolic)}/${Math.round(reading.diastolic)}`
    : '—';

/** The averages first, since a doctor reads those before single readings. */
const Averages = ({ readings }: { readings: LoggedBloodPressure[] }) => {
  const { t } = useTranslation();
  const { formatDateInUserTimezone } = usePreferences();
  const week = latestWeek(readings);
  const weekDates = [week[0]?.date, week.at(-1)?.date].map((day) =>
    formatDateInUserTimezone(day ?? '', 'PP')
  );
  const home = homeBloodPressureAverage(readings);
  const whole = summarizeBloodPressure(readings);
  const rows = [
    {
      key: 'week',
      label: t('doctorReport.latestWeek', 'Latest 7 days'),
      dates: weekDates.join(' – '),
      ...summarizeBloodPressure(week),
    },
    {
      key: 'whole',
      label: t('doctorReport.wholeRange', 'All days'),
      dates: null,
      ...whole,
    },
  ];
  return (
    <>
      <Table>
        <thead>
          <tr className={HEAD_ROW}>
            <th className={CELL}>
              {t('doctorReport.averages', 'Average, mmHg')}
            </th>
            <th className={CELL}>{t('doctorReport.all', 'All readings')}</th>
            <th className={CELL}>{t('doctorReport.morning', 'Morning')}</th>
            <th className={CELL}>{t('doctorReport.evening', 'Evening')}</th>
            <th className={CELL}>{t('doctorReport.readings', 'Readings')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className={ROW}>
              <th scope="row" className={`${CELL} text-left font-medium`}>
                {row.label}
                {row.dates && (
                  <span className="block text-xs font-normal text-slate-600">
                    {row.dates}
                  </span>
                )}
              </th>
              <td className={`${CELL} font-semibold`}>
                {pressure(row.overall)}
              </td>
              <td className={CELL}>{pressure(row.morning)}</td>
              <td className={CELL}>{pressure(row.evening)}</td>
              <td className={CELL}>{row.overall?.count ?? 0}</td>
            </tr>
          ))}
        </tbody>
      </Table>
      <p className="text-sm">
        {t('doctorReport.highestLowest', {
          defaultValue: 'Highest {{highest}}, lowest {{lowest}}.',
          highest: pressure(whole.highest),
          lowest: pressure(whole.lowest),
        })}{' '}
        {home &&
          (home.atOrAboveHomeThreshold
            ? t(
                'bloodPressure.homeAtOrAbove',
                'Home average over {{count}} days (first day left out) is at or above 135/85.',
                { count: home.daysUsed }
              )
            : t(
                'bloodPressure.homeBelow',
                'Home average over {{count}} days (first day left out) is below 135/85.',
                { count: home.daysUsed }
              ))}
      </p>
      <p className={NOTE}>
        {t(
          'doctorReport.averagesNote',
          'Morning is before 12:00 and evening is from 17:00. Readings are the ones logged or synced to the app.'
        )}
      </p>
    </>
  );
};

/** "148 → 131 (−17)", or why there is no answer for this number. */
const Outcome = ({
  answer,
}: {
  answer: CompareSinceMedicationResponse | undefined;
}) => {
  const { t } = useTranslation();
  if (!answer) return <>—</>;
  const { before, since, diff, status, changed, alreadyChanging } =
    answer.result;
  if (
    status !== 'ok' ||
    before?.mean === undefined ||
    since?.mean === undefined ||
    diff === undefined
  ) {
    return (
      <span className="text-slate-600">
        {t('doctorReport.tooFew', 'Too few readings')}
      </span>
    );
  }
  const change = Math.round(diff);
  return (
    <>
      <span className="font-semibold">
        {Math.round(before.mean)} → {Math.round(since.mean)}
      </span>{' '}
      ({change.toLocaleString(undefined, { signDisplay: 'exceptZero' })})
      {(!changed || alreadyChanging) && (
        <span className="block text-xs text-slate-600">
          {!changed
            ? t('doctorReport.noClearChange', 'no clear change')
            : t(
                'doctorReport.alreadyMoving',
                'was already moving this way before'
              )}
        </span>
      )}
    </>
  );
};

const Comparisons = ({
  comparisons,
  notCompared,
}: Pick<DoctorReportContent, 'comparisons' | 'notCompared'>) => {
  const { t } = useTranslation();
  const { formatDateInUserTimezone } = usePreferences();
  const changeText = useMarkChangeText();
  const daysText = ({ systolic }: DoctorReportComparison) =>
    `${systolic?.result.before?.valueDays ?? 0} / ${systolic?.result.since?.valueDays ?? 0}`;
  return (
    <>
      <p className="break-inside-avoid break-after-avoid rounded border border-slate-400 p-2 text-sm font-medium">
        {t(
          'doctorReport.associationNotice',
          "This table shows what blood pressure averaged before and after each change. It doesn't show that the medication caused the difference: sleep, food, exercise, other medications and chance can all play a part."
        )}
      </p>
      {comparisons.length === 0 ? (
        <p className="text-sm">
          {t(
            'doctorReport.noComparisons',
            'No medication change in these days to compare.'
          )}
        </p>
      ) : (
        <Table>
          <thead>
            <tr className={HEAD_ROW}>
              <th className={CELL}>{t('doctorReport.change', 'Change')}</th>
              <th className={CELL}>
                {t('doctorReport.systolic', 'Systolic, before → after')}
              </th>
              <th className={CELL}>
                {t('doctorReport.diastolic', 'Diastolic, before → after')}
              </th>
              <th className={CELL}>
                {t(
                  'doctorReport.readingDays',
                  'Days with readings, before / after'
                )}
              </th>
            </tr>
          </thead>
          <tbody>
            {comparisons.map((comparison) => (
              <tr key={comparison.change.number} className={ROW}>
                <th scope="row" className={`${CELL} text-left font-medium`}>
                  {comparison.change.number}. {comparison.change.name}
                  <span className="block text-xs font-normal text-slate-600">
                    {changeText(comparison.change)} ·{' '}
                    {formatDateInUserTimezone(comparison.change.date, 'PP')}
                  </span>
                </th>
                <td className={CELL}>
                  <Outcome answer={comparison.systolic} />
                </td>
                <td className={CELL}>
                  <Outcome answer={comparison.diastolic} />
                </td>
                <td className={CELL}>{daysText(comparison)}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      <p className={NOTE}>
        {t('doctorReport.associationMethod', {
          defaultValue:
            'Averages of daily values in mmHg. The days before are as many as the days since the change, up to a year, and can reach back past the start of this report; another change can fall among them. Each side needs {{values}} days with a reading over at least {{days}} days.',
          values: SINCE_STRETCH_MIN_VALUES,
          days: SINCE_STRETCH_MIN_DAYS,
        })}{' '}
        {notCompared > 0 &&
          t('doctorReport.notCompared', {
            defaultValue: 'Only the latest {{shown}} changes are compared.',
            shown: comparisons.length,
          })}
      </p>
    </>
  );
};

/**
 * What each current schedule has the person take. A schedule's own dose
 * overrides the medication's default, as it does when a dose is logged.
 */
const currentDoses = (medication: Medication, today: string): string[] => {
  const schedules = (medication.schedules ?? []) as MedicationSchedule[];
  // A medication with no schedule at all takes its default dose; one whose
  // schedules are all off, not started or ended has no dose to show.
  const current =
    schedules.length === 0
      ? [undefined]
      : schedules.filter(
          (schedule) =>
            schedule.active !== false &&
            (!schedule.start_date ||
              schedule.start_date.slice(0, 10) <= today) &&
            (!schedule.end_date || schedule.end_date.slice(0, 10) >= today)
        );
  const doses = current.map((schedule) =>
    formatDoseWithTotal(medication, schedule)
  );
  return [...new Set(doses.filter((d): d is string => d !== null))];
};

type MedicationsProps = Pick<DoctorReportContent, 'medications' | 'changes'> & {
  today: string;
};

const Medications = ({ medications, changes, today }: MedicationsProps) => {
  const { t } = useTranslation();
  const { formatDateInUserTimezone } = usePreferences();
  const changeText = useMarkChangeText();
  const amount = (value: number | null, unit: string | null) =>
    value === null ? '—' : [Number(value), unit].filter(Boolean).join(' ');
  const doses = (medication: Medication) => {
    const texts = currentDoses(medication, today);
    return texts.length > 0 ? texts.join(', ') : '—';
  };
  return (
    <>
      {medications.length > 0 && (
        <Table>
          <thead>
            <tr className={HEAD_ROW}>
              <th className={CELL}>
                {t('doctorReport.takingNow', 'Taking now')}
              </th>
              <th className={CELL}>{t('doctorReport.strength', 'Strength')}</th>
              <th className={CELL}>{t('doctorReport.dose', 'Dose')}</th>
            </tr>
          </thead>
          <tbody>
            {medications.map((medication) => (
              <tr key={medication.id} className={ROW}>
                <th scope="row" className={`${CELL} text-left font-medium`}>
                  {medication.display_name || medication.name}
                </th>
                <td className={CELL}>
                  {amount(medication.strength_value, medication.strength_unit)}
                </td>
                <td className={CELL}>{doses(medication)}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {changes.length === 0 ? (
        <p className="text-sm">
          {t(
            'doctorReport.noChanges',
            'No medication started, changed dose or stopped in these days.'
          )}
        </p>
      ) : (
        <Table>
          <thead>
            <tr className={HEAD_ROW}>
              <th className={CELL}>#</th>
              <th className={CELL}>{t('doctorReport.date', 'Date')}</th>
              <th className={CELL}>
                {t('doctorReport.medication', 'Medication')}
              </th>
              <th className={CELL}>
                {t('doctorReport.whatChanged', 'What changed')}
              </th>
            </tr>
          </thead>
          <tbody>
            {changes.map((change) => (
              <tr key={change.number} className={ROW}>
                <td className={CELL}>{change.number}</td>
                <td className={CELL}>
                  {formatDateInUserTimezone(change.date, 'PP')}
                </td>
                <td className={`${CELL} font-medium`}>{change.name}</td>
                <td className={CELL}>{changeText(change)}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      <p className={NOTE}>
        {t(
          'doctorReport.medicationsNote',
          'Changes come from the doses logged in the app, so a dose that was not logged is missing here.'
        )}
      </p>
    </>
  );
};

const Bowel = ({ history }: { history: BowelHistoryResponse }) => {
  const { t } = useTranslation();
  const { formatDateInUserTimezone } = usePreferences();
  const { summary } = history;
  if (summary.logged_days === 0) {
    return (
      <p className="text-sm">
        {t('doctorReport.noBowel', 'Nothing logged in these days.')}
      </p>
    );
  }
  // The entries a doctor would ask about.
  const flagged = history.entries.filter(needsBowelWarning);
  const rows = [
    {
      label: t('doctorReport.bowelMovements', 'Movements'),
      value: String(summary.movements),
    },
    {
      label: t('doctorReport.bowelDays', 'Days logged'),
      value: String(summary.logged_days),
    },
    {
      label: t('doctorReport.bowelNone', 'Days marked with none'),
      value: String(summary.no_movement_days),
    },
    ...BOWEL_CONSISTENCIES.map((group) => ({
      label: consistencyLabel(t, group),
      value: String(summary.consistency[group]),
    })),
  ];
  return (
    <>
      <Table>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label} className={ROW}>
              <th scope="row" className={`${CELL} text-left font-medium`}>
                {row.label}
              </th>
              <td className={CELL}>{row.value}</td>
            </tr>
          ))}
        </tbody>
      </Table>
      {flagged.length > 0 && (
        <p className="text-sm">
          {t('doctorReport.bowelFlagged', 'Blood, or black or red, logged on:')}{' '}
          {[...new Set(flagged.map((m) => m.entry_date))]
            .map((day) => formatDateInUserTimezone(day, 'PP'))
            .join(', ')}
        </p>
      )}
      <p className={NOTE}>
        {t(
          'doctorReport.bowelNote',
          'Bristol types: 1-2 hard, 3-4 typical, 5-7 loose. Days with nothing logged are unknown, not zero.'
        )}
      </p>
    </>
  );
};

/** The report as it prints: dark on white in either theme. */
export function DoctorReportPage({
  startDate,
  endDate,
  sections,
  report,
  chartWidth,
}: DoctorReportPageProps) {
  const { t } = useTranslation();
  const { activeUserId } = useActiveUser();
  const { formatDateInUserTimezone } = usePreferences();
  const { data: profile } = useProfileQuery(activeUserId ?? undefined);

  return (
    <article className="space-y-6 bg-white p-4 text-slate-900 sm:p-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold">
          {t('doctorReport.title', 'Health report for a doctor visit')}
        </h1>
        <p className="text-sm">
          {profile?.full_name ? `${profile.full_name} · ` : ''}
          {formatDateInUserTimezone(startDate, 'PP')} –{' '}
          {formatDateInUserTimezone(endDate, 'PP')}
        </p>
      </header>
      {report.isLoading ? (
        <p className="text-sm">{t('common.loading', 'Loading...')}</p>
      ) : report.isError ? (
        <p className="text-sm">
          {t(
            'doctorReport.loadFailed',
            "Couldn't load everything for this report. Close it and try again."
          )}
        </p>
      ) : (
        <>
          {sections.bloodPressure && (
            <Section
              title={t('doctorReport.sections.bloodPressure', 'Blood pressure')}
            >
              {averageBloodPressure(report.readings) ? (
                <>
                  <Averages readings={report.readings} />
                  <DoctorReportChart
                    readings={report.readings}
                    changes={sections.medications ? report.changes : []}
                    startDate={startDate}
                    endDate={endDate}
                    width={chartWidth}
                  />
                </>
              ) : (
                <p className="text-sm">
                  {t(
                    'doctorReport.noReadings',
                    'No blood pressure readings in these days.'
                  )}
                </p>
              )}
            </Section>
          )}
          {sections.medications && (
            <Section
              title={t('doctorReport.sections.medications', 'Medications')}
            >
              <Medications
                medications={report.medications}
                changes={report.changes}
                today={endDate}
              />
            </Section>
          )}
          {sections.bowel && report.bowel && (
            <Section
              title={t('doctorReport.sections.bowel', 'Bowel movements')}
            >
              <Bowel history={report.bowel} />
            </Section>
          )}
          {sections.associations && (
            <Section
              title={t(
                'doctorReport.sections.associations',
                'Before and after each change'
              )}
            >
              <Comparisons
                comparisons={report.comparisons}
                notCompared={report.notCompared}
              />
            </Section>
          )}
        </>
      )}
      <footer className={NOTE}>
        {t(
          'doctorReport.footer',
          'Self-reported data from SparkyFitness. Not a diagnosis.'
        )}
      </footer>
    </article>
  );
}
