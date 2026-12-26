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
  reconcileDashboardLayout,
  snapDashboardCard,
} from '../../src/utils/dashboardLayout';

describe('Dashboard layout', () => {
  it('uses the previous default visibility and order for new installs and untouched upgrades', () => {
    const defaults = defaultDashboardLayout();
    expect(defaults.pages).toHaveLength(1);
    expect(defaults.pages[0].cards.map(({ cardKey }) => cardKey)).toEqual(
      DASHBOARD_CARD_KEYS.filter(
        (key) => key !== 'oralCare' && key !== 'routines'
      )
    );
    expect(
      migrateDashboardLayout({ dashboardCardOrder: DASHBOARD_CARD_KEYS })
    ).toEqual(defaults);
  });

  it('preserves a legacy all-hidden layout for explicit editing', () => {
    const state = Object.fromEntries(
      DASHBOARD_CARD_KEYS.map((key) => [
        key === 'askSparky' ? 'askSparkyVisible' : key + 'CardVisible',
        false,
      ])
    );
    const migrated = migrateDashboardLayout(state);
    expect(migrated.isCustomized).toBe(true);
    expect(reconcileDashboardLayout(migrated).pages[0].cards).toEqual([]);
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
    const resized = snapDashboardCard(
      initial,
      (columnSpan - 2) * 90,
      (rowSpan - 2) * 96,
      90,
      96,
      true
    );
    expect(resized).toMatchObject({ columnSpan, rowSpan });
    expect(canPlace(resized, [])).toBe(true);
  });

  it('places distinct fixtures beside one another and rejects an overlapping drop', () => {
    const left = newDashboardCard('layoutDemo');
    const next = newDashboardCard('layoutDemo');
    const right = firstFree(next, [left]);
    expect(right).toMatchObject({ column: 2, row: 0 });
    const overlap = snapDashboardCard(right!, -100, 0, 100, 96, false);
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
