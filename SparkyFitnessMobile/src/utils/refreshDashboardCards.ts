import {
  hashKey,
  type QueryClient,
  type QueryKey,
} from '@tanstack/react-query';
import { dashboardCardDefinition } from '../constants/dashboardCards';
import {
  dashboardCardContext,
  type DashboardCardInstance,
} from './dashboardLayout';

export function refreshDashboardCards(
  cards: readonly DashboardCardInstance[],
  date: string,
  queryClient: QueryClient,
  sharedKeys: readonly QueryKey[] = []
) {
  const keys = new Map(sharedKeys.map((key) => [hashKey(key), key]));
  const callbacks = cards.flatMap((card) => {
    const { refreshKeys, refresh } = dashboardCardDefinition(card.cardKey);
    const context = dashboardCardContext(card, date, true);
    for (const key of refreshKeys?.(context) ?? []) keys.set(hashKey(key), key);
    return refresh ? [refresh({ ...context, queryClient })] : [];
  });
  return Promise.all([
    ...callbacks,
    ...Array.from(keys.values(), (queryKey) =>
      queryClient.invalidateQueries({ queryKey, type: 'active' })
    ),
  ]);
}
