import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Pressable,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import {
  usePreventRemove,
  type NavigationAction,
} from '@react-navigation/native';
import { isShownByFeature } from '@workspace/shared';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCSSVariable } from 'uniwind';
import DashboardCanvas from '../components/dashboard/DashboardCanvas';
import DashboardCardPicker from '../components/dashboard/DashboardCardPicker';
import DashboardCardSettings from '../components/dashboard/DashboardCardSettings';
import DashboardIdentitySheet from '../components/dashboard/DashboardIdentitySheet';
import { DashboardIcon } from '../components/dashboard/DashboardPageBar';
import { DASHBOARD_TWO_COLUMN_MIN_WIDTH } from '../components/ReadableWidthLayout';
import FeaturesOffNotice from '../components/FeaturesOffNotice';
import Button from '../components/ui/Button';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import Icon from '../components/Icon';
import {
  dashboardCardDefinition,
  type DashboardInstanceKey,
} from '../constants/dashboardCards';
import { useDashboardCards } from '../hooks/useDashboardCards';
import { useMobileFeatures } from '../hooks/useMobileFeatures';
import { useServerConnection } from '../hooks/useServerConnection';
import { useScreenHeader } from '../hooks/useScreenHeader';
import {
  cleanDashboardImages,
  deleteDashboardImage,
} from '../services/dashboardImages';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import { useDiaryDateStore } from '../stores/diaryDateStore';
import type { RootStackScreenProps } from '../types/navigation';
import {
  canPlace,
  canAddDashboardCard,
  firstFree,
  HOME_ICON,
  moveDashboardCard,
  newDashboardCard,
  reorderDashboardCards,
  type DashboardCardInstance,
  type DashboardPage,
} from '../utils/dashboardLayout';
import { newUuid } from '../utils/ids';

