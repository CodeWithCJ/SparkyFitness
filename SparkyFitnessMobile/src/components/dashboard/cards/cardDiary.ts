import type { DashboardNavigation } from './defineDashboardCard';
import {
  useDiaryDateStore,
  type DiarySection,
} from '../../../stores/diaryDateStore';

export function openCardDiary(
  navigation: DashboardNavigation,
  date: string,
  section: DiarySection
) {
  useDiaryDateStore.getState().openSection(date, section);
  navigation.navigate('Tabs', {
    screen: 'Diary',
    params: { selectedDate: date },
  });
}
