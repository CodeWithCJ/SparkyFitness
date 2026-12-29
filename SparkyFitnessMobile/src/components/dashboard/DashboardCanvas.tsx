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
import { getLongPressTimeout } from '../../../modules/touch-settings';
import {
  dashboardCardDefinition,
  usesIntrinsicDashboardHeight,
} from '../../constants/dashboardCards';
import { fireLongPressHaptic } from '../../services/haptics';
import {
  DASHBOARD_COLUMNS,
  DASHBOARD_ROW_HEIGHT,
  canPlace,
  gridEnd,
  planDashboardResize,
  reorderDashboardCards,
  resizeDashboardCard,
  snapDashboardCard,
  type DashboardCardInstance,
  type DashboardResizeEdge,
} from '../../utils/dashboardLayout';
import { useDiscreetMode } from '../../hooks/useDiscreetMode';
import { renderDashboardCardExample } from './dashboardCardExamples';
import DashboardGrid, { type DashboardGridBand } from './DashboardGrid';

const resizeHandleStyles = {
  left: 'left-0 top-1/2 -translate-y-1/2 h-11 w-7 justify-center items-start pl-0.5',
  right:
    'right-0 top-1/2 -translate-y-1/2 h-11 w-7 justify-center items-end pr-0.5',
  top: 'top-0 left-1/2 -translate-x-1/2 h-7 w-11 items-center justify-start pt-0.5',
  bottom:
    'bottom-0 left-1/2 -translate-x-1/2 h-7 w-11 items-center justify-end pb-0.5',
} satisfies Record<DashboardResizeEdge, string>;
const resizeEdges = ['left', 'right', 'top', 'bottom'] as const;

function isHorizontalEdge(edge: DashboardResizeEdge) {
  return edge === 'left' || edge === 'right';
}

function cardPlacementActions(
  card: DashboardCardInstance,
  cards: DashboardCardInstance[],
  t: TFunction
) {
  const { row, rowSpan, column } = card;
  const resize = (
    edge: DashboardResizeEdge,
    cells: number,
    opposite: DashboardResizeEdge
  ) => {
    const target = resizeDashboardCard(card, edge, cells, cards);
    if (target !== card) return target;
    const fromOpposite = resizeDashboardCard(card, opposite, -cells, cards);
    return fromOpposite === card ? undefined : fromOpposite;
  };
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
      target: resize('right', -1, 'left'),
    },
    {
      name: 'wider',
      label: t('dashboardPages.wider', { defaultValue: 'Wider' }),
      target: resize('right', 1, 'left'),
    },
    {
      name: 'shorter',
      label: t('dashboardPages.shorter', { defaultValue: 'Shorter' }),
      target: resize('bottom', -1, 'top'),
    },
    {
      name: 'taller',
      label: t('dashboardPages.taller', { defaultValue: 'Taller' }),
      target: resize('bottom', 1, 'top'),
    },
  ];
  return actions.flatMap(({ target, ...action }) =>
    target && canPlace(target, cards) ? [{ ...action, target }] : []
  );
}

function ResizeOutline({ edge }: { edge: DashboardResizeEdge }) {
  return (
    <View
      pointerEvents="none"
      className="absolute inset-0 rounded-xl border-2 border-accent-primary"
    >
      <View className={`absolute ${resizeHandleStyles[edge]}`}>
        <View className="h-3 w-3 rounded-full bg-accent-primary" />
      </View>
    </View>
  );
}

type TouchPoint = { x: number; y: number };

