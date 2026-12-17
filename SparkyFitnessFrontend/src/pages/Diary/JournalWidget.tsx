import { useTranslation } from 'react-i18next';
import { BookOpen } from 'lucide-react';
import JournalComposer from '@/components/journal/JournalComposer';
import JournalFeed from '@/components/journal/JournalFeed';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useActiveUser } from '@/contexts/ActiveUserContext';

interface JournalWidgetProps {
  date: string;
}

const JournalWidget = ({ date }: JournalWidgetProps) => {
  const { t } = useTranslation();
  const { hasWritePermission, activeUserId } = useActiveUser();
  const canWrite = hasWritePermission('diary');

  return (
    <Card className="h-full">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <BookOpen className="h-4 w-4" />
          {t('diary.journal.title', 'Journal')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {canWrite && <JournalComposer date={date} ownerUserId={activeUserId} />}
        <JournalFeed key={date} date={date} readOnly={!canWrite} />
      </CardContent>
    </Card>
  );
};

export default JournalWidget;
