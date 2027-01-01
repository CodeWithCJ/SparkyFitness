import { Suspense } from 'react';
import { View } from 'react-native';
import { useCSSVariable } from 'uniwind';
import {
  dashboardCardDefinition,
  type DashboardInstanceKey,
} from '../../constants/dashboardCards';
import Icon from '../Icon';

export default function DashboardCardPreview({
  cardKey,
  settings,
}: {
  cardKey: DashboardInstanceKey;
  settings?: unknown;
}) {
  const accent = useCSSVariable('--color-accent-primary') as string;
  const { preview, Preview, resolveSettings } =
    dashboardCardDefinition(cardKey);
  if (Preview)
    return (
      <Suspense fallback={null}>
        <Preview settings={resolveSettings?.(settings)} />
      </Suspense>
    );
  if (preview === 'ring') {
    return (
      <View
        className="flex-1 items-center justify-center rounded-lg bg-accent-primary/10"
        importantForAccessibility="no-hide-descendants"
      >
        <View
          className="w-[64%] aspect-square max-w-16 rounded-full border-4 border-control"
          style={{ borderTopColor: accent, borderRightColor: accent }}
        />
      </View>
    );
  }
  if (preview === 'progress') {
    return (
      <View
        className="flex-1 justify-center gap-1 px-2 rounded-lg bg-accent-primary/10"
        importantForAccessibility="no-hide-descendants"
      >
        {[65, 88, 42].map((progress) => (
          <View
            key={progress}
            className="h-1 rounded-full bg-control overflow-hidden"
          >
            <View
              className="h-full rounded-full bg-accent-primary"
              style={{ width: `${progress}%` }}
            />
          </View>
        ))}
      </View>
    );
  }
  if (preview === 'bars') {
    return (
      <View
        className="flex-1 flex-row items-end gap-1 p-2 rounded-lg bg-accent-primary/10"
        importantForAccessibility="no-hide-descendants"
      >
        {[35, 56, 42, 70, 88].map((progress) => (
          <View
            key={progress}
            className="flex-1 rounded-sm bg-accent-primary"
            style={{ height: `${progress}%` }}
          />
        ))}
      </View>
    );
  }
  return (
    <View
      className="flex-1 items-center justify-center rounded-lg bg-accent-primary/10"
      importantForAccessibility="no-hide-descendants"
    >
      <Icon name={preview} size={22} color={accent} />
    </View>
  );
}
