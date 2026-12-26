import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  PanResponder,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useActiveWorkoutBarPadding } from '../components/ActiveWorkoutBar';
import { DashboardIcon } from '../components/dashboard/DashboardPageBar';
import Icon from '../components/Icon';
import Button from '../components/ui/Button';
import { useScreenHeader } from '../hooks/useScreenHeader';
import { cleanDashboardImages } from '../services/dashboardImages';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import type { RootStackScreenProps } from '../types/navigation';
import { moveItem } from '../utils/reorderUtils';
import { useNativeIOSHeadersActive } from '../services/nativeTabBarPreference';

function ReorderHandle({
  name,
  onMove,
  onDrag,
}: {
  name: string;
  onMove: (direction: number) => void;
  onDrag: (dy: number, done: boolean) => void;
}) {
  const { t } = useTranslation();
  const color = useCSSVariable('--color-text-secondary') as string;
  const callback = useRef(onDrag);
  useEffect(() => {
    callback.current = onDrag;
  }, [onDrag]);
  // PanResponder reads the latest callbacks only as it dispatches events.
  // eslint-disable-next-line react-hooks/refs
  const [pan] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderMove: (_event, gesture) =>
        callback.current(gesture.dy, false),
      onPanResponderRelease: (_event, gesture) =>
        callback.current(gesture.dy, true),
      onPanResponderTerminate: () => callback.current(0, true),
      onPanResponderTerminationRequest: () => false,
    })
  );
  return (
    <View
      {...pan.panHandlers}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={t('dashboardPages.reorder', {
        defaultValue: 'Reorder {{name}}',
        name,
      })}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(event) =>
        onMove(event.nativeEvent.actionName === 'increment' ? 1 : -1)
      }
      className="min-w-11 min-h-12 items-center justify-center"
    >
      <Icon name="reorder-handle" size={18} color={color} />
    </View>
  );
}

