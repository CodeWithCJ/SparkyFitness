import { Suspense, useState, type ReactNode } from 'react';
import {
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import type { FeatureKey } from '@workspace/shared';
import {
  DASHBOARD_INSTANCE_KEYS,
  dashboardCardDefinition,
  usesIntrinsicDashboardHeight,
  type DashboardInstanceKey,
} from '../../constants/dashboardCards';
import { useDashboardCards } from '../../hooks/useDashboardCards';
import { useDiscreetMode } from '../../hooks/useDiscreetMode';
import type { DashboardCardInstance } from '../../utils/dashboardLayout';
import { formatDate } from '../../utils/dateUtils';
import { useAppLocale } from '../../localization';
import { DASHBOARD_TWO_COLUMN_MIN_WIDTH } from '../ReadableWidthLayout';
import SegmentedControl from '../SegmentedControl';
import Button from '../ui/Button';
import DashboardGrid from './DashboardGrid';
import { renderDashboardCardExample } from './dashboardCardExamples';
import type { DashboardNavigation } from './cards/defineDashboardCard';

type GalleryProps = {
  date: string;
  isConnected: boolean;
  isOffline: boolean;
  isFeatureOn: (feature: FeatureKey) => boolean;
  routinesExplicitlyOn: boolean;
  navigation: DashboardNavigation;
};

function cardInstances(cardKey: DashboardInstanceKey, settings: unknown) {
  const { minSize, maxSize } = dashboardCardDefinition(cardKey);
  const cards: DashboardCardInstance[] = [];
  for (
    let columnSpan = minSize.columnSpan;
    columnSpan <= maxSize.columnSpan;
    columnSpan++
  ) {
    for (let rowSpan = minSize.rowSpan; rowSpan <= maxSize.rowSpan; rowSpan++) {
      cards.push({
        id: `inspector-${cardKey}-${columnSpan}x${rowSpan}`,
        cardKey,
        column: 0,
        row: 0,
        columnSpan,
        rowSpan,
        settings,
      });
    }
  }
  return cards;
}

function CardSizes({
  cards,
  renderCard,
  empty,
}: {
  cards: DashboardCardInstance[];
  renderCard: (card: DashboardCardInstance) => ReactNode;
  empty: string;
}) {
  const { t } = useTranslation();
  const { width } = useWindowDimensions();
  return (
    <View className="gap-4">
      {cards.map((card) => (
        <View key={card.id} className="gap-2">
          <Text
            accessibilityRole="header"
            className="text-sm font-semibold text-text-secondary"
          >
            {usesIntrinsicDashboardHeight(card)
              ? t('dashboardCardGallery.intrinsicSize', {
                  defaultValue: '{{columns}} columns · auto height',
                  columns: card.columnSpan,
                })
              : t('dashboardCardGallery.gridSize', {
                  defaultValue: '{{columns}} × {{rows}}',
                  columns: card.columnSpan,
                  rows: card.rowSpan,
                })}
          </Text>
          <View pointerEvents="none">
            <DashboardGrid
              cards={[card]}
              wide={width >= DASHBOARD_TWO_COLUMN_MIN_WIDTH}
              renderCard={renderCard}
              empty={<Text className="text-text-secondary">{empty}</Text>}
            />
          </View>
        </View>
      ))}
    </View>
  );
}

function LiveCardSizes({
  cards,
  date,
  isConnected,
  isOffline,
  isFeatureOn,
  routinesExplicitlyOn,
  navigation,
}: GalleryProps & { cards: DashboardCardInstance[] }) {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const {
    renderCard,
    isLoading,
    isPreferencesLoading,
    isError,
    isPreferencesError,
  } = useDashboardCards({
    cards,
    selectedDate: date,
    isConnected,
    isOffline,
    isFeatureOn,
    routinesExplicitlyOn,
    navigation,
  });
  let status = t('dashboardCardGallery.noLiveCard', {
    defaultValue: 'This card is hidden for the selected day or connection.',
  });
  if ((!isConnected && !isOffline) || isError || isPreferencesError) {
    status = t('dashboardCardGallery.dataUnavailable', {
      defaultValue: 'Live data is unavailable.',
    });
  } else if (isLoading || isPreferencesLoading) {
    status = t('dashboardCardGallery.loading', {
      defaultValue: 'Loading card data…',
    });
  }
  return (
    <View className="gap-3">
      <Text className="text-sm text-text-secondary">
        {formatDate(date, locale)}
      </Text>
      <CardSizes cards={cards} renderCard={renderCard} empty={status} />
    </View>
  );
}

export default function DashboardCardGallery(liveProps: GalleryProps) {
  const { t } = useTranslation();
  const { discreetMode } = useDiscreetMode();
  const [cardKey, setCardKey] = useState<DashboardInstanceKey>(
    DASHBOARD_INSTANCE_KEYS[0]
  );
  const [mode, setMode] = useState<'sample' | 'live'>('sample');
  const [drafts, setDrafts] = useState<
    Partial<Record<DashboardInstanceKey, unknown>>
  >({});
  const { Sample, Editor, resolveSettings, parseSettings } =
    dashboardCardDefinition(cardKey);
  const cards = cardInstances(cardKey, drafts[cardKey]);
  const settings = resolveSettings?.(drafts[cardKey]);

  if (!__DEV__) return null;

  return (
    <View className="gap-4">
      <View className="border-b border-border-subtle">
        <ScrollView
          horizontal
          contentContainerClassName="gap-2 py-2"
          accessibilityRole="tablist"
        >
          {DASHBOARD_INSTANCE_KEYS.map((key) => {
            const label =
              key === 'cycle' && discreetMode
                ? t('dashboardSettings.wellness', {
                    defaultValue: 'Wellness',
                  })
                : dashboardCardDefinition(key).title(t);
            return (
              <Pressable
                key={key}
                accessibilityRole="tab"
                accessibilityState={{ selected: key === cardKey }}
                className={`min-h-11 justify-center rounded-full px-3 ${key === cardKey ? 'bg-accent-primary/15' : 'bg-raised'}`}
                onPress={() => setCardKey(key)}
              >
                <Text
                  className={`text-sm font-semibold ${key === cardKey ? 'text-text-link' : 'text-text-primary'}`}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
      <SegmentedControl
        activeKey={mode}
        onSelect={setMode}
        comfortable
        segments={[
          {
            key: 'sample',
            label: t('dashboardPages.sampleData', {
              defaultValue: 'Sample data',
            }),
          },
          {
            key: 'live',
            label: t('dashboardCardGallery.liveData', {
              defaultValue: 'Live data',
            }),
          },
        ]}
      />
      {Editor && (
        <View className="gap-2 rounded-xl bg-background p-3">
          <Text
            accessibilityRole="header"
            className="text-base font-semibold text-text-primary"
          >
            {t('dashboardCardGallery.previewSettings', {
              defaultValue: 'Preview settings',
            })}
          </Text>
          <Suspense fallback={null}>
            <Editor
              key={cardKey}
              settings={settings}
              onChange={(next) => {
                const parsed = parseSettings?.(next);
                if (parsed !== undefined)
                  setDrafts((current) => ({ ...current, [cardKey]: parsed }));
              }}
            />
          </Suspense>
          {drafts[cardKey] !== undefined && (
            <Button
              accessibilityRole="button"
              variant="ghost"
              onPress={() =>
                setDrafts((current) => ({ ...current, [cardKey]: undefined }))
              }
            >
              {t('dashboardCardGallery.resetSettings', {
                defaultValue: 'Reset preview settings',
              })}
            </Button>
          )}
        </View>
      )}
      {mode === 'live' ? (
        <LiveCardSizes key={cardKey} cards={cards} {...liveProps} />
      ) : (
        <CardSizes
          cards={cards}
          renderCard={(card) =>
            Sample &&
            !(
              cardKey === 'dailyScores' && usesIntrinsicDashboardHeight(card)
            ) ? (
              <Suspense fallback={null}>
                <Sample date={liveProps.date} size={card} settings={settings} />
              </Suspense>
            ) : (
              renderDashboardCardExample(card, liveProps.date)
            )
          }
          empty={t('dashboardCardGallery.noSample', {
            defaultValue: 'No sample data is available for this card.',
          })}
        />
      )}
    </View>
  );
}
