import { z } from 'zod';
import {
  DASHBOARD_CARD_KEYS,
  DASHBOARD_INSTANCE_KEYS,
  DASHBOARD_PAGE_ICONS,
  dashboardCardDefinition,
  type DashboardInstanceKey,
  type DashboardSize,
} from '../constants/dashboardCards';
import { newUuid } from './ids';

export const DASHBOARD_LAYOUT_VERSION = 1;
export const DASHBOARD_COLUMNS = 4;
export const DASHBOARD_ROW_HEIGHT = 96;
export const DASHBOARD_NAME_LIMIT = 80;
const dashboardEmoji =
  /^(?:\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})*(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})*)*)$/u;

export const dashboardIconSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('symbol'), name: z.enum(DASHBOARD_PAGE_ICONS) }),
  z.object({
    type: z.literal('emoji'),
    value: z.string().max(32).regex(dashboardEmoji),
  }),
  z.object({
    type: z.literal('image'),
    id: z.string().regex(/^[a-zA-Z0-9-]{1,80}$/),
  }),
]);
export type DashboardPageIcon = z.infer<typeof dashboardIconSchema>;
export const HOME_ICON = { type: 'symbol', name: 'home' } as const;

export const dashboardPositionSchema = z.object({
  column: z
    .number()
    .int()
    .min(0)
    .max(DASHBOARD_COLUMNS - 1),
  row: z.number().int().min(0),
  columnSpan: z.number().int().min(1).max(DASHBOARD_COLUMNS),
  rowSpan: z.number().int().min(1),
});
type Position = z.infer<typeof dashboardPositionSchema>;
export type DashboardCardInstance = Position & {
  id: string;
  cardKey: DashboardInstanceKey;
  settings?: unknown;
};
export type DashboardPage = {
  id: string;
  name: string;
  icon: DashboardPageIcon;
  cards: DashboardCardInstance[];
};
export type DashboardLayout = {
  version: number;
  pages: DashboardPage[];
  openingMode: 'first' | 'lastUsed';
  lastUsedPageId: string | null;
  isCustomized: boolean;
};

export function dashboardCardContext(
  card: DashboardCardInstance,
  date: string,
  isConnected: boolean
) {
  return {
    instanceId: card.id,
    date,
    size: { columnSpan: card.columnSpan, rowSpan: card.rowSpan },
    isConnected,
  };
}

export function canAddDashboardCard(
  key: DashboardInstanceKey,
  page: DashboardPage,
  otherPages: readonly DashboardPage[]
) {
  const hasCard = ({ cards }: DashboardPage) =>
    cards.some(({ cardKey }) => cardKey === key);
  return (
    !hasCard(page) &&
    (!dashboardCardDefinition(key).singlePage || !otherPages.some(hasCard))
  );
}

export function overlaps(a: Position, b: Position): boolean {
  return (
    a.column < b.column + b.columnSpan &&
    b.column < a.column + a.columnSpan &&
    a.row < b.row + b.rowSpan &&
    b.row < a.row + a.rowSpan
  );
}

export function canPlace(
  card: DashboardCardInstance,
  cards: readonly DashboardCardInstance[]
): boolean {
  const { minSize, maxSize } = dashboardCardDefinition(card.cardKey);
  return (
    dashboardPositionSchema.safeParse(card).success &&
    card.column + card.columnSpan <= DASHBOARD_COLUMNS &&
    Number.isSafeInteger(card.row + card.rowSpan) &&
    card.columnSpan >= minSize.columnSpan &&
    card.columnSpan <= maxSize.columnSpan &&
    card.rowSpan >= minSize.rowSpan &&
    card.rowSpan <= maxSize.rowSpan &&
    !cards.some((other) => other.id !== card.id && overlaps(card, other))
  );
}

export function gridEnd(cards: readonly Position[]) {
  return cards.reduce((end, card) => Math.max(end, card.row + card.rowSpan), 0);
}

