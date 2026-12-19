import React from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { Plus } from 'lucide-react';
import type { CustomReportResponse } from '@workspace/shared';
import { Button } from '@/components/ui/button';
import ConfirmationDialog from '@/components/ui/ConfirmationDialog';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import {
  useCustomReportList,
  useDeleteCustomReport,
} from '@/hooks/Reports/useCustomReports';
import { CustomReportBuilderDialog } from './CustomReportBuilderDialog';
import { CustomReportView } from './CustomReportView';

interface CustomReportsTabProps {
  startDate: string;
  endDate: string;
}

/**
 * Reports > Custom: the person's own saved charts. A report is a definition (which
 * series, grouped how, with what formulas); the date range is the one picked at the top
 * of Reports, like on every other tab. Owner-only, so nothing loads while acting on
 * someone's behalf.
 */
export default function CustomReportsTab({
  startDate,
  endDate,
}: CustomReportsTabProps) {
  const { t } = useTranslation();
  const { isActingOnBehalf } = useActiveUser();
  const {
    data: reports = [],
    isLoading,
    isError,
    refetch,
  } = useCustomReportList();
  const remove = useDeleteCustomReport();
  const [searchParams, setSearchParams] = useSearchParams();

  const [builderOpen, setBuilderOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<CustomReportResponse | null>(
    null
  );
  const [deleting, setDeleting] = React.useState<CustomReportResponse | null>(
    null
  );

  const selectedId = searchParams.get('report');
  const selected =
    reports.find((report) => report.id === selectedId) ?? reports[0] ?? null;

  const select = (id: string) =>
    setSearchParams(
      (prev) => {
        prev.set('report', id);
        return prev;
      },
      { replace: true }
    );

  const openNew = () => {
    setEditing(null);
    setBuilderOpen(true);
  };
  const openEdit = (report: CustomReportResponse) => {
    setEditing(report);
    setBuilderOpen(true);
  };

  if (isActingOnBehalf) {
    return (
      <Card>
        <CardContent className="pt-6 text-sm text-muted-foreground">
          {t(
            'reports.custom.ownerOnly',
            'Custom reports are personal, so they are only available on your own account.'
          )}
        </CardContent>
      </Card>
    );
  }

  const dialogs = (
    <>
      <CustomReportBuilderDialog
        open={builderOpen}
        onOpenChange={setBuilderOpen}
        report={editing}
        onSaved={(saved) => select(saved.id)}
      />
      <ConfirmationDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        onConfirm={() => {
          if (deleting) remove.mutate(deleting.id);
          setDeleting(null);
        }}
        variant="destructive"
        title={t('reports.custom.deleteTitle', 'Delete this report?')}
        description={t('reports.custom.deleteBody', {
          defaultValue:
            '"{{name}}" will be removed. Your data is not affected.',
          name: deleting?.name ?? '',
        })}
        confirmLabel={t('common.delete', 'Delete')}
      />
    </>
  );

  if (isLoading) {
    return (
      <div className="text-sm text-muted-foreground">
        {t('common.loading', 'Loading...')}
      </div>
    );
  }

  if (isError) {
    return (
      <Card>
        <CardContent className="space-y-3 pt-6 text-sm">
          <p>
            {t(
              'reports.custom.loadListFailed',
              "Couldn't load your saved reports."
            )}
          </p>
          <Button variant="outline" size="sm" onClick={() => refetch()}>
            {t('common.retry', 'Retry')}
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (reports.length === 0) {
    return (
      <>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {t('reports.custom.emptyTitle', 'Build your own report')}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <p className="text-muted-foreground">
              {t(
                'reports.custom.emptyBody',
                'Plot any of your metrics together, group them by day, week or month, and add a formula such as protein per kilo of body weight. Saved reports stay here and use the date range above.'
              )}
            </p>
            <Button onClick={openNew}>
              <Plus className="mr-1 h-4 w-4" />
              {t('reports.custom.createFirst', 'Create a report')}
            </Button>
          </CardContent>
        </Card>
        {dialogs}
      </>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-56">
          <Select value={selected?.id} onValueChange={select}>
            <SelectTrigger
              aria-label={t('reports.custom.pickReport', 'Choose a report')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {reports.map((report) => (
                <SelectItem key={report.id} value={report.id}>
                  {report.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button variant="outline" onClick={openNew}>
          <Plus className="mr-1 h-4 w-4" />
          {t('reports.custom.newReport', 'New report')}
        </Button>
      </div>
      {selected && (
        <CustomReportView
          key={selected.id}
          report={selected}
          startDate={startDate}
          endDate={endDate}
          onEdit={() => openEdit(selected)}
          onDelete={() => setDeleting(selected)}
        />
      )}
      {dialogs}
    </div>
  );
}
