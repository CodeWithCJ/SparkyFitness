import React from 'react';
import { Alert, Text, TextInput, View } from 'react-native';
import Switch from '../ui/Switch';
import { useTranslation } from 'react-i18next';
import {
  dashboardCardDefinition,
  DEFAULT_DEMO_PRESENTATION,
} from '../../constants/dashboardCards';
import { useDiscreetMode } from '../../hooks/useDiscreetMode';
import {
  canPlace,
  type DashboardCardInstance,
  type DashboardPage,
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
  const [row, setRow] = React.useState('');
  const [column, setColumn] = React.useState('');
  const { discreetMode } = useDiscreetMode();
  const definition = dashboardCardDefinition(card.cardKey);
  const title =
    card.cardKey === 'cycle' && discreetMode
      ? t('dashboardSettings.wellness', { defaultValue: 'Wellness' })
      : definition.title(t);
  const settings = card.settings ?? DEFAULT_DEMO_PRESENTATION;
  const allowRemove = page.cards.length > 1;
  const moveOptions = [
    [
      t('dashboardPages.moveUp', { defaultValue: 'Move up' }),
      { row: card.row - 1 },
    ],
    [
      t('dashboardPages.moveDown', { defaultValue: 'Move down' }),
      { row: card.row + 1 },
    ],
    [
      t('dashboardPages.moveLeft', { defaultValue: 'Move left' }),
      { column: card.column - 1 },
    ],
    [
      t('dashboardPages.moveRight', { defaultValue: 'Move right' }),
      { column: card.column + 1 },
    ],
  ] as const;
  const sizeOptions = [
    [
      t('dashboardPages.narrower', { defaultValue: 'Narrower' }),
      { columnSpan: card.columnSpan - 1 },
    ],
    [
      t('dashboardPages.wider', { defaultValue: 'Wider' }),
      { columnSpan: card.columnSpan + 1 },
    ],
    [
      t('dashboardPages.shorter', { defaultValue: 'Shorter' }),
      { rowSpan: card.rowSpan - 1 },
    ],
    [
      t('dashboardPages.taller', { defaultValue: 'Taller' }),
      { rowSpan: card.rowSpan + 1 },
    ],
  ] as const;
  const options =
    definition.heightMode === 'grid'
      ? [...moveOptions, ...sizeOptions]
      : moveOptions;
  const destination = {
    ...card,
    row: row.trim() ? Number(row) - 1 : card.row,
    column: column.trim() ? Number(column) - 1 : card.column,
  };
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
      <View className="flex-row flex-wrap gap-2">
        {options.map(([label, change]) => {
          const candidate = { ...card, ...change };
          return (
            <Button
              accessibilityRole="button"
              key={label}
              variant="secondary"
              disabled={!canPlace(candidate, page.cards)}
              onPress={() => onChange(candidate)}
            >
              {label}
            </Button>
          );
        })}
      </View>
      <View className="flex-row items-center flex-wrap gap-2">
        <TextInput
          className="min-w-20 rounded-xl bg-raised p-3 text-text-primary"
          accessibilityLabel={t('dashboardPages.row', { defaultValue: 'Row' })}
          placeholder={t('dashboardPages.row', { defaultValue: 'Row' })}
          keyboardType="number-pad"
          value={row}
          onChangeText={setRow}
        />
        {definition.heightMode === 'grid' && (
          <TextInput
            className="min-w-20 rounded-xl bg-raised p-3 text-text-primary"
            accessibilityLabel={t('dashboardPages.column', {
              defaultValue: 'Column',
            })}
            placeholder={t('dashboardPages.column', { defaultValue: 'Column' })}
            keyboardType="number-pad"
            value={column}
            onChangeText={setColumn}
          />
        )}
        <Button
          accessibilityRole="button"
          variant="secondary"
          disabled={
            !canPlace(destination, page.cards) ||
            (!row.trim() && !column.trim())
          }
          onPress={() => {
            onChange(destination);
            setRow('');
            setColumn('');
          }}
        >
          {t('dashboardPages.place', { defaultValue: 'Place card' })}
        </Button>
      </View>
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
