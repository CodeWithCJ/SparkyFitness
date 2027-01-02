import { useTranslation } from 'react-i18next';
import { MapPin } from 'lucide-react';
import type { GymResponse } from '@workspace/shared';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

interface WorkoutGymBarProps {
  gyms: readonly GymResponse[];
  gymId: string | null;
  onChange: (gymId: string | null) => void;
}

/** "At: Home", above the exercises of a workout. */
const WorkoutGymBar = ({ gyms, gymId, onChange }: WorkoutGymBarProps) => {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-2 text-sm">
      <MapPin className="h-4 w-4 text-muted-foreground" />
      <span className="text-muted-foreground">{t('gyms.at', 'At:')}</span>
      <Select
        value={gymId && gyms.some((gym) => gym.id === gymId) ? gymId : 'none'}
        onValueChange={(value) => onChange(value === 'none' ? null : value)}
      >
        <SelectTrigger
          className="h-8 w-auto min-w-32 gap-2"
          aria-label={t('gyms.chooseGym', 'Gym for this workout')}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {gyms.map((gym) => (
            <SelectItem key={gym.id} value={gym.id}>
              {gym.name}
            </SelectItem>
          ))}
          <SelectItem value="none">{t('gyms.noGym', 'No gym')}</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
};

export default WorkoutGymBar;
