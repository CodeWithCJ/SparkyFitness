import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  addDays,
  compareDays,
  todayInZone,
  type SharedCycleTestEntry,
} from '@workspace/shared';
import { ChevronDown, ChevronUp, Pencil, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useCycleHistory, useTestEntriesQuery } from '@/hooks/useCycle';
import { cn } from '@/lib/utils';
import TestDisclaimer from './TestDisclaimer';
import TestEntryDialog from './TestEntryDialog';
import { testResultLabel, testTypeLabel } from './testLabels';

interface CycleTestsSectionProps {
  date: string;
  onPositivePregnancyTest: (testDay: string) => void;
}

export default function CycleTestsSection({
  date,
  onPositivePregnancyTest,
}: CycleTestsSectionProps) {
  const { t } = useTranslation();
  const { timezone, formatDate, formatTime } = usePreferences();
  // null = closed, 'new' = adding, otherwise the entry being edited
  const [editing, setEditing] = useState<SharedCycleTestEntry | 'new' | null>(
    null
  );
  const [showEarlier, setShowEarlier] = useState(false);

  const { data: cycles } = useCycleHistory();
  // The start of the cycle the selected day falls in, else the last 30 days.
  const cycleStart = (cycles ?? [])
    .map((c) => c.start_date)
    .filter((start) => compareDays(start, date) <= 0)
    .sort(compareDays)
    .pop();
  const from = cycleStart ?? addDays(date, -30);
  const { data: entries, isError } = useTestEntriesQuery(from, date);

  const dayEntries = (entries ?? []).filter((e) => e.entry_date === date);
  const earlier = (entries ?? []).filter((e) => e.entry_date !== date);
  const isFuture = compareDays(date, todayInZone(timezone)) > 0;

  const row = (entry: SharedCycleTestEntry, withDate: boolean) => (
    <li key={entry.id} className="space-y-0.5 border-t pt-2 text-sm">
      <div className="flex items-center gap-2">
        <span className="tabular-nums">
          {withDate ? `${formatDate(entry.entry_date)}, ` : ''}
          {formatTime(entry.tested_at, { asInstant: true })}
        </span>
        <span>{testTypeLabel(entry.test_type)}</span>
        <span
          className={cn(
            'rounded-full px-2 py-0.5 text-xs font-semibold',
            entry.result === 'peak' || entry.result === 'positive'
              ? 'bg-rose-600 text-white'
              : 'bg-muted text-muted-foreground'
          )}
        >
          {testResultLabel(entry.result)}
        </span>
        <span className="flex-1 text-muted-foreground">
          {entry.tc_ratio != null &&
            t('cycle.tests.ratioValue', 'T/C {{ratio}}', {
              ratio: entry.tc_ratio.toFixed(2),
            })}
        </span>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="h-8 w-8"
          aria-label={t('cycle.tests.editTitle', 'Edit test')}
          onClick={() => setEditing(entry)}
        >
          <Pencil className="h-4 w-4" />
        </Button>
      </div>
      {entry.notes && (
        <p className="text-xs text-muted-foreground">{entry.notes}</p>
      )}
    </li>
  );

  return (
    <section
      aria-label={t('cycle.tests.title', 'Tests')}
      className="space-y-3 rounded-xl border p-3"
    >
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium">{t('cycle.tests.title', 'Tests')}</p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={isFuture}
          onClick={() => setEditing('new')}
        >
          <Plus className="mr-1 h-4 w-4" />
          {t('cycle.tests.addTitle', 'Add test')}
        </Button>
      </div>

      {!entries ? (
        <p className="text-sm text-muted-foreground">
          {isError
            ? t('cycle.tests.loadError', 'Could not load tests.')
            : t('common.loading', 'Loading...')}
        </p>
      ) : dayEntries.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t('cycle.tests.empty', 'No tests logged.')}
        </p>
      ) : (
        <ul className="space-y-2">{dayEntries.map((e) => row(e, false))}</ul>
      )}

      {earlier.length > 0 && (
        <div className="space-y-2">
          <button
            type="button"
            aria-expanded={showEarlier}
            className="flex w-full items-center justify-between text-sm text-muted-foreground"
            onClick={() => setShowEarlier((v) => !v)}
          >
            {cycleStart
              ? t(
                  'cycle.tests.earlierCycle',
                  'Earlier this cycle ({{total}})',
                  {
                    total: earlier.length,
                  }
                )
              : t('cycle.tests.earlier', 'Earlier tests ({{total}})', {
                  total: earlier.length,
                })}
            {showEarlier ? (
              <ChevronUp className="h-4 w-4" />
            ) : (
              <ChevronDown className="h-4 w-4" />
            )}
          </button>
          {showEarlier && (
            <ul className="space-y-2">
              {[...earlier].reverse().map((e) => row(e, true))}
            </ul>
          )}
        </div>
      )}

      <TestDisclaimer />

      {editing !== null && (
        <TestEntryDialog
          date={date}
          entry={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onPositivePregnancyTest={onPositivePregnancyTest}
        />
      )}
    </section>
  );
}