export default function DashboardPageEditorScreen({
  route,
  navigation,
}: RootStackScreenProps<'DashboardPageEditor'>) {
  const { t } = useTranslation();
  const { isEnabled } = useMobileFeatures();
  const { isConnected, status } = useServerConnection();
  const selectedDate = useDiaryDateStore((state) => state.selectedDate);
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const activeWorkoutPadding = useActiveWorkoutBarPadding('stack');
  const accent = useCSSVariable('--color-text-link') as string;
  const routePageId = route.params?.pageId;
  const [base] = useState(
    () => useAppPreferencesStore.getState().dashboardLayout.pages
  );
  const [initial] = useState<DashboardPage>(
    () =>
      base.find((item) => item.id === routePageId) ?? {
        id: newUuid(),
        name: '',
        icon: HOME_ICON,
        cards: [],
      }
  );
  const pageId = base.some((item) => item.id === initial.id)
    ? initial.id
    : undefined;
  const [page, setPage] = useState(initial);
  const [movedPages, setMovedPages] = useState<DashboardPage[]>([]);
  const [selected, setSelected] = useState<string>();
  const [sheet, setSheet] = useState<
    'identity' | 'picker' | 'settings' | undefined
  >(pageId ? undefined : 'identity');
  const [leaving, setLeaving] = useState(false);
  const [saving, setSaving] = useState(false);
  const writing = useRef(false);
  const action = useRef<NavigationAction | undefined>(undefined);
  const stagedImages = useRef(new Set<string>());
  const updateLayout = useAppPreferencesStore(
    (state) => state.updateDashboardLayout
  );
  const home = t('dashboardPages.home', { defaultValue: 'Home' });
  const title =
    page.name ||
    (pageId ? home : t('dashboardPages.unnamed', { defaultValue: 'New page' }));
  const visibleCards = page.cards.filter(({ cardKey }) =>
    isShownByFeature(dashboardCardDefinition(cardKey).feature, isEnabled)
  );
  const { renderCard } = useDashboardCards({
    cards: visibleCards.filter(
      ({ cardKey }) => !dashboardCardDefinition(cardKey).Sample
    ),
    selectedDate,
    isConnected,
    isOffline: status === 'unreachable',
    isFeatureOn: isEnabled,
    navigation,
  });
  const selectedCard = visibleCards.find((card) => card.id === selected);
  const destinations = base
    .filter((item) => item.id !== page.id)
    .map((item) => movedPages.find((moved) => moved.id === item.id) ?? item);
  const dirty = page !== initial || movedPages.length > 0;
  useEffect(() => {
    const images = stagedImages.current;
    return () => {
      const committed = new Set(
        useAppPreferencesStore
          .getState()
          .dashboardLayout.pages.flatMap(({ icon }) =>
            icon.type === 'image' ? [icon.id] : []
          )
      );
      for (const id of images) if (!committed.has(id)) deleteDashboardImage(id);
    };
  }, []);
  useEffect(() => {
    if (!leaving) return;
    if (action.current) navigation.dispatch(action.current);
    else navigation.goBack();
  }, [leaving, navigation]);
  usePreventRemove(dirty && !leaving, ({ data }) => {
    if (writing.current) return;
    Alert.alert(
      t('dashboardPages.discardTitle', {
        defaultValue: 'Discard page changes?',
      }),
      undefined,
      [
        {
          text: t('dashboardPages.continueEditing', {
            defaultValue: 'Continue editing',
          }),
          style: 'cancel',
        },
        {
          text: t('dashboardPages.discard', { defaultValue: 'Discard' }),
          style: 'destructive',
          onPress: () => {
            action.current = data.action;
            setLeaving(true);
          },
        },
      ]
    );
  });
  const complete = async () => {
    if (
      writing.current ||
      !title.trim() ||
      !page.cards.length ||
      (!pageId && !page.name.trim())
    )
      return;
    if (!dirty) {
      setLeaving(true);
      return;
    }
    writing.current = true;
    setSaving(true);
    try {
      const savedPage = { ...page, name: title };
      await updateLayout((layout) => {
        const changes = new Map(
          [...movedPages, savedPage].map((item) => [item.id, item])
        );
        for (const original of base) {
          if (changes.has(original.id) && !layout.pages.includes(original)) {
            throw new Error('Dashboard page changed while editing');
          }
        }
        const pages = layout.pages.map((item) => changes.get(item.id) ?? item);
        if (!pageId) pages.push(savedPage);
        for (const changed of changes.values()) {
          const others = pages.filter(({ id }) => id !== changed.id);
          for (const card of changed.cards) {
            if (
              !canAddDashboardCard(
                card.cardKey,
                { ...changed, cards: [] },
                others
              )
            ) {
              throw new Error('Dashboard card already exists on another page');
            }
          }
        }
        return { ...layout, pages, isCustomized: true };
      });
      cleanDashboardImages(
        useAppPreferencesStore.getState().dashboardLayout.pages
      );
      setLeaving(true);
    } catch {
      Alert.alert(
        t('dashboardPages.saveError', {
          defaultValue: 'Could not save your Dashboard layout.',
        })
      );
    } finally {
      writing.current = false;
      setSaving(false);
    }
  };
  const header = useScreenHeader({
    title,
    left: { kind: 'back' },
    right: {
      kind: 'primary',
      label: t('common.done', { defaultValue: 'Done' }),
      disabled: !page.cards.length || (!pageId && !page.name.trim()),
      busy: saving,
      onPress: () => void complete(),
    },
  });
  const close = () => setSheet(undefined);
  const modifyCard = (card: DashboardCardInstance) => {
    setPage((current) =>
      canPlace(card, current.cards)
        ? {
            ...current,
            cards: current.cards.map((item) =>
              item.id === card.id ? card : item
            ),
          }
        : current
    );
  };
  const reorderCard = (target: DashboardCardInstance) => {
    setPage((current) => {
      const visibleIds = new Set(
        current.cards
          .filter(({ cardKey }) =>
            isShownByFeature(
              dashboardCardDefinition(cardKey).feature,
              isEnabled
            )
          )
          .map(({ id }) => id)
      );
      const cards = reorderDashboardCards(current.cards, target, visibleIds);
      return cards ? { ...current, cards } : current;
    });
  };
  const addCard = (key: DashboardInstanceKey) => {
    if (!canAddDashboardCard(key, page, destinations)) return;
    const placement = firstFree(newDashboardCard(key), page.cards);
    if (!placement) return;
    setPage({ ...page, cards: [...page.cards, placement] });
    setSelected(placement.id);
    close();
  };
  const moveCard = (id: string) => {
    const destination = destinations.find((item) => item.id === id);
    if (!selectedCard || !destination) return;
    const moved = moveDashboardCard(page, destination, selectedCard);
    if (!moved) return;
    setPage(moved[0]);
    setMovedPages((current) => [
      ...current.filter((item) => item.id !== id),
      moved[1],
    ]);
    close();
  };
  const manage = () => {
    close();
    navigation.navigate('FeatureSettings');
  };
  return (
    <View className="flex-1 bg-background">
      {header}
      <View className="px-4 pt-3">
        <Pressable
          accessibilityRole="button"
          onPress={() => setSheet('identity')}
          className="flex-row items-center gap-3 p-3 rounded-xl bg-surface"
        >
          <DashboardIcon icon={page.icon} />
          <Text className="flex-1 text-text-primary font-semibold">
            {t('dashboardPages.identity', {
              defaultValue: 'Page name and icon',
            })}
          </Text>
          <Icon name="pencil" size={18} color={accent} />
        </Pressable>
        {visibleCards.length < page.cards.length && (
          <FeaturesOffNotice onManage={isConnected ? manage : undefined} />
        )}
        {visibleCards.some(
          ({ cardKey }) => dashboardCardDefinition(cardKey).Sample
        ) && (
          <Text className="mt-2 text-sm text-text-secondary">
            {t('dashboardPages.samplePreviewHelp', {
              defaultValue:
                'Card previews use sample data, so you can see how they look offline or before you log anything.',
            })}
          </Text>
        )}
        {!page.cards.length && (
          <Text className="mt-3 text-text-secondary">
            {t('dashboardPages.keepCard', {
              defaultValue: 'Keep at least one card on each page.',
            })}
          </Text>
        )}
      </View>
      <DashboardCanvas
        allCards={page.cards}
        cards={visibleCards}
        date={selectedDate}
        wide={width >= DASHBOARD_TWO_COLUMN_MIN_WIDTH}
        renderCard={renderCard}
        selected={selected}
        onCommit={modifyCard}
        onReorder={reorderCard}
        onSelect={(id, settings) => {
          setSelected(id);
          if (settings) setSheet('settings');
        }}
      />
      <View
        className="px-4 pt-3 bg-surface border-t border-border-subtle"
        style={{ paddingBottom: insets.bottom + activeWorkoutPadding + 12 }}
      >
        <Button
          accessibilityRole="button"
          onPress={() =>
            pageId || page.name.trim()
              ? setSheet('picker')
              : setSheet('identity')
          }
        >
          {t('dashboardPages.addCard', { defaultValue: 'Add card' })}
        </Button>
      </View>
      {sheet === 'identity' && (
        <DashboardIdentitySheet
          initialName={pageId ? title : page.name}
          initialIcon={page.icon}
          onClose={close}
          onSave={(name, icon, image) => {
            if (image) stagedImages.current.add(image);
            setPage({ ...page, name, icon });
            setSheet(!page.cards.length && !pageId ? 'picker' : undefined);
          }}
        />
      )}
      {sheet === 'picker' && (
        <DashboardCardPicker
          page={page}
          otherPages={destinations}
          onClose={close}
          onAdd={addCard}
          onManage={isConnected ? manage : undefined}
        />
      )}
      {sheet === 'settings' && selectedCard && (
        <DashboardCardSettings
          page={page}
          card={selectedCard}
          date={selectedDate}
          destinations={destinations}
          onClose={close}
          onChange={modifyCard}
          onMove={moveCard}
          onRemove={() => {
            if (page.cards.length <= 1) return;
            setPage({
              ...page,
              cards: page.cards.filter((card) => card.id !== selectedCard.id),
            });
            close();
          }}
          onTrends={() => {
            close();
            navigation.navigate('HealthTrendsSettings');
          }}
        />
      )}
    </View>
  );
}