export default function DashboardPagesScreen({
  navigation,
}: RootStackScreenProps<'DashboardPages'>) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const activeWorkoutPadding = useActiveWorkoutBarPadding('stack');
  const nativeHeader = useNativeIOSHeadersActive();
  const [accent, danger] = useCSSVariable([
    '--color-text-link',
    '--color-icon-danger',
  ]) as [string, string];
  const layout = useAppPreferencesStore((state) => state.dashboardLayout);
  const updateLayout = useAppPreferencesStore(
    (state) => state.updateDashboardLayout
  );
  const [drag, setDrag] = useState<{
    id: string;
    dy: number;
    target: number;
  }>();
  const rowLayouts = useRef(new Map<string, { y: number; height: number }>());
  const header = useScreenHeader({
    title: t('dashboardPages.title', { defaultValue: 'Dashboard pages' }),
    left: { kind: 'back' },
  });
  const saveError = () =>
    Alert.alert(
      t('dashboardPages.saveError', {
        defaultValue: 'Could not save your Dashboard layout.',
      })
    );
  const reorder = (id: string, index: number) =>
    void updateLayout((current) => {
      const from = current.pages.findIndex((page) => page.id === id);
      if (
        from < 0 ||
        from === index ||
        index < 0 ||
        index >= current.pages.length
      )
        return current;
      return {
        ...current,
        pages: moveItem(current.pages, from, index),
        isCustomized: true,
      };
    }).catch(saveError);
  const remove = (id: string, name: string) => {
    Alert.alert(
      t('dashboardPages.deleteTitle', {
        defaultValue: 'Delete {{name}}?',
        name,
      }),
      t('dashboardPages.deleteBody', {
        defaultValue: 'This removes the page and its card placements.',
      }),
      [
        {
          text: t('common.cancel', { defaultValue: 'Cancel' }),
          style: 'cancel',
        },
        {
          text: t('common.delete', { defaultValue: 'Delete' }),
          style: 'destructive',
          onPress: () => {
            void updateLayout((current) =>
              current.pages.length < 2
                ? current
                : {
                    ...current,
                    pages: current.pages.filter((page) => page.id !== id),
                    isCustomized: true,
                    lastUsedPageId:
                      current.lastUsedPageId === id
                        ? null
                        : current.lastUsedPageId,
                  }
            )
              .then(() =>
                cleanDashboardImages(
                  useAppPreferencesStore.getState().dashboardLayout.pages
                )
              )
              .catch(saveError);
          },
        },
      ]
    );
  };
  return (
    <View className="flex-1 bg-background">
      {header}
      <ScrollView
        className="flex-1"
        contentInsetAdjustmentBehavior={nativeHeader ? 'automatic' : 'never'}
        scrollEnabled={!drag}
        contentContainerStyle={{ padding: 16 }}
      >
        <View className="gap-2">
          {layout.pages.map((page, index) => {
            const name =
              page.name || t('dashboardPages.home', { defaultValue: 'Home' });
            const floating = drag?.id === page.id;
            return (
              <View
                key={page.id}
                className={
                  drag?.target === index
                    ? 'flex-row items-center rounded-xl border border-accent-primary bg-surface'
                    : 'flex-row items-center rounded-xl border border-border-subtle bg-surface'
                }
                onLayout={(event) =>
                  rowLayouts.current.set(page.id, event.nativeEvent.layout)
                }
                style={
                  floating
                    ? { zIndex: 1, transform: [{ translateY: drag.dy }] }
                    : undefined
                }
              >
                <ReorderHandle
                  name={name}
                  onMove={(direction) => reorder(page.id, index + direction)}
                  onDrag={(dy, done) => {
                    const row = rowLayouts.current.get(page.id);
                    if (!row) return;
                    const center = row.y + row.height / 2 + dy;
                    const target = layout.pages.reduce(
                      (best, item, candidate) => {
                        const rect = rowLayouts.current.get(item.id);
                        const previous = rowLayouts.current.get(
                          layout.pages[best].id
                        );
                        return rect &&
                          previous &&
                          Math.abs(center - rect.y - rect.height / 2) <
                            Math.abs(center - previous.y - previous.height / 2)
                          ? candidate
                          : best;
                      },
                      index
                    );
                    if (done) {
                      setDrag(undefined);
                      reorder(page.id, target);
                    } else setDrag({ id: page.id, dy, target });
                  }}
                />
                <Pressable
                  className="flex-1 flex-row gap-3 items-center py-3"
                  accessibilityRole="button"
                  onPress={() =>
                    navigation.navigate('DashboardPageEditor', {
                      pageId: page.id,
                    })
                  }
                >
                  <View className="h-10 w-10 items-center justify-center rounded-xl bg-accent-primary/15">
                    <DashboardIcon icon={page.icon} color={accent} />
                  </View>
                  <View className="flex-1">
                    <Text className="text-text-primary font-semibold">
                      {name}
                    </Text>
                    <Text className="text-text-secondary text-sm">
                      {t('dashboardPages.cardCount', {
                        defaultValue: '{{count}} cards',
                        defaultValue_one: '{{count}} card',
                        count: page.cards.length,
                      })}
                    </Text>
                  </View>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ disabled: layout.pages.length < 2 }}
                  accessibilityLabel={t('dashboardPages.deletePage', {
                    defaultValue: 'Delete {{name}}',
                    name,
                  })}
                  disabled={layout.pages.length < 2}
                  onPress={() => remove(page.id, name)}
                  className="min-h-12 min-w-12 items-center justify-center"
                >
                  <Icon
                    name="trash"
                    size={20}
                    color={layout.pages.length < 2 ? undefined : danger}
                  />
                </Pressable>
              </View>
            );
          })}
        </View>
      </ScrollView>
      <View
        className="px-4 pt-3 border-t border-border-subtle bg-surface"
        style={{ paddingBottom: insets.bottom + activeWorkoutPadding + 12 }}
      >
        <Button
          accessibilityRole="button"
          onPress={() => navigation.navigate('DashboardPageEditor', {})}
        >
          {t('dashboardPages.addPage', { defaultValue: 'Add page' })}
        </Button>
      </View>
    </View>
  );
}