export function reorderDashboardCards(
  cards: readonly DashboardCardInstance[],
  drop: DashboardCardInstance,
  visibleIds: ReadonlySet<string>
) {
  const source = cards.find(({ id }) => id === drop.id);
  const reserved = cards.filter(({ id }) => !visibleIds.has(id));
  if (!source || !visibleIds.has(drop.id) || !canPlace(drop, reserved))
    return undefined;
  if (source.row === drop.row && source.column === drop.column)
    return undefined;
  if (canPlace(drop, cards))
    return cards.map((card) => (card.id === drop.id ? drop : card));

  const movable = cards.filter(
    ({ id }) => id !== drop.id && visibleIds.has(id)
  );
  const down = drop.row > source.row;
  const hit = movable.filter((card) => overlaps(card, { ...drop, rowSpan: 1 }));
  // Align with the edge of the occupied slot so a tall card can take part
  // in a reorder without leaving an empty row between the two cards.
  let target = drop;
  if (hit.length && drop.row !== source.row) {
    const row = down
      ? Math.max(source.row + 1, gridEnd(hit) - drop.rowSpan)
      : Math.min(...hit.map((card) => card.row));
    const aligned = { ...drop, row };
    if (canPlace(aligned, reserved)) target = aligned;
  }
  const shift = (direction: -1 | 1) =>
    shiftDashboardCards(cards, target, reserved, movable, direction);
  return down ? (shift(-1) ?? shift(1)) : shift(1);
}

function shiftDashboardCards(
  cards: readonly DashboardCardInstance[],
  target: DashboardCardInstance,
  reserved: readonly DashboardCardInstance[],
  movable: readonly DashboardCardInstance[],
  direction: -1 | 1
) {
  const placed = new Map([[target.id, target]]);
  const ordered = [...movable].sort((a, b) =>
    direction === 1 ? a.row - b.row : b.row + b.rowSpan - a.row - a.rowSpan
  );
  for (const card of ordered) {
    let next = card;
    // Move only cards in the way, keeping their columns and dimensions.
    while (true) {
      const collisions = [...reserved, ...placed.values()].filter((item) =>
        overlaps(next, item)
      );
      if (!collisions.length) break;
      const row =
        direction === 1
          ? Math.max(...collisions.map((item) => item.row + item.rowSpan))
          : Math.min(...collisions.map((item) => item.row - card.rowSpan));
      next = { ...card, row };
    }
    if (next !== card && !canPlace(next, reserved)) return undefined;
    placed.set(card.id, next);
  }
  return cards.map((card) => placed.get(card.id) ?? card);
}

export function firstFree(
  card: DashboardCardInstance,
  cards: readonly DashboardCardInstance[]
) {
  // A free rectangle can always start at row zero or just below a card.
  const rows = [
    ...new Set([0, ...cards.map((item) => item.row + item.rowSpan)]),
  ].sort((a, b) => a - b);
  for (const row of rows) {
    for (
      let column = 0;
      column + card.columnSpan <= DASHBOARD_COLUMNS;
      column++
    ) {
      const candidate = { ...card, row, column };
      if (canPlace(candidate, cards)) return candidate;
    }
  }
  return undefined;
}

export function snapDashboardCard(
  card: DashboardCardInstance,
  dx: number,
  dy: number,
  columnWidth: number,
  rowHeight: number
) {
  return {
    ...card,
    column: card.column + Math.round(dx / columnWidth),
    row: card.row + Math.round(dy / rowHeight),
  };
}

export type DashboardResizeEdge = 'left' | 'right' | 'top' | 'bottom';

export function resizeDashboardCard(
  card: DashboardCardInstance,
  edge: DashboardResizeEdge,
  cells: number,
  cards: readonly DashboardCardInstance[]
) {
  const { minSize, maxSize } = dashboardCardDefinition(card.cardKey);
  const horizontal = edge === 'left' || edge === 'right';
  const leading = edge === 'left' || edge === 'top';
  const span = horizontal ? card.columnSpan : card.rowSpan;
  const min = horizontal ? minSize.columnSpan : minSize.rowSpan;
  const max = horizontal ? maxSize.columnSpan : maxSize.rowSpan;
  const target = Math.min(
    max,
    Math.max(min, span + (leading ? -cells : cells))
  );
  // Keep the opposite edge fixed and stop growing at the first occupied cell.
  for (let size = target; size !== span; size += Math.sign(span - target)) {
    const candidate = horizontal
      ? {
          ...card,
          column: leading ? card.column + span - size : card.column,
          columnSpan: size,
        }
      : {
          ...card,
          row: leading ? card.row + span - size : card.row,
          rowSpan: size,
        };
    if (canPlace(candidate, cards)) return candidate;
  }
  return card;
}

