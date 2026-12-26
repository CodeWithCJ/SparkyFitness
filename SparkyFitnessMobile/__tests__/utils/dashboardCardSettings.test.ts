import { dashboardCardDefinition } from '../../src/constants/dashboardCards';
import {
  applyDashboardImport,
  parseDashboardBackup,
  serializeDashboardBackup,
} from '../../src/utils/dashboardBackup';
import {
  canAddDashboardCard,
  defaultDashboardLayout,
  newDashboardCard,
  reconcileDashboardLayout,
} from '../../src/utils/dashboardLayout';

jest.mock('../../src/constants/dashboardCards', () => {
  const actual = jest.requireActual<
    typeof import('../../src/constants/dashboardCards')
  >('../../src/constants/dashboardCards');
  const { defineDashboardCard } = jest.requireActual<
    typeof import('../../src/components/dashboard/cards/defineDashboardCard')
  >('../../src/components/dashboard/cards/defineDashboardCard');
  const { z } = jest.requireActual<typeof import('zod')>('zod');
  const hydration = defineDashboardCard({
    ...actual.dashboardCardDefinition('hydration'),
    key: 'hydration',
    loadView: async () => ({ default: () => null }),
    settings: {
      schema: z.object({ units: z.enum(['ml', 'oz']) }).strict(),
      defaults: { units: 'ml' },
    },
  });
  const mood = defineDashboardCard({
    ...actual.dashboardCardDefinition('mood'),
    key: 'mood',
    singlePage: true,
    loadView: async () => ({ default: () => null }),
    settings: {
      schema: z.object({ days: z.number().int().positive() }).strict(),
      defaults: { days: 7 },
    },
  });
  return {
    ...actual,
    dashboardCardDefinition: (
      key: Parameters<typeof actual.dashboardCardDefinition>[0]
    ) => ({
      ...actual.dashboardCardDefinition(key),
      ...(key === 'hydration' ? hydration : key === 'mood' ? mood : {}),
    }),
  };
});

const layoutWithSettings = () => {
  const layout = defaultDashboardLayout();
  const home = layout.pages[0];
  return {
    ...layout,
    isCustomized: true,
    pages: [
      {
        ...home,
        cards: [
          { ...newDashboardCard('hydration'), settings: { units: 'oz' } },
          { ...newDashboardCard('mood', 1), settings: { days: 14 } },
        ],
      },
      {
        ...home,
        id: 'other',
        cards: [
          { ...newDashboardCard('hydration'), settings: { units: 'ml' } },
        ],
      },
    ],
  };
};

describe('registered Dashboard settings', () => {
  it('hydrates, exports and imports each card’s settings and keeps separate copies', async () => {
    const layout = reconcileDashboardLayout(
      JSON.parse(JSON.stringify(layoutWithSettings()))
    );
    const { json } = await serializeDashboardBackup(layout, 'Home', jest.fn());
    const parsed = parseDashboardBackup(json);
    const replaced = applyDashboardImport(
      defaultDashboardLayout(),
      parsed,
      'replace',
      new Map()
    );
    expect(
      replaced.pages.map((page) => page.cards.map(({ settings }) => settings))
    ).toEqual([[{ units: 'oz' }, { days: 14 }], [{ units: 'ml' }]]);
  });

  it('falls back locally, omits invalid exports and rejects mismatched imports', async () => {
    const layout = layoutWithSettings();
    layout.pages[0].cards[0].settings = { days: 14 };
    const [card] = reconcileDashboardLayout(layout).pages[0].cards;
    expect(card.cardKey).toBe('hydration');
    expect(card.settings).toBeUndefined();
    expect(
      dashboardCardDefinition(card.cardKey).resolveSettings?.(card.settings)
    ).toEqual({ units: 'ml' });
    const { json } = await serializeDashboardBackup(layout, 'Home', jest.fn());
    expect(
      parseDashboardBackup(json).pages[0].cards[0].settings
    ).toBeUndefined();
    const raw = JSON.parse(json);
    raw.pages[0].cards[0].settings = { days: 14 };
    expect(() => parseDashboardBackup(JSON.stringify(raw))).toThrow('invalid');
  });

  it('enforces single-page cards on add, hydration and import', async () => {
    const layout = layoutWithSettings();
    const [home, other] = layout.pages;
    expect(canAddDashboardCard('mood', other, [home])).toBe(false);
    const { json } = await serializeDashboardBackup(layout, 'Home', jest.fn());
    const parsed = parseDashboardBackup(json);
    expect(() =>
      applyDashboardImport(layout, parsed, 'append', new Map())
    ).toThrow('invalid');
    const raw = JSON.parse(json);
    raw.pages[1].cards.push(raw.pages[0].cards[1]);
    expect(() => parseDashboardBackup(JSON.stringify(raw))).toThrow('invalid');
    other.cards.push({
      ...newDashboardCard('mood', 1),
      settings: { days: 30 },
    });
    expect(
      reconcileDashboardLayout(layout).pages[1].cards.map(
        ({ cardKey }) => cardKey
      )
    ).toEqual(['hydration']);
  });
});
