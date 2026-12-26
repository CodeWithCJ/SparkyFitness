import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from 'react';
import {
  Pressable,
  ScrollView,
  Text,
  View,
  type ScrollViewInstance,
} from 'react-native';
import {
  Gesture,
  GestureDetector,
  type PanGestureHandlerEventPayload,
} from 'react-native-gesture-handler';
import type { TFunction } from 'i18next';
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
import DashboardCardPreview from './DashboardCardPreview';

function cardPlacementActions(
  card: DashboardCardInstance,
  cards: DashboardCardInstance[],
  t: TFunction
) {
  const { row, rowSpan, column, columnSpan } = card;
  // The next open row may be past an occupied cell. Only test the adjacent
  // row and the edges of cards that could bound a free placement.
  const vertical = (direction: -1 | 1) =>
    [
      row + direction,
      ...cards.map((other) =>
        direction === -1 ? other.row - rowSpan : other.row + other.rowSpan
      ),
    ]
      .filter((target) => (target - row) * direction > 0)
      .sort((a, b) => (a - b) * direction)
      .map((target) => ({ ...card, row: target }))
      .find((target) => canPlace(target, cards));
  const actions = [
    {
      name: 'up',
      label: t('dashboardPages.moveUp', { defaultValue: 'Move up' }),
      target: vertical(-1),
    },
    {
      name: 'down',
      label: t('dashboardPages.moveDown', { defaultValue: 'Move down' }),
      target: vertical(1),
    },
    {
      name: 'left',
      label: t('dashboardPages.moveLeft', { defaultValue: 'Move left' }),
      target: { ...card, column: column - 1 },
    },
    {
      name: 'right',
      label: t('dashboardPages.moveRight', { defaultValue: 'Move right' }),
      target: { ...card, column: column + 1 },
    },
    {
      name: 'narrower',
      label: t('dashboardPages.narrower', { defaultValue: 'Narrower' }),
      target: { ...card, columnSpan: columnSpan - 1 },
    },
    {
      name: 'wider',
      label: t('dashboardPages.wider', { defaultValue: 'Wider' }),
      target: { ...card, columnSpan: columnSpan + 1 },
    },
    {
      name: 'shorter',
      label: t('dashboardPages.shorter', { defaultValue: 'Shorter' }),
      target: { ...card, rowSpan: rowSpan - 1 },
    },
    {
      name: 'taller',
      label: t('dashboardPages.taller', { defaultValue: 'Taller' }),
      target: { ...card, rowSpan: rowSpan + 1 },
    },
  ];
  return actions.flatMap(({ target, ...action }) =>
    target && canPlace(target, cards) ? [{ ...action, target }] : []
  );
}

function CardDragSurface({
  children,
  title,
  selected,
  resizable,
  actions,
  onPlace,
  onStart,
  onMove,
  onEnd,
  onCancel,
  onPress,
}: {
  children: ReactNode;
  title: string;
  selected: boolean;
  resizable: boolean;
  actions: ReturnType<typeof cardPlacementActions>;
  onPlace: (card: DashboardCardInstance) => void;
  onStart: (resize: boolean) => void;
  onMove: (event: PanGestureHandlerEventPayload) => void;
  onEnd: (event: PanGestureHandlerEventPayload) => void;
  onCancel: () => void;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const pan = (resize: boolean) =>
    Gesture.Pan()
      // Holding the card distinguishes moving it from scrolling the canvas.
      .activateAfterLongPress(resize ? 0 : 250)
      .minDistance(resize ? 4 : 0)
      .maxPointers(1)
      .runOnJS(true)
      .onStart(() => onStart(resize))
      .onUpdate(onMove)
      .onEnd((event, success) => {
        if (success) onEnd(event);
        else onCancel();
      });
  return (
    <>
      <GestureDetector gesture={pan(false)}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={title}
          accessibilityHint={t('dashboardPages.dragCardHint', {
            defaultValue: 'Touch and hold, then drag to move this card.',
          })}
          accessibilityState={{ selected }}
          accessibilityActions={actions.map(({ name, label }) => ({
            name,
            label,
          }))}
          onAccessibilityAction={({ nativeEvent: { actionName } }) => {
            const action = actions.find(({ name }) => name === actionName);
            if (action) onPlace(action.target);
          }}
          onPress={onPress}
          className="flex-1 justify-center overflow-hidden rounded-xl px-3 pt-2"
        >
          {children}
          <View
            pointerEvents="none"
            className="absolute inset-x-0 top-1.5 items-center"
          >
            <View
              className={
                selected
                  ? 'h-1 w-8 rounded-full bg-accent-primary'
                  : 'h-1 w-8 rounded-full bg-text-secondary/50'
              }
            />
          </View>
        </Pressable>
      </GestureDetector>
      {resizable && (
        <GestureDetector gesture={pan(true)}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('dashboardPages.resizeCard', {
              defaultValue: 'Resize card',
            })}
            onPress={onPress}
            className="absolute bottom-0 right-0 h-11 w-11 items-end justify-end p-2"
          >
            <View
              pointerEvents="none"
              className={
                selected
                  ? 'h-4 w-4 rounded-br-md border-b-2 border-r-2 border-accent-primary'
                  : 'h-4 w-4 rounded-br-md border-b-2 border-r-2 border-text-secondary'
              }
            />
          </Pressable>
        </GestureDetector>
      )}
    </>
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
  const placementActions = useMemo(
    () =>
      Object.fromEntries(
        cards.map((card) => [card.id, cardPlacementActions(card, allCards, t)])
      ),
    [cards, allCards, t]
  );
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
  const move = (event: PanGestureHandlerEventPayload) => {
    const current = drag.current;
    if (!current) return;
    current.dx = event.translationX;
    current.dy = event.translationY;
    current.pointerY = event.absoluteY;
    setProposal(snap(current));
  };
  const end = (event: PanGestureHandlerEventPayload) => {
    const current = drag.current;
    if (!current) return;
    current.dx = event.translationX;
    current.dy = event.translationY;
    const candidate = snap(current);
    const { card } = current;
    if (
      (candidate.row !== card.row ||
        candidate.column !== card.column ||
        candidate.rowSpan !== card.rowSpan ||
        candidate.columnSpan !== card.columnSpan) &&
      canPlace(candidate, allCards)
    ) {
      onCommit(candidate);
    }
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
          testID="dashboard-editor-grid"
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
                        ? 'rounded-xl border-2 border-dashed border-accent-primary bg-surface'
                        : 'rounded-xl border border-border bg-surface'
                    }
                  >
                    <CardDragSurface
                      title={title}
                      selected={selected === card.id}
                      resizable={definition.heightMode === 'grid'}
                      actions={placementActions[card.id]}
                      onPlace={(target) => {
                        onSelect(card.id, false);
                        onCommit(target);
                      }}
                      onStart={(resize) => start(card, resize)}
                      onMove={move}
                      onEnd={end}
                      onCancel={cancel}
                      onPress={() => onSelect(card.id, true)}
                    >
                      {definition.Preview ? (
                        <DashboardCardPreview
                          cardKey={card.cardKey}
                          settings={card.settings}
                        />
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
                    </CardDragSurface>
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