function ResizeHandle({
  edge,
  onStart,
  onMove,
  onEnd,
}: {
  edge: DashboardResizeEdge;
  onStart: (point: TouchPoint) => void;
  onMove: (event: PanGestureHandlerEventPayload) => void;
  onEnd: (event: PanGestureHandlerEventPayload, success: boolean) => void;
}) {
  const touchStart = useRef<TouchPoint>({ x: 0, y: 0 });
  const pan = Gesture.Pan()
    .minDistance(1)
    .maxPointers(1)
    .runOnJS(true)
    // The gesture callbacks run after render. Capture the down point before
    // Android resets the pan translation at activation.
    // eslint-disable-next-line react-hooks/refs
    .onBegin(({ absoluteX, absoluteY }) => {
      touchStart.current = { x: absoluteX, y: absoluteY };
    })
    // eslint-disable-next-line react-hooks/refs
    .onStart(() => onStart(touchStart.current))
    .onUpdate(onMove)
    .onEnd(onEnd);
  return (
    <GestureDetector gesture={pan}>
      <View
        collapsable={false}
        className={`absolute ${resizeHandleStyles[edge]}`}
        testID={`dashboard-resize-${edge}`}
      >
        <View
          pointerEvents="none"
          className="h-3 w-3 rounded-full bg-accent-primary"
        />
      </View>
    </GestureDetector>
  );
}

function EditorCardPreview({
  children,
  renderExample,
  title,
  resizable,
}: {
  children: ReactNode;
  renderExample: () => ReactNode;
  title: string;
  resizable: boolean;
}) {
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
  return (
    <>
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
    </>
  );
}

