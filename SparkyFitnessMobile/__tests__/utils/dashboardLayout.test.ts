import { DASHBOARD_CARD_KEYS } from '../../src/constants/dashboardCards';
import {
  canPlace,
  defaultDashboardLayout,
  firstFree,
  HOME_ICON,
  migrateDashboardLayout,
  moveDashboardCard,
  newDashboardCard,
  openingDashboardPage,
  planDashboardResize,
  reconcileDashboardLayout,
  reorderDashboardCards,
  resizeDashboardCard,
  snapDashboardCard,
} from '../../src/utils/dashboardLayout';

describe('Dashboard layout', () => {
  it('inserts a card directly above occupied rows and moves it down again', () => {
    const first = newDashboardCard('hydration', 0);
    const second = newDashboardCard('macros', 1);
    const third = newDashboardCard('mood', 2);
    const cards = [first, second, third];
    const visible = new Set(cards.map(({ id }) => id));

    const reordered = reorderDashboardCards(
      cards,
      { ...third, row: 0 },
      visible
    );
    expect(reordered).toEqual([
      { ...first, row: 1 },
      { ...second, row: 2 },
      { ...third, row: 0 },
    ]);
    expect(reorderDashboardCards(reordered!, third, visible)).toEqual(cards);
  });

  it('reorders mixed sizes without moving cards next to the drop', () => {
    const size = { columnSpan: 2, rowSpan: 1 };
    const left = newDashboardCard('layoutDemo', 0, size);
    const right = { ...newDashboardCard('layoutDemo', 0, size), column: 2 };
    const wide = newDashboardCard('hydration', 2);
    const cards = [left, right, wide];
    const visible = new Set(cards.map(({ id }) => id));

    const reordered = reorderDashboardCards(
      cards,
      { ...wide, row: 0 },
      visible
    );
    expect(reordered).toEqual([
      { ...left, row: 1 },
      { ...right, row: 1 },
      { ...wide, row: 0 },
    ]);
    expect(reorderDashboardCards(cards, { ...left, row: 2 }, visible)).toEqual([
      { ...left, row: 2 },
      right,
      { ...wide, row: 1 },
    ]);
  });

  it('keeps hidden card positions reserved during a reorder', () => {
    const first = newDashboardCard('hydration', 0);
    const hidden = newDashboardCard('mood', 1);
    const last = newDashboardCard('macros', 2);
    const cards = [first, hidden, last];
    const visible = new Set([first.id, last.id]);

    expect(
      reorderDashboardCards(cards, { ...last, row: 1 }, visible)
    ).toBeUndefined();
    expect(reorderDashboardCards(cards, { ...last, row: 0 }, visible)).toEqual([
      { ...first, row: 2 },
      hidden,
      { ...last, row: 0 },
    ]);
  });

  it('inserts above or below a tall card without leaving an empty row', () => {
    const tall = newDashboardCard('layoutDemo', 0, {
      columnSpan: 4,
      rowSpan: 2,
    });
    const short = newDashboardCard('hydration', 2);
    const cards = [tall, short];
    const visible = new Set(cards.map(({ id }) => id));

    const above = reorderDashboardCards(cards, { ...short, row: 1 }, visible);
    expect(above).toEqual([
      { ...tall, row: 1 },
      { ...short, row: 0 },
    ]);
    expect(
      reorderDashboardCards(above!, { ...short, row: 1 }, visible)
    ).toEqual(cards);
  });

  it('uses the previous default visibility and order for new installs and untouched upgrades', () => {
    const defaults = defaultDashboardLayout();
    expect(defaults.pages).toHaveLength(1);
    const previousHomeOrder = [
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
      'labResults',
      'challenges',
      'achievements',
      'shareLoggingStreak',
    ];
    expect(defaults.pages[0].cards.map(({ cardKey }) => cardKey)).toEqual(
      previousHomeOrder
    );
    const legacyOrder = [
      ...previousHomeOrder.slice(0, -4),
      'oralCare',
      'routines',
      ...previousHomeOrder.slice(-4, -1),
    ];
    expect(migrateDashboardLayout({ dashboardCardOrder: legacyOrder })).toEqual(
      defaults
    );
    expect(
      migrateDashboardLayout({
        dashboardCardOrder: legacyOrder.filter((key) => key !== 'achievements'),
      })
    ).toEqual(defaults);
  });

  it('preserves the share action when all legacy card switches were off', () => {
    const state = Object.fromEntries(
      DASHBOARD_CARD_KEYS.filter((key) => key !== 'shareLoggingStreak').map(
        (key) => [
          key === 'askSparky' ? 'askSparkyVisible' : key + 'CardVisible',
          false,
        ]
      )
    );
    const migrated = migrateDashboardLayout(state);
    expect(migrated.isCustomized).toBe(true);
    expect(
      reconcileDashboardLayout(migrated).pages[0].cards.map(
        ({ cardKey }) => cardKey
      )
    ).toEqual(['shareLoggingStreak']);
  });

  it('recovers malformed icons and overlaps while holding on to valid coordinates', () => {
    const fixed = newDashboardCard('hydration', 7);
    const broken = { ...newDashboardCard('mood', 7), rowSpan: 29 };
    const layout = reconcileDashboardLayout({
      pages: [
        {
          id: 'existing',
          name: 'Training',
          icon: { type: 'image', id: '../bad' },
          cards: [
            broken,
            fixed,
            { ...fixed, id: 'extra' },
            { ...fixed, cardKey: 'gone' },
          ],
        },
      ],
    });
    expect(layout.pages[0].icon).toEqual(HOME_ICON);
    expect(layout.pages[0].cards).toEqual([
      fixed,
      { ...broken, row: 0, rowSpan: 1 },
    ]);
  });

  it('appends defaults at the end of untouched layouts and preserves gaps elsewhere', () => {
    const initial = defaultDashboardLayout();
    const card = { ...initial.pages[0].cards[0], row: 12 };
    const pages = [{ ...initial.pages[0], cards: [card] }];
    const upgraded = reconcileDashboardLayout({ ...initial, pages });
    expect(upgraded.pages[0].cards[0]).toEqual(card);
    expect(upgraded.pages[0].cards[1].row).toBe(13);
    expect(
      reconcileDashboardLayout({ ...initial, pages, isCustomized: true }).pages
    ).toEqual(pages);
  });

  it.each(
    [2, 3, 4].flatMap((columnSpan) =>
      [1, 2, 3].map((rowSpan) => [columnSpan, rowSpan])
    )
  )('accepts the flexible size %i × %i', (columnSpan, rowSpan) => {
    const initial = newDashboardCard('layoutDemo');
    const wider = resizeDashboardCard(initial, 'right', columnSpan - 2, []);
    const resized = resizeDashboardCard(wider, 'bottom', rowSpan - 2, []);
    expect(resized).toMatchObject({ columnSpan, rowSpan });
    expect(canPlace(resized, [])).toBe(true);
  });

  it('anchors the opposite edge and stops at occupied cells and grid boundaries', () => {
    const card = { ...newDashboardCard('layoutDemo', 3), column: 2 };
    const short = { ...card, rowSpan: 1 };
    const blocker = { ...newDashboardCard('layoutDemo'), column: 2 };
    expect(resizeDashboardCard(card, 'left', -5, [])).toMatchObject({
      column: 0,
      columnSpan: 4,
    });
    expect(resizeDashboardCard(card, 'right', 5, [])).toBe(card);
    expect(resizeDashboardCard(short, 'top', -2, [blocker])).toMatchObject({
      row: 2,
      rowSpan: 2,
    });
    const expanded = resizeDashboardCard(card, 'left', -2, []);
    expect(resizeDashboardCard(expanded, 'left', 2, [])).toEqual(card);
  });

  it('reflows a chain of visible cards around a resize and preserves reserved slots', () => {
    const size = { columnSpan: 2, rowSpan: 1 };
    const source = newDashboardCard('layoutDemo', 0, size);
    const neighbor = { ...newDashboardCard('layoutDemo', 0, size), column: 2 };
    const reserved = { ...newDashboardCard('layoutDemo', 1, size), column: 2 };
    const next = { ...newDashboardCard('layoutDemo', 2, size), column: 2 };
    const cards = [source, neighbor, reserved, next];
    const visible = new Set([source.id, neighbor.id, next.id]);
    const card = { ...source, columnSpan: 3 };

    expect(planDashboardResize(cards, source, 'right', 1, visible)).toEqual([
      card,
      { ...neighbor, row: 2 },
      reserved,
      { ...next, row: 3 },
    ]);
    expect(planDashboardResize(cards, source, 'bottom', 1, visible)).toEqual([
      { ...source, rowSpan: 2 },
      neighbor,
      reserved,
      next,
    ]);
    expect(
      planDashboardResize(cards, source, 'right', 1, new Set([source.id]))
    ).toBeUndefined();
  });

  it('places distinct fixtures beside one another and rejects an overlapping drop', () => {
    const left = newDashboardCard('layoutDemo');
    const next = newDashboardCard('layoutDemo');
    const right = firstFree(next, [left]);
    expect(right).toMatchObject({ column: 2, row: 0 });
    const overlap = snapDashboardCard(right!, -100, 0, 100, 96);
    expect(canPlace(overlap, [left, right!])).toBe(false);
    expect(right!.column).toBe(2);
    expect(firstFree(newDashboardCard('hydration'), [left, right!])?.row).toBe(
      2
    );
  });

  it('retains the last opening page by ID through reorder and falls back on removal', () => {
    const layout = defaultDashboardLayout();
    const second = { ...layout.pages[0], id: 'second' };
    layout.pages.push(second);
    layout.lastUsedPageId = second.id;
    expect(openingDashboardPage(layout)).toBe('home');
    const last = { ...layout, openingMode: 'lastUsed' as const };
    expect(openingDashboardPage(last)).toBe(second.id);
    expect(openingDashboardPage({ ...last, pages: [layout.pages[0]] })).toBe(
      'home'
    );
  });

  it('allows repetition by page, blocks invalid moves, and preserves instance settings on movement', () => {
    const demo = {
      ...newDashboardCard('layoutDemo'),
      settings: { display: 'line' as const, values: false, labels: true },
    };
    const source = {
      id: 'source',
      name: 'Source',
      icon: HOME_ICON,
      cards: [demo],
    };
    const destination = {
      ...source,
      id: 'destination',
      cards: [newDashboardCard('layoutDemo')],
    };
    expect(moveDashboardCard(source, destination, demo)).toBeUndefined();
    const withExtra = {
      ...source,
      cards: [demo, newDashboardCard('hydration', 2)],
    };
    expect(moveDashboardCard(withExtra, destination, demo)).toBeUndefined();
    const moved = moveDashboardCard(
      withExtra,
      { ...destination, cards: [newDashboardCard('mood')] },
      demo
    );
    expect(moved?.[0].cards).toEqual([withExtra.cards[1]]);
    expect(moved?.[1].cards[1]).toMatchObject({
      id: demo.id,
      row: 1,
      settings: demo.settings,
    });
    expect(destination.cards[0].settings).toBeUndefined();
  });

  it('excludes the fixture registry on production module load', () => {
    const original = global.__DEV__;
    try {
      global.__DEV__ = false;
      jest.isolateModules(() => {
        expect(
          require('../../src/constants/dashboardCards').DASHBOARD_INSTANCE_KEYS
        ).not.toContain('layoutDemo');
      });
    } finally {
      global.__DEV__ = original;
    }
  });
});
