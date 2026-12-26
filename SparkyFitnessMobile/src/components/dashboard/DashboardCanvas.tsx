import { useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  PanResponder,
  Pressable,
  ScrollView,
  Text,
  View,
  type GestureResponderEvent,
  type PanResponderGestureState,
  type ScrollViewInstance,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import Svg, { Defs, Path, Pattern, Rect } from 'react-native-svg';
import { dashboardCardDefinition } from '../../constants/dashboardCards';
import {
  DASHBOARD_COLUMNS,
  DASHBOARD_ROW_HEIGHT,
  canPlace,
  gridEnd,
  snapDashboardCard,
  type DashboardCardInstance,
} from '../../utils/dashboardLayout';
import { useDiscreetMode } from '../../hooks/useDiscreetMode';
import Icon from '../Icon';
import DashboardDemoCard from './DashboardDemoCard';
import DashboardCardPreview from './DashboardCardPreview';

function DragHandle({
  resize,
  onStart,
  onMove,
  onEnd,
  onCancel,
  onPress,
}: {
  resize?: boolean;
  onStart: () => void;
  onMove: (
    event: GestureResponderEvent,
    gesture: PanResponderGestureState
  ) => void;
  onEnd: (
    event: GestureResponderEvent,
    gesture: PanResponderGestureState
  ) => void;
  onCancel: () => void;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const color = useCSSVariable('--color-text-link') as string;
  // Call props from the current render even if the drag causes re-renders.
  const handlers = useRef({ onStart, onMove, onEnd, onCancel });
  useEffect(() => {
    handlers.current = { onStart, onMove, onEnd, onCancel };
  });
  // PanResponder reads the latest callbacks only as it dispatches events.
  // eslint-disable-next-line react-hooks/refs
  const [pan] = useState(() =>
    PanResponder.create({
      onMoveShouldSetPanResponder: (_event, gesture) =>
        Math.abs(gesture.dx) + Math.abs(gesture.dy) > 5,
      onPanResponderGrant: () => handlers.current.onStart(),
      onPanResponderMove: (event, gesture) =>
        handlers.current.onMove(event, gesture),
      onPanResponderRelease: (event, gesture) =>
        handlers.current.onEnd(event, gesture),
      onPanResponderTerminate: () => handlers.current.onCancel(),
      onPanResponderTerminationRequest: () => false,
    })
  );
  return (
    <View
      {...pan.panHandlers}
      className={
        resize ? 'absolute bottom-0 right-0' : 'absolute top-0 right-0'
      }
    >
      <Pressable
        className="h-11 w-11 rounded-xl bg-control items-center justify-center"
        accessibilityRole="button"
        accessibilityLabel={
          resize
            ? t('dashboardPages.resizeCard', { defaultValue: 'Resize card' })
            : t('dashboardPages.moveCard', { defaultValue: 'Move card' })
        }
        onPress={onPress}
      >
        <Icon name={resize ? 'expand' : 'move'} size={18} color={color} />
      </Pressable>
    </View>
  );
}

type Drag = {
  card: DashboardCardInstance;
  resize: boolean;
  initialScroll: number;
  dx: number;
  dy: number;
  pointerY: number;
};

export default function DashboardCanvas({
  allCards,
  cards,
  selected,
  onSelect,
  onCommit,
}: {
  allCards: DashboardCardInstance[];
  cards: DashboardCardInstance[];
  selected?: string;
  onSelect: (id: string, openSettings: boolean) => void;
  onCommit: (card: DashboardCardInstance) => void;
}) {
  const { t } = useTranslation();
  const { discreetMode } = useDiscreetMode();
  const [width, setWidth] = useState(0);
  const [proposal, setProposal] = useState<DashboardCardInstance>();
  const scroll = useRef<ScrollViewInstance>(null);
  const viewport = useRef<ComponentRef<typeof View>>(null);
  const bounds = useRef({ y: 0, height: 0 });
  const scrollY = useRef(0);
  const drag = useRef<Drag | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const columnWidth = width / DASHBOARD_COLUMNS;
  const rows = Math.max(4, gridEnd(allCards) + 3);
  const [guide, accent, danger] = useCSSVariable([
    '--color-border-strong',
    '--color-accent-primary',
    '--color-icon-danger',
  ]) as [string, string, string];
  useEffect(() => () => clearInterval(timer.current), []);
  const snap = (current: Drag) =>
    snapDashboardCard(
      current.card,
      current.dx,
      current.dy + scrollY.current - current.initialScroll,
      columnWidth,
      DASHBOARD_ROW_HEIGHT,
      current.resize
    );
  const cancel = () => {
    clearInterval(timer.current);
    drag.current = undefined;
    setProposal(undefined);
  };
  const start = (card: DashboardCardInstance, resize: boolean) => {
    onSelect(card.id, false);
    viewport.current?.measureInWindow((_x, y, _w, height) => {
      bounds.current = { y, height };
    });
    drag.current = {
      card,
      resize,
      initialScroll: scrollY.current,
      dx: 0,
      dy: 0,
      pointerY: 0,
    };
    timer.current = setInterval(() => {
      const current = drag.current;
      if (!current || !current.pointerY) return;
      const { y, height } = bounds.current;
      const direction =
        current.pointerY > y + height - 58
          ? 1
          : current.pointerY < y + 58
            ? -1
            : 0;
      const next = Math.max(
        0,
        Math.min(
          rows * DASHBOARD_ROW_HEIGHT - height + 32,
          scrollY.current + direction * 13
        )
      );
      if (direction && next !== scrollY.current) {
        scrollY.current = next;
        scroll.current?.scrollTo({ y: next, animated: false });
        setProposal(snap(current));
      }
    }, 24);
  };
  const move = (
    _event: GestureResponderEvent,
    gesture: PanResponderGestureState
  ) => {
    const current = drag.current;
    if (!current) return;
    current.dx = gesture.dx;
    current.dy = gesture.dy;
    current.pointerY = gesture.moveY;
    setProposal(snap(current));
  };
  const end = (
    _event: GestureResponderEvent,
    gesture: PanResponderGestureState
  ) => {
    const current = drag.current;
    if (!current) return;
    current.dx = gesture.dx;
    current.dy = gesture.dy;
    const candidate = snap(current);
    if (canPlace(candidate, allCards)) onCommit(candidate);
    cancel();
  };
  const cardStyle = (card: DashboardCardInstance) => ({
    position: 'absolute' as const,
    top: card.row * DASHBOARD_ROW_HEIGHT + 4,
    left: card.column * columnWidth + 4,
    width: Math.max(0, card.columnSpan * columnWidth - 8),
    height: card.rowSpan * DASHBOARD_ROW_HEIGHT - 8,
  });
  return (
    <View ref={viewport} collapsable={false} className="flex-1">
      <ScrollView
        ref={scroll}
        scrollEnabled={!proposal}
        contentContainerStyle={{ padding: 16 }}
        onScroll={(event) => {
          scrollY.current = event.nativeEvent.contentOffset.y;
          if (drag.current) setProposal(snap(drag.current));
        }}
        scrollEventThrottle={16}
      >
        <View
          className="rounded-xl overflow-hidden"
          style={{ height: rows * DASHBOARD_ROW_HEIGHT }}
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        >
          {width > 0 && (
            <>
              <Svg
                width={width}
                height={rows * DASHBOARD_ROW_HEIGHT}
                pointerEvents="none"
              >
                <Defs>
                  <Pattern
                    id="dashboardGrid"
                    width={columnWidth}
                    height={DASHBOARD_ROW_HEIGHT}
                    patternUnits="userSpaceOnUse"
                  >
                    <Path
                      d={`M${columnWidth},0 H0 V${DASHBOARD_ROW_HEIGHT}`}
                      fill="none"
                      stroke={guide}
                      strokeWidth={1}
                      strokeDasharray="3 4"
                    />
                  </Pattern>
                </Defs>
                <Rect
                  width={width}
                  height={rows * DASHBOARD_ROW_HEIGHT}
                  fill="url(#dashboardGrid)"
                />
              </Svg>
              {cards.map((card) => {
                const definition = dashboardCardDefinition(card.cardKey);
                const title =
                  card.cardKey === 'cycle' && discreetMode
                    ? t('dashboardSettings.wellness', {
                        defaultValue: 'Wellness',
                      })
                    : definition.title(t);
                return (
                  <View
                    key={card.id}
                    style={cardStyle(card)}
                    className={
                      selected === card.id
                        ? 'rounded-xl border-2 border-accent-primary bg-surface'
                        : 'rounded-xl border border-border bg-surface'
                    }
                  >
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={title}
                      accessibilityState={{ selected: selected === card.id }}
                      onPress={() => onSelect(card.id, true)}
                      className="flex-1 justify-center overflow-hidden rounded-xl pl-3 pr-12"
                    >
                      {card.cardKey === 'layoutDemo' ? (
                        <DashboardDemoCard settings={card.settings} />
                      ) : (
                        <View className="flex-row items-center gap-3">
                          <View className="h-12 w-12">
                            <DashboardCardPreview cardKey={card.cardKey} />
                          </View>
                          <Text
                            className="text-text-primary font-semibold flex-1"
                            numberOfLines={2}
                          >
                            {title}
                          </Text>
                        </View>
                      )}
                    </Pressable>
                    <DragHandle
                      onStart={() => start(card, false)}
                      onMove={move}
                      onEnd={end}
                      onCancel={cancel}
                      onPress={() => onSelect(card.id, true)}
                    />
                    {definition.heightMode === 'grid' && (
                      <DragHandle
                        resize
                        onStart={() => start(card, true)}
                        onMove={move}
                        onEnd={end}
                        onCancel={cancel}
                        onPress={() => onSelect(card.id, true)}
                      />
                    )}
                  </View>
                );
              })}
              {proposal && (
                <View
                  pointerEvents="none"
                  className="border-2 rounded-xl bg-accent-primary/10"
                  style={{
                    ...cardStyle(proposal),
                    borderColor: canPlace(proposal, allCards) ? accent : danger,
                  }}
                />
              )}
            </>
          )}
        </View>
      </ScrollView>
    </View>
  );
}
