import { Suspense } from 'react';
import { dashboardCardDefinition } from '../../constants/dashboardCards';
import {
  dashboardCardContext,
  type DashboardCardInstance,
} from '../../utils/dashboardLayout';
import type { DashboardNavigation } from './cards/defineDashboardCard';

export default function DashboardCardHost({
  card,
  date,
  isConnected,
  navigation,
}: {
  card: DashboardCardInstance;
  date: string;
  isConnected: boolean;
  navigation: DashboardNavigation;
}) {
  const { View, onPress, resolveSettings } = dashboardCardDefinition(
    card.cardKey
  );
  if (!View) return null;
  const context = dashboardCardContext(card, date, isConnected);
  return (
    <Suspense fallback={null}>
      <View
        {...context}
        navigation={navigation}
        settings={resolveSettings?.(card.settings)}
        onPress={onPress && (() => onPress(navigation, context))}
      />
    </Suspense>
  );
}