export function planDashboardResize(
  cards: readonly DashboardCardInstance[],
  source: DashboardCardInstance,
  edge: DashboardResizeEdge,
  cells: number,
  visibleIds: ReadonlySet<string>
) {
  const reserved = cards.filter(({ id }) => !visibleIds.has(id));
  const card = resizeDashboardCard(source, edge, cells, reserved);
  if (card === source) return undefined;
  if (canPlace(card, cards)) {
    return cards.map((item) => (item.id === card.id ? card : item));
  }

  // Keep the resized rectangle anchored while moving the affected cards.
  const movable = cards.filter(
    ({ id }) => id !== card.id && visibleIds.has(id)
  );
  return (
    (edge === 'top'
      ? shiftDashboardCards(cards, card, reserved, movable, -1)
      : undefined) ?? shiftDashboardCards(cards, card, reserved, movable, 1)
  );
}

export function newDashboardCard(
  cardKey: DashboardInstanceKey,
  row = 0,
  size: DashboardSize = dashboardCardDefinition(cardKey).defaultSize
): DashboardCardInstance {
  return { id: newUuid(), cardKey, column: 0, row, ...size };
}

export function defaultDashboardLayout(): DashboardLayout {
  const cards: DashboardCardInstance[] = [];
  for (const cardKey of DASHBOARD_CARD_KEYS) {
    const definition = dashboardCardDefinition(cardKey);
    if (!definition.defaultVisible) continue;
    const card = {
      id: 'home-' + cardKey,
      cardKey,
      row: gridEnd(cards),
      column: 0,
      ...definition.defaultSize,
    };
    if (canPlace(card, cards)) cards.push(card);
  }
  return {
    version: DASHBOARD_LAYOUT_VERSION,
    pages: [
      {
        id: 'home',
        name: '',
        icon: HOME_ICON,
        cards,
      },
    ],
    openingMode: 'first',
    lastUsedPageId: null,
    isCustomized: false,
  };
}

// The previous default Home order, including the share action below the cards.
const legacyOrder = [
  'calorieRing',
  'dailyScores',
  'bodyBatteryStress',
  'askSparky',
  'macros',
  'exercise',
  'trainingLoad',
  'hydration',
  'caffeine',
  'bloodAlcohol',
  'fasting',
  'cycle',
  'medications',
  'symptoms',
  'mood',
  'progressPhotos',
  'healthTrends',
  'mindfulness',
  'oralCare',
  'routines',
  'labResults',
  'challenges',
  'achievements',
  'shareLoggingStreak',
] as const;
const legacyVisible = (key: (typeof legacyOrder)[number]) =>
  key !== 'oralCare' && key !== 'routines';

export function migrateDashboardLayout(
  state: Record<string, unknown>
): DashboardLayout {
  const layout = defaultDashboardLayout();
  const order = Array.isArray(state.dashboardCardOrder)
    ? [
        ...new Set(
          state.dashboardCardOrder.filter(
            (key): key is (typeof legacyOrder)[number] =>
              legacyOrder.includes(key)
          )
        ),
      ]
    : [];
  const resolved = [
    ...order,
    ...legacyOrder.filter((key) => !order.includes(key)),
  ];
  const visible = (key: (typeof legacyOrder)[number]) => {
    if (key === 'shareLoggingStreak') return true;
    const value =
      state[key === 'askSparky' ? 'askSparkyVisible' : key + 'CardVisible'];
    return typeof value === 'boolean' ? value : legacyVisible(key);
  };
  if (
    resolved.every(
      (key, index) =>
        key === legacyOrder[index] && visible(key) === legacyVisible(key)
    )
  )
    return layout;
  return {
    ...layout,
    isCustomized: true,
    pages: [
      {
        ...layout.pages[0],
        cards: resolved
          .filter(visible)
          .reduce<DashboardCardInstance[]>((cards, key) => {
            const card = newDashboardCard(key, gridEnd(cards));
            if (canPlace(card, cards)) cards.push(card);
            return cards;
          }, []),
      },
    ],
  };
}

