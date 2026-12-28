import {
  Suspense,
  useCallback,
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
  type LayoutRectangle,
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
import { dashboardCardDefinition } from '../../constants/dashboardCards';
import {
  DASHBOARD_COLUMNS,
  DASHBOARD_ROW_HEIGHT,
  canPlace,
  gridEnd,
  reorderDashboardCards,
  snapDashboardCard,
  type DashboardCardInstance,
} from '../../utils/dashboardLayout';
import { useDiscreetMode } from '../../hooks/useDiscreetMode';
import { renderDashboardCardExample } from './dashboardCardExamples';
import DashboardGrid, { type DashboardGridBand } from './DashboardGrid';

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
  renderExample,
  title,
  selected,
  resizable,
  dragging,
  actions,
  onPlace,
  onStart,
  onMove,
  onEnd,
  onCancel,
  onPress,
}: {
  children: ReactNode;
  renderExample: () => ReactNode;
  title: string;
  selected: boolean;
  resizable: boolean;
  dragging: boolean;
  actions: ReturnType<typeof cardPlacementActions>;
  onPlace: (card: DashboardCardInstance) => void;
  onStart: (
    resize: boolean,
    size: LayoutRectangle | undefined,
    preview: ReactNode
  ) => void;
  onMove: (event: PanGestureHandlerEventPayload) => void;
  onEnd: (event: PanGestureHandlerEventPayload) => void;
  onCancel: () => void;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const [layout, setLayout] = useState<LayoutRectangle>();
  const [contentIsEmpty, setContentIsEmpty] = useState(false);
  const showEmptyPreview = children == null || (!resizable && contentIsEmpty);
  const preview = showEmptyPreview
    ? (renderExample() ?? (
        <View
          className={`justify-center gap-1 rounded-xl border border-dashed border-border bg-surface px-4 py-4 ${resizable ? 'flex-1' : 'mb-3 min-h-24'}`}
        >
          <Text className="font-semibold text-text-primary">{title}</Text>
        </View>
      ))
    : children;
  const dragHint = t('dashboardPages.dragCardHint', {
    defaultValue: 'Touch and hold, then drag to move this card.',
  });
  const pan = (resize: boolean) =>
    Gesture.Pan()
      // Holding the card distinguishes moving it from scrolling the canvas.
      .activateAfterLongPress(resize ? 0 : 250)
      .minDistance(resize ? 4 : 0)
      .maxPointers(1)
      .runOnJS(true)
      .onStart(() => onStart(resize, layout, preview))
      .onUpdate(onMove)
      .onEnd((event, success) => {
        if (success) onEnd(event);
        else onCancel();
      });
  return (
    <View
      className={resizable ? 'flex-1' : undefined}
      style={{ opacity: dragging ? 0.3 : 1 }}
      onLayout={(event) => {
        setLayout(event.nativeEvent.layout);
      }}
    >
      {children != null && (
        <View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          className={resizable ? 'flex-1' : undefined}
          onLayout={
            resizable
              ? undefined
              : (event) => {
                  setContentIsEmpty(event.nativeEvent.layout.height === 0);
                }
          }
        >
          {children}
        </View>
      )}
      {showEmptyPreview && (
        <View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          className={resizable ? 'flex-1' : undefined}
        >
          {preview}
        </View>
      )}
      {selected && (
        <View
          pointerEvents="none"
          className="absolute inset-0 rounded-xl border-2 border-dashed border-accent-primary"
        />
      )}
      <GestureDetector gesture={pan(false)}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={title}
          accessibilityHint={dragHint}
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
          className="absolute inset-0 rounded-xl"
        >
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
    </View>
  );
}

type Drag = {
  card: DashboardCardInstance;
  resize: boolean;
  initialScroll: number;
  anchorY: number;
  origin: { top: number; left: number; width: number; height: number };
  preview: ReactNode;
  dx: number;
  dy: number;
  pointerY: number;
};

