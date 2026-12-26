import { Alert, Text, View } from 'react-native';
import Switch from '../ui/Switch';
import { useTranslation } from 'react-i18next';
import {
  dashboardCardDefinition,
  DEFAULT_DEMO_PRESENTATION,
} from '../../constants/dashboardCards';
import { useDiscreetMode } from '../../hooks/useDiscreetMode';
import type {
  DashboardCardInstance,
  DashboardPage,
} from '../../utils/dashboardLayout';
import SettingsRow, { SettingsRowGroup } from '../SettingsRow';
import Button from '../ui/Button';
import DashboardDemoCard from './DashboardDemoCard';
import DashboardCardPreview from './DashboardCardPreview';
import DashboardSheet from './DashboardSheet';

export default function DashboardCardSettings({
  page,
  card,
  destinations,
  onClose,
  onChange,
  onMove,
  onRemove,
  onTrends,
}: {
  page: DashboardPage;
  card: DashboardCardInstance;
  destinations: DashboardPage[];
  onClose: () => void;
  onChange: (card: DashboardCardInstance) => void;
  onMove: (pageId: string) => void;
  onRemove: () => void;
  onTrends: () => void;
}) {
  const { t } = useTranslation();
  const { discreetMode } = useDiscreetMode();
  const definition = dashboardCardDefinition(card.cardKey);
  const title =
    card.cardKey === 'cycle' && discreetMode
      ? t('dashboardSettings.wellness', { defaultValue: 'Wellness' })
      : definition.title(t);
  const settings = card.settings ?? DEFAULT_DEMO_PRESENTATION;
  const allowRemove = page.cards.length > 1;
  return (
    <DashboardSheet title={title} onClose={onClose}>
      <View className="h-28">
        {definition.presentation ? (
          <DashboardDemoCard settings={settings} />
        ) : (
          <DashboardCardPreview cardKey={card.cardKey} />
        )}
      </View>
      <Text className="text-text-secondary">{definition.description(t)}</Text>
      {definition.presentation && (
        <SettingsRowGroup
          title={t('dashboardPages.presentation', {
            defaultValue: 'Chart display',
          })}
        >
          <SettingsRow
            title={t('dashboardPages.line', { defaultValue: 'Line chart' })}
            rightAccessory={
              <Switch
                accessibilityLabel={t('dashboardPages.line', {
                  defaultValue: 'Line chart',
                })}
                value={settings.display === 'line'}
                onValueChange={(line) =>
                  onChange({
                    ...card,
                    settings: { ...settings, display: line ? 'line' : 'bars' },
                  })
                }
              />
            }
          />
          <SettingsRow
            title={t('dashboardPages.values', { defaultValue: 'Show values' })}
            rightAccessory={
              <Switch
                accessibilityLabel={t('dashboardPages.values', {
                  defaultValue: 'Show values',
                })}
                value={settings.values}
                onValueChange={(values) =>
                  onChange({ ...card, settings: { ...settings, values } })
                }
              />
            }
          />
          <SettingsRow
            title={t('dashboardPages.labels', { defaultValue: 'Show labels' })}
            rightAccessory={
              <Switch
                accessibilityLabel={t('dashboardPages.labels', {
                  defaultValue: 'Show labels',
                })}
                value={settings.labels}
                onValueChange={(labels) =>
                  onChange({ ...card, settings: { ...settings, labels } })
                }
              />
            }
          />
        </SettingsRowGroup>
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