const storedCard = z.object({
  column: z.number().catch(0),
  row: z.number().catch(-1),
  columnSpan: z.number().catch(-1),
  rowSpan: z.number().catch(-1),
  id: z.string().min(1),
  cardKey: z.string(),
  settings: z.unknown().optional(),
});
const storedPage = z.object({
  id: z.string().min(1),
  name: z.string().catch(''),
  icon: dashboardIconSchema.catch(HOME_ICON),
  cards: z.array(z.unknown()).catch([]),
});
const storedLayout = z.object({
  pages: z.array(z.unknown()),
  openingMode: z.enum(['first', 'lastUsed']).catch('first'),
  lastUsedPageId: z.string().nullable().catch(null),
  isCustomized: z.boolean().catch(true),
});

export function normalizeDailyScoresCard<
  T extends { cardKey: string; settings?: unknown },
>(card: T) {
  if (card.cardKey !== 'dailyScoresV2') return card;
  return {
    ...card,
    cardKey: 'dailyScores',
    settings: card.settings ?? {
      showTitle: false,
      primary: 'recovery',
      days: '7',
    },
  };
}

export function reconcileDashboardLayout(value: unknown): DashboardLayout {
  const result = storedLayout.safeParse(value);
  if (!result.success) return defaultDashboardLayout();
  const { openingMode, lastUsedPageId, isCustomized } = result.data;
  const ids = new Set<string>();
  const singlePageKeys = new Set<DashboardInstanceKey>();
  const pages = result.data.pages.flatMap((item) => {
    const page = storedPage.safeParse(item);
    if (!page.success || ids.has(page.data.id)) return [];
    ids.add(page.data.id);
    const cards: DashboardCardInstance[] = [];
    const displaced: DashboardCardInstance[] = [];
    const used = new Set<DashboardInstanceKey>();
    const storedCards = page.data.cards.flatMap((entry) => {
      const card = storedCard.safeParse(entry);
      return card.success ? [card.data] : [];
    });
    const hasResizableScores = storedCards.some(
      (card) => card.cardKey === 'dailyScoresV2'
    );
    for (const card of storedCards) {
      if (hasResizableScores && card.cardKey === 'dailyScores') continue;
      const { id, settings, cardKey, ...position } =
        normalizeDailyScoresCard(card);
      const key = cardKey as DashboardInstanceKey;
      if (
        !DASHBOARD_INSTANCE_KEYS.includes(key) ||
        used.has(key) ||
        singlePageKeys.has(key)
      )
        continue;
      used.add(key);
      const definition = dashboardCardDefinition(key);
      if (definition.singlePage) singlePageKeys.add(key);
      const parsed = definition.parseSettings?.(settings);
      const instance = {
        ...position,
        id: ids.has(id) ? newUuid() : id,
        cardKey: key,
        ...(parsed !== undefined ? { settings: parsed } : {}),
      };
      ids.add(instance.id);
      if (canPlace(instance, cards)) cards.push(instance);
      else displaced.push({ ...instance, ...definition.defaultSize });
    }
    for (const card of displaced) {
      const placement = firstFree(card, cards);
      if (placement) cards.push(placement);
    }
    return [{ ...page.data, cards }];
  });
  const defaults = defaultDashboardLayout();
  if (!pages.length) return { ...defaults, openingMode };
  if (!isCustomized) {
    const home = pages[0];
    for (const card of defaults.pages[0].cards) {
      if (!canAddDashboardCard(card.cardKey, home, pages.slice(1))) continue;
      const appended = { ...card, row: gridEnd(home.cards) };
      if (canPlace(appended, home.cards)) home.cards.push(appended);
    }
  }
  return {
    version: DASHBOARD_LAYOUT_VERSION,
    pages,
    openingMode,
    lastUsedPageId: pages.some((page) => page.id === lastUsedPageId)
      ? lastUsedPageId
      : null,
    isCustomized,
  };
}

export function openingDashboardPage(layout: DashboardLayout): string {
  return (
    (layout.openingMode === 'lastUsed' &&
      layout.pages.find((page) => page.id === layout.lastUsedPageId)) ||
    layout.pages[0]
  ).id;
}

export function moveDashboardCard(
  source: DashboardPage,
  destination: DashboardPage,
  card: DashboardCardInstance
): [DashboardPage, DashboardPage] | undefined {
  if (
    source.cards.length < 2 ||
    !canAddDashboardCard(card.cardKey, destination, [])
  )
    return undefined;
  const placement = firstFree(card, destination.cards);
  if (!placement) return undefined;
  return [
    { ...source, cards: source.cards.filter((item) => item.id !== card.id) },
    { ...destination, cards: [...destination.cards, placement] },
  ];
}
