import { Suspense } from 'react';
import { Alert, Text, View, useWindowDimensions } from 'react-native';
import { useTranslation } from 'react-i18next';
import { dashboardCardDefinition } from '../../constants/dashboardCards';
import { useDiscreetMode } from '../../hooks/useDiscreetMode';
import type {
  DashboardCardInstance,
  DashboardPage,
} from '../../utils/dashboardLayout';
import {
  DASHBOARD_COLUMNS,
  DASHBOARD_ROW_HEIGHT,
} from '../../utils/dashboardLayout';
import SettingsRow, { SettingsRowGroup } from '../SettingsRow';
import Button from '../ui/Button';
import DashboardCardPreview from './DashboardCardPreview';
import DashboardSheet from './DashboardSheet';

export default function DashboardCardSettings({
  page,
  card,
  date,
  destinations,
  onClose,
  onChange,
  onMove,
  onRemove,
  onTrends,
}: {
  page: DashboardPage;
  card: DashboardCardInstance;
  date: string;
  destinations: DashboardPage[];
  onClose: () => void;
  onChange: (card: DashboardCardInstance) => void;
  onMove: (pageId: string) => void;
  onRemove: () => void;
  onTrends: () => void;
}) {
  const { t } = useTranslation();
  const { width } = useWindowDimensions();
  const { discreetMode } = useDiscreetMode();
  const definition = dashboardCardDefinition(card.cardKey);
  const title =
    card.cardKey === 'cycle' && discreetMode
      ? t('dashboardSettings.wellness', { defaultValue: 'Wellness' })
      : definition.title(t);
  const { Editor, Sample, resolveSettings, parseSettings } = definition;
  const allowRemove = page.cards.length > 1;
  return (
    <DashboardSheet title={title} onClose={onClose}>
      {Sample ? (
        <View className="items-center gap-1">
          <Text className="text-sm font-semibold text-text-secondary">
            {t('dashboardPages.sampleData', { defaultValue: 'Sample data' })}
          </Text>
          <View
            style={{
              width: ((width - 32) * card.columnSpan) / DASHBOARD_COLUMNS - 8,
              height: card.rowSpan * DASHBOARD_ROW_HEIGHT - 8,
            }}
          >
            <Suspense fallback={null}>
              <Sample
                date={date}
                size={card}
                settings={resolveSettings?.(card.settings)}
              />
            </Suspense>
          </View>
        </View>
      ) : (
        <View className="h-28">
          <DashboardCardPreview
            cardKey={card.cardKey}
            settings={card.settings}
          />
        </View>
      )}
      <Text className="text-text-secondary">{definition.description(t)}</Text>
      {Editor && (
        <Suspense fallback={null}>
          <Editor
            settings={resolveSettings?.(card.settings)}
            onChange={(next) => {
              const settings = parseSettings?.(next);
              if (settings !== undefined) onChange({ ...card, settings });
            }}
          />
        </Suspense>
      )}
      {card.cardKey === 'healthTrends' && (
        <Button
          accessibilityRole="button"
          variant="secondary"
          onPress={onTrends}
        >
          {t('dashboardSettings.healthTrends', {
            defaultValue: 'Health Trends',
          })}
        </Button>
      )}
      {allowRemove && destinations.length > 0 && (
        <SettingsRowGroup
          title={t('dashboardPages.moveToPage', {
            defaultValue: 'Move to another page',
          })}
        >
          {destinations.map((destination) => (
            <SettingsRow
              key={destination.id}
              title={
                destination.name ||
                t('dashboardPages.home', { defaultValue: 'Home' })
              }
              disabled={destination.cards.some(
                (item) => item.cardKey === card.cardKey
              )}
              onPress={() => onMove(destination.id)}
            />
          ))}
        </SettingsRowGroup>
      )}
      {!allowRemove && (
        <Text className="text-text-secondary">
          {t('dashboardPages.keepCard', {
            defaultValue: 'Keep at least one card on each page.',
          })}
        </Text>
      )}
      <View className="flex-row flex-wrap justify-between">
        <Button
          accessibilityRole="button"
          variant="destructive"
          disabled={!allowRemove}
          onPress={() =>
            Alert.alert(
              t('dashboardPages.removeCard', {
                defaultValue: 'Remove from page',
              }),
              title,
              [
                {
                  text: t('common.cancel', { defaultValue: 'Cancel' }),
                  style: 'cancel',
                },
                {
                  text: t('dashboardPages.removeCard', {
                    defaultValue: 'Remove from page',
                  }),
                  style: 'destructive',
                  onPress: onRemove,
                },
              ]
            )
          }
        >
          {t('dashboardPages.removeCard', { defaultValue: 'Remove from page' })}
        </Button>
        <Button accessibilityRole="button" onPress={onClose}>
          {t('common.done', { defaultValue: 'Done' })}
        </Button>
      </View>
    </DashboardSheet>
  );
}