export default function DashboardCanvas({
  allCards,
  cards,
  date,
  wide,
  renderCard,
  selected,
  onSelect,
  onCommit,
  onReorder,
}: {
  allCards: DashboardCardInstance[];
  cards: DashboardCardInstance[];
  date: string;
  wide: boolean;
  renderCard: (card: DashboardCardInstance) => ReactNode;
  selected?: string;
  onSelect: (id: string, openSettings: boolean) => void;
  onCommit: (card: DashboardCardInstance) => void;
  onReorder: (card: DashboardCardInstance) => void;
}) {
  const { t } = useTranslation();
  const { discreetMode } = useDiscreetMode();
  const [width, setWidth] = useState(0);
  const [proposal, setProposal] = useState<{
    id: string;
    resize: boolean;
    valid: boolean;
    preview: ReactNode;
    top: number;
    left: number;
    width: number;
    height: number;
  }>();
  const bands = useRef(new Map<number, DashboardGridBand>());
  const contentHeight = useRef(0);
  const scroll = useRef<ScrollViewInstance>(null);
  const viewport = useRef<ComponentRef<typeof View>>(null);
  const bounds = useRef({ y: 0, height: 0 });
  const scrollY = useRef(0);
  const drag = useRef<Drag | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const columnWidth = width / DASHBOARD_COLUMNS;
  const visibleIds = useMemo(() => new Set(cards.map(({ id }) => id)), [cards]);
  const endRow = gridEnd(allCards);
  const trailingHeight = 3 * DASHBOARD_ROW_HEIGHT;
  const onBandLayout = useCallback(
    (start: number, band?: DashboardGridBand) => {
      if (band) bands.current.set(start, band);
      else bands.current.delete(start);
    },
    []
  );
  const getBands = () =>
    [...bands.current.values()].filter(({ layout }) => layout.height > 0);
  const gridHeight = () =>
    getBands().reduce(
      (height, { layout }) => Math.max(height, layout.y + layout.height),
      0
    );
  const topForRow = (row: number) => {
    const band = getBands().find(({ start, end }) => row >= start && row < end);
    if (band)
      return (
        band.layout.y +
        (band.intrinsicRows ? 0 : (row - band.start) * DASHBOARD_ROW_HEIGHT)
      );
    if (row >= endRow)
      return gridHeight() + (row - endRow) * DASHBOARD_ROW_HEIGHT;
    // A row reserved by a turned-off feature may have no visible band.
    const next = getBands().filter(({ start }) => start > row);
    return next.reduce(
      (top, { layout }) => Math.min(top, layout.y),
      gridHeight()
    );
  };
  const placementActions = useMemo(
    () =>
      Object.fromEntries(
        cards.map((card) => [card.id, cardPlacementActions(card, allCards, t)])
      ),
    [cards, allCards, t]
  );
  const [accent, danger] = useCSSVariable([
    '--color-accent-primary',
    '--color-icon-danger',
  ]) as [string, string];
  useEffect(() => () => clearInterval(timer.current), []);
  const snap = (current: Drag) => {
    const intrinsic =
      dashboardCardDefinition(current.card.cardKey).heightMode === 'intrinsic';
    const dy = current.dy + scrollY.current - current.initialScroll;
    const candidate = snapDashboardCard(
      current.card,
      intrinsic ? 0 : current.dx,
      dy,
      columnWidth,
      DASHBOARD_ROW_HEIGHT,
      current.resize
    );
    if (current.resize || (dy === 0 && current.dx === 0)) return candidate;

    // Intrinsic cards consume one logical row at whatever height they render.
    // Fixed-size sections and empty grid space still snap in 96 dp steps.
    const y = Math.min(current.anchorY + dy, gridHeight() + trailingHeight - 1);
    if (y < 0) return { ...candidate, row: 0 };
    const band = getBands().find(
      ({ layout }) => y >= layout.y && y < layout.y + layout.height
    );
    if (band?.intrinsicRows) {
      const centerX =
        current.origin.left + current.origin.width / 2 + current.dx;
      const row =
        band.intrinsicRows[centerX >= width / 2 ? 1 : 0] ??
        band.intrinsicRows[0];
      return { ...candidate, row };
    }
    const row = band
      ? band.start + Math.floor((y - band.layout.y) / DASHBOARD_ROW_HEIGHT)
      : endRow +
        Math.floor(Math.max(0, y - gridHeight()) / DASHBOARD_ROW_HEIGHT);
    return { ...candidate, row };
  };
  const updateProposal = (current: Drag) => {
    const card = snap(current);
    const valid =
      canPlace(card, allCards) ||
      (!current.resize && !!reorderDashboardCards(allCards, card, visibleIds));
    const frame = current.resize
      ? {
          ...current.origin,
          width: card.columnSpan * columnWidth - 8,
          height: card.rowSpan * DASHBOARD_ROW_HEIGHT - 8,
        }
      : {
          ...current.origin,
          top:
            current.origin.top +
            current.dy +
            scrollY.current -
            current.initialScroll,
          left: current.origin.left + current.dx,
        };
    setProposal({
      ...frame,
      id: card.id,
      resize: current.resize,
      valid,
      preview:
        current.resize && dashboardCardDefinition(card.cardKey).Sample
          ? renderPreview(card)
          : current.resize
            ? null
            : current.preview,
    });
  };
  const cancel = () => {
    clearInterval(timer.current);
    drag.current = undefined;
    setProposal(undefined);
  };
  const start = (
    card: DashboardCardInstance,
    resize: boolean,
    size: LayoutRectangle | undefined,
    preview: ReactNode
  ) => {
    if (!width || !size || drag.current) return;
    onSelect(card.id, false);
    const band = getBands().find(({ intrinsicRows }) =>
      intrinsicRows?.includes(card.row)
    );
    const top = topForRow(card.row);
    const left =
      band?.intrinsicRows?.[1] === card.row
        ? width - size.width
        : card.column * columnWidth;
    viewport.current?.measureInWindow((_x, y, _w, height) => {
      bounds.current = { y, height };
    });
    drag.current = {
      card,
      resize,
      initialScroll: scrollY.current,
      anchorY: top + (band ? size.height : DASHBOARD_ROW_HEIGHT) / 2,
      origin: { top, left, width: size.width, height: size.height },
      preview,
      dx: 0,
      dy: 0,
      pointerY: 0,
    };
    updateProposal(drag.current);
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
          contentHeight.current - height,
          scrollY.current + direction * 13
        )
      );
      if (direction && next !== scrollY.current) {
        scrollY.current = next;
        scroll.current?.scrollTo({ y: next, animated: false });
        updateProposal(current);
      }
    }, 24);
  };
  const move = (event: PanGestureHandlerEventPayload) => {
    const current = drag.current;
    if (!current) return;
    current.dx = event.translationX;
    current.dy = event.translationY;
    current.pointerY = event.absoluteY;
    updateProposal(current);
  };
  const end = (event: PanGestureHandlerEventPayload) => {
    const current = drag.current;
    if (!current) return;
    current.dx = event.translationX;
    current.dy = event.translationY;
    const candidate = snap(current);
    const { card } = current;
    if (current.resize) {
      if (
        (candidate.rowSpan !== card.rowSpan ||
          candidate.columnSpan !== card.columnSpan) &&
        canPlace(candidate, allCards)
      ) {
        onCommit(candidate);
      }
    } else if (candidate.row !== card.row || candidate.column !== card.column) {
      onReorder(candidate);
    }
    cancel();
  };
  const renderPreview = (card: DashboardCardInstance) => {
    const { Sample, resolveSettings } = dashboardCardDefinition(card.cardKey);
    if (!Sample) return renderCard(card);
    return (
      <Suspense fallback={null}>
        <Sample
          date={date}
          size={card}
          settings={resolveSettings?.(card.settings)}
        />
      </Suspense>
    );
  };
  const titleFor = (card: DashboardCardInstance) =>
    card.cardKey === 'cycle' && discreetMode
      ? t('dashboardSettings.wellness', { defaultValue: 'Wellness' })
      : dashboardCardDefinition(card.cardKey).title(t);
  const place = (card: DashboardCardInstance) => {
    onSelect(card.id, false);
    onCommit(card);
  };
  return (
    <View ref={viewport} collapsable={false} className="flex-1">
      <ScrollView
        ref={scroll}
        scrollEnabled={!proposal}
        contentContainerStyle={{ padding: 16 }}
        onContentSizeChange={(_width, height) => {
          contentHeight.current = height;
        }}
        onScroll={(event) => {
          scrollY.current = event.nativeEvent.contentOffset.y;
          if (drag.current) updateProposal(drag.current);
        }}
        scrollEventThrottle={16}
      >
        <View
          testID="dashboard-editor-grid"
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        >
          <DashboardGrid
            cards={allCards}
            wide={wide}
            onBandLayout={onBandLayout}
            renderCard={(card) => {
              if (!visibleIds.has(card.id)) return null;
              const resizable =
                dashboardCardDefinition(card.cardKey).heightMode === 'grid';
              return (
                <CardDragSurface
                  title={titleFor(card)}
                  renderExample={() => renderDashboardCardExample(card, date)}
                  selected={selected === card.id}
                  resizable={resizable}
                  dragging={proposal?.id === card.id && !proposal.resize}
                  actions={placementActions[card.id]}
                  onPlace={place}
                  onStart={(resize, size, preview) =>
                    start(card, resize, size, preview)
                  }
                  onMove={move}
                  onEnd={end}
                  onCancel={cancel}
                  onPress={() => onSelect(card.id, true)}
                >
                  {renderPreview(card)}
                </CardDragSurface>
              );
            }}
          />
          <View style={{ height: trailingHeight }} />
          {proposal && (
            <View
              pointerEvents="none"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              className={`absolute z-10 rounded-xl ${proposal.resize ? 'bg-accent-primary/10 border-2 overflow-hidden' : 'bg-surface overflow-hidden border'}`}
              style={{
                top: proposal.top,
                left: proposal.left,
                width: proposal.width,
                height: proposal.height,
                borderColor: proposal.valid ? accent : danger,
              }}
            >
              {proposal.preview}
            </View>
          )}
        </View>
      </ScrollView>
    </View>
  );
}
