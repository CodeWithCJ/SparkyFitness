import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useActiveUser } from '@/contexts/ActiveUserContext';

/** The Exercises page's way into the training calendar. */
const TrainingCalendarEntry = () => {
  const { t } = useTranslation();
  const { hasPermission } = useActiveUser();
  if (!hasPermission('reports')) return null;
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle>
          {t('trainingCalendar.title', 'Training calendar')}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center justify-between gap-3 pt-0">
        <p className="text-sm text-muted-foreground">
          {t(
            'trainingCalendar.entry.description',
            'See your runs and lifting sessions together, what you did, and which days work against each other.'
          )}
        </p>
        <Button asChild variant="outline">
          <Link to="/exercises/training-calendar">
            {t('trainingCalendar.entry.open', 'Open training calendar')}
          </Link>
        </Button>
      </CardContent>
    </Card>
  );
};

export default TrainingCalendarEntry;
