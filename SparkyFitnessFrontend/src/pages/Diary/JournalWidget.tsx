import JournalComposer from '@/components/journal/JournalComposer';
import JournalFeed from '@/components/journal/JournalFeed';
import { useActiveUser } from '@/contexts/ActiveUserContext';

interface JournalWidgetProps {
  date: string;
}

const JournalWidget = ({ date }: JournalWidgetProps) => {
  const { hasWritePermission } = useActiveUser();
  const canWrite = hasWritePermission('diary');

  return (
    <div className="space-y-4">
      {canWrite && <JournalComposer date={date} />}
      <JournalFeed key={date} date={date} readOnly={!canWrite} />
    </div>
  );
};

export default JournalWidget;