function CardDragSurface({
  children,
  renderExample,
  title,
  selected,
  resizable,
  dragging,
  holdMs,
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
  holdMs: number;
  actions: ReturnType<typeof cardPlacementActions>;
  onPlace: (card: DashboardCardInstance) => void;
  onStart: (
    edge: DashboardResizeEdge | undefined,
    size: LayoutRectangle | undefined,
    preview: ReactNode,
    point: TouchPoint
  ) => void;
  onMove: (event: PanGestureHandlerEventPayload) => void;
  onEnd: (event: PanGestureHandlerEventPayload) => void;
  onCancel: () => void;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const [layout, setLayout] = useState<LayoutRectangle>();
  const preview = (
    <EditorCardPreview
      title={title}
      resizable={resizable}
      renderExample={renderExample}
    >
      {children}
    </EditorCardPreview>
  );
  const dragHint = t('dashboardPages.dragCardHint', {
    defaultValue: 'Touch and hold, then drag to move this card.',
  });
  const finish = (event: PanGestureHandlerEventPayload, success: boolean) => {
    if (success) onEnd(event);
    else onCancel();
  };
  // Only the timer can pick up the card. An early swipe scrolls the page.
  const pan = Gesture.Pan()
    .activateAfterLongPress(holdMs)
    .minDistance(Number.MAX_SAFE_INTEGER)
    .maxPointers(1)
    .runOnJS(true)
    .onStart(({ absoluteX, absoluteY }) =>
      onStart(undefined, layout, preview, { x: absoluteX, y: absoluteY })
    )
    .onUpdate(onMove)
    .onEnd(finish);
  return (
    <View
      collapsable={false}
      className={resizable ? 'flex-1' : undefined}
      style={{ opacity: dragging ? 0 : 1 }}
      onLayout={(event) => {
        setLayout(event.nativeEvent.layout);
      }}
    >
      {preview}
      {selected && (
        <View
          pointerEvents="none"
          className="absolute inset-0 rounded-xl border-2 border-accent-primary"
        />
      )}
      <GestureDetector gesture={pan}>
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
        />
      </GestureDetector>
      {selected &&
        resizable &&
        resizeEdges.map((edge) => (
          <ResizeHandle
            key={edge}
            edge={edge}
            onStart={(point) => onStart(edge, layout, preview, point)}
            onMove={onMove}
            onEnd={finish}
          />
        ))}
    </View>
  );
}

type Drag = {
  card: DashboardCardInstance;
  edge?: DashboardResizeEdge;
  touchStart: TouchPoint;
  initialScroll: number;
  anchorY: number;
  origin: { top: number; left: number; width: number; height: number };
  preview: ReactNode;
  dx: number;
  dy: number;
  pointerY?: number;
  sourceCards: DashboardCardInstance[];
  visibleIds: ReadonlySet<string>;
  placement?: {
    key: string | number;
    valid: boolean;
    cards?: DashboardCardInstance[];
  };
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
  onCommitLayout,
}: {
  allCards: DashboardCardInstance[];
  cards: DashboardCardInstance[];
  date: string;
  wide: boolean;
  renderCard: (card: DashboardCardInstance) => ReactNode;
  selected?: string;
  onSelect: (id: string, openSettings: boolean) => void;
  onCommit: (card: DashboardCardInstance) => void;
  onCommitLayout: (
    cards: DashboardCardInstance[],
    sourceCards: DashboardCardInstance[]
  ) => void;
}) {
  const { t } = useTranslation();
  const { discreetMode } = useDiscreetMode();
  const [holdMs] = useState(getLongPressTimeout);
  const [width, setWidth] = useState(0);
  const [proposal, setProposal] = useState<{
    id: string;
    edge?: DashboardResizeEdge;
    valid: boolean;
    cards?: DashboardCardInstance[];
    preview: ReactNode;
    top: number;
    left: number;
    width: number;
    height: number;
  }>();
  const [reflowHeight, setReflowHeight] = useState(0);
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
    const intrinsic = usesIntrinsicDashboardHeight(current.card);
    const dy = current.dy + scrollY.current - current.initialScroll;
    const candidate = snapDashboardCard(
      current.card,
      intrinsic ? 0 : current.dx,
      dy,
      columnWidth,
      DASHBOARD_ROW_HEIGHT
    );
    if (dy === 0 && current.dx === 0) return candidate;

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
  const placementFor = (current: Drag) => {
    if (current.edge) {
      const dy = current.dy + scrollY.current - current.initialScroll;
      const cells = Math.round(
        isHorizontalEdge(current.edge)
          ? current.dx / columnWidth
          : dy / DASHBOARD_ROW_HEIGHT
      );
      if (current.placement?.key === cells) return current.placement;
      current.placement = {
        key: cells,
        valid: true,
        cards: planDashboardResize(
          current.sourceCards,
          current.card,
          current.edge,
          cells,
          current.visibleIds
        ),
      };
    } else {
      const card = snap(current);
      const key = `${card.row}:${card.column}`;
      if (current.placement?.key === key) return current.placement;
      const cards = reorderDashboardCards(
        current.sourceCards,
        card,
        current.visibleIds
      );
      const valid =
        Boolean(cards) ||
        (card.row === current.card.row && card.column === current.card.column);
      current.placement = { key, cards, valid };
    }
    return current.placement;
  };
  const updateProposal = (current: Drag) => {
    const { cards, valid } = placementFor(current);
    const frame = current.edge
      ? current.origin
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
      id: current.card.id,
      edge: current.edge,
      valid,
      cards,
      preview: current.preview,
    });
  };
  const cancel = () => {
    clearInterval(timer.current);
    drag.current = undefined;
    setProposal(undefined);
    setReflowHeight(0);
  };
  const start = (
    card: DashboardCardInstance,
    edge: DashboardResizeEdge | undefined,
    size: LayoutRectangle | undefined,
    preview: ReactNode,
    touchStart: TouchPoint
  ) => {
    if (!width || !size || drag.current) return;
    onSelect(card.id, false);
    if (!edge) fireLongPressHaptic();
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
      edge,
      sourceCards: allCards,
      visibleIds,
      touchStart,
      initialScroll: scrollY.current,
      anchorY: top + (band ? size.height : DASHBOARD_ROW_HEIGHT) / 2,
      origin: { top, left, width: size.width, height: size.height },
      preview,
      dx: 0,
      dy: 0,
    };
    updateProposal(drag.current);
    if (edge && isHorizontalEdge(edge)) return;
    timer.current = setInterval(() => {
      const current = drag.current;
      if (current?.pointerY === undefined || !bounds.current.height) return;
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
    current.dx = event.absoluteX - current.touchStart.x;
    current.dy = event.absoluteY - current.touchStart.y;
    current.pointerY = event.absoluteY;
    updateProposal(current);
  };
  const end = (event: PanGestureHandlerEventPayload) => {
    const current = drag.current;
    if (!current) return;
    current.dx = event.absoluteX - current.touchStart.x;
    current.dy = event.absoluteY - current.touchStart.y;
    const { cards } = placementFor(current);
    if (cards) onCommitLayout(cards, current.sourceCards);
    cancel();
  };
  const renderPreview = useCallback(
    (card: DashboardCardInstance) => {
      if (card.cardKey === 'dailyScores' && usesIntrinsicDashboardHeight(card))
        return renderDashboardCardExample(card, date);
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
    },
    [date, renderCard]
  );
  const titleFor = useCallback(
    (card: DashboardCardInstance) =>
      card.cardKey === 'cycle' && discreetMode
        ? t('dashboardSettings.wellness', { defaultValue: 'Wellness' })
        : dashboardCardDefinition(card.cardKey).title(t),
    [discreetMode, t]
  );
  const renderEditorCard = useCallback(
    (card: DashboardCardInstance) => (
      <EditorCardPreview
        title={titleFor(card)}
        resizable={dashboardCardDefinition(card.cardKey).heightMode === 'grid'}
        renderExample={() => renderDashboardCardExample(card, date)}
      >
        {renderPreview(card)}
      </EditorCardPreview>
    ),
    [date, renderPreview, titleFor]
  );
  const reflowCards = proposal?.cards;
  const activeId = proposal?.id;
  const resizeEdge = proposal?.edge;
  // The floating card updates on every pointer event. Rebuild the proposed
  // grid only when the snapped destination changes.
  const reflowPreview = useMemo(
    () =>
      reflowCards && (
        <View
          pointerEvents="none"
          testID="dashboard-reflow-preview"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          className="absolute inset-x-0 top-0"
          onLayout={(event) => {
            const height = event.nativeEvent.layout.height + trailingHeight;
            setReflowHeight((previous) => Math.max(previous, height));
          }}
        >
          <DashboardGrid
            cards={reflowCards}
            wide={wide}
            renderCard={(card) => {
              if (!visibleIds.has(card.id)) return null;
              const preview = renderEditorCard(card);
              if (card.id !== activeId) return preview;
              if (resizeEdge) {
                return (
                  <View className="flex-1">
                    {preview}
                    <ResizeOutline edge={resizeEdge} />
                  </View>
                );
              }
              const resizable =
                dashboardCardDefinition(card.cardKey).heightMode === 'grid';
              return (
                <View className={resizable ? 'flex-1' : undefined}>
                  <View
                    className={resizable ? 'opacity-0 flex-1' : 'opacity-0'}
                  >
                    {preview}
                  </View>
                  <View className="absolute inset-0 rounded-xl border-2 border-dashed border-accent-primary" />
                </View>
              );
            }}
          />
        </View>
      ),
    [
      activeId,
      reflowCards,
      renderEditorCard,
      resizeEdge,
      trailingHeight,
      visibleIds,
      wide,
    ]
  );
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
          style={{ minHeight: proposal ? reflowHeight : undefined }}
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        >
          {/* Keep the input grid mounted and its snap coordinates fixed while
              the preview reorders cards across grid bands. */}
          <View collapsable={false} style={{ opacity: reflowCards ? 0 : 1 }}>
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
                    dragging={proposal?.id === card.id}
                    holdMs={holdMs}
                    actions={placementActions[card.id]}
                    onPlace={place}
                    onStart={(edge, size, preview, touchStart) =>
                      start(card, edge, size, preview, touchStart)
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
          </View>
          {reflowPreview}
          <View style={{ height: trailingHeight }} />
          {proposal && !(resizeEdge && reflowCards) && (
            <View
              pointerEvents="none"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              className={`absolute z-10 overflow-hidden rounded-xl bg-surface ${proposal.edge ? '' : 'border'}`}
              style={{
                top: proposal.top,
                left: proposal.left,
                width: proposal.width,
                height: proposal.height,
                borderColor: proposal.valid ? accent : danger,
              }}
            >
              {proposal.preview}
              {proposal.edge && <ResizeOutline edge={proposal.edge} />}
            </View>
          )}
        </View>
      </ScrollView>
    </View>
  );
}
