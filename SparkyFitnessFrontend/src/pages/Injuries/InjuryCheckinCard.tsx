import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { Injury } from '@workspace/shared';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import PainCheckin from './PainCheckin';

/** The Diary card: one question per open injury, for the day shown. */
const InjuryCheckinCard = ({
  injuries,
  date,
}: {
  injuries: Injury[];
  date: string;
}) => {
  const { t } = useTranslation();
  return (
    <Card className="h-full overflow-auto">
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle>{t('injuries.title', 'Injuries')}</CardTitle>
        <Link to="/injuries" className="text-sm underline">
          {t('injuries.view', 'View')}
        </Link>
      </CardHeader>
      <CardContent className="space-y-4">
        {injuries.map((injury) => (
          <PainCheckin
            key={`${injury.id}-${date}`}
            injury={injury}
            date={date}
          />
        ))}
      </CardContent>
    </Card>
  );
};

export default InjuryCheckinCard;
