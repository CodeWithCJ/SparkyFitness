import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { isInjuryOpen } from '@workspace/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import { useInjuries } from '@/hooks/Injuries/useInjuries';
import InjuryDialog from './InjuryDialog';
import { injuryName } from './labels';
import SafetyNote from './SafetyNote';

const InjuriesList = () => {
  const { t } = useTranslation();
  const injuries = useInjuries();
  const [adding, setAdding] = useState(false);
  const records = injuries.data ?? [];

  return (
    <div className="container mx-auto max-w-3xl space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">
          {t('injuries.title', 'Injuries')}
        </h1>
        <Button onClick={() => setAdding(true)}>
          <Plus className="mr-2 h-4 w-4" />
          {t('injuries.add', 'Add injury')}
        </Button>
      </div>

      {injuries.isLoading ? (
        <Skeleton className="h-48 w-full" />
      ) : injuries.isError ? (
        <Card>
          <CardContent
            role="alert"
            className="py-10 text-center text-destructive"
          >
            {t('injuries.loadFailed', 'Could not load your injuries.')}
          </CardContent>
        </Card>
      ) : records.length === 0 ? (
        <Card>
          <CardContent className="py-10 text-center text-muted-foreground">
            {t(
              'injuries.empty',
              'No injuries recorded. Add one to follow how it feels over time.'
            )}
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-0">
            <ul className="divide-y">
              {records.map((injury) => (
                <li key={injury.id}>
                  <Link
                    to={`/injuries/${injury.id}`}
                    className="flex items-center justify-between gap-2 p-3 hover:bg-muted/50"
                  >
                    <div>
                      <div className="font-medium">{injuryName(t, injury)}</div>
                      <div className="text-xs text-muted-foreground">
                        {t('injuries.since', 'Since {{date}}', {
                          date: injury.started_on,
                        })}
                        {injury.latest_checkin
                          ? ` · ${t('injuries.lastRating', 'Last {{pain}} of 10 on {{date}}', { pain: injury.latest_checkin.pain, date: injury.latest_checkin.entry_date })}`
                          : ''}
                      </div>
                    </div>
                    <Badge
                      variant={isInjuryOpen(injury) ? 'default' : 'secondary'}
                    >
                      {isInjuryOpen(injury)
                        ? t('injuries.status.open', 'Open')
                        : t('injuries.status.recovered', 'Recovered')}
                    </Badge>
                  </Link>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <SafetyNote />
      {adding && (
        <InjuryDialog injury={null} onClose={() => setAdding(false)} />
      )}
    </div>
  );
};

/** Owner-only: someone acting for the person is told so instead. */
const Injuries = () => {
  const { t } = useTranslation();
  const { isActingOnBehalf } = useActiveUser();
  if (isActingOnBehalf) {
    return (
      <p className="container mx-auto max-w-3xl p-4 text-muted-foreground">
        {t(
          'injuries.ownerOnly',
          'Injuries are private to the person who logged them.'
        )}
      </p>
    );
  }
  return <InjuriesList />;
};

export default Injuries;
