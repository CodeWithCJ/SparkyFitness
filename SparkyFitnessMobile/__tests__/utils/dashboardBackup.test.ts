import { Directory } from 'expo-file-system';
import {
  applyDashboardImport,
  parseDashboardBackup,
  serializeDashboardBackup,
} from '../../src/utils/dashboardBackup';
import {
  defaultDashboardLayout,
  HOME_ICON,
  newDashboardCard,
} from '../../src/utils/dashboardLayout';
import { stageDashboardImages } from '../../src/services/dashboardLayoutFile';
import {
  cleanDashboardImages,
  deleteDashboardImage,
} from '../../src/services/dashboardImages';

jest.mock('expo-file-system', () => ({
  Directory: jest
    .fn()
    .mockImplementation(() => ({ exists: true, list: () => [] })),
  Paths: { document: 'file:///document/' },
}));

jest.mock('../../src/services/dashboardImages', () => ({
  ...jest.requireActual('../../src/services/dashboardImages'),
  deleteDashboardImage: jest.fn(),
  restoreDashboardImage: jest.fn(),
}));

const jpeg =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCACAAIADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFgEBAQEAAAAAAAAAAAAAAAAAAAQG/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AhwDcpgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAH/9k=';
const sampleLayout = () => ({
  ...defaultDashboardLayout(),
  openingMode: 'lastUsed' as const,
  lastUsedPageId: 'emoji',
  pages: [
    {
      id: 'image',
      name: 'Training',
      icon: { type: 'image' as const, id: 'file-123' },
      cards: [newDashboardCard('hydration', 7), newDashboardCard('layoutDemo')],
    },
    {
      id: 'emoji',
      name: 'Sleep',
      icon: { type: 'emoji' as const, value: '🌙' },
      cards: [newDashboardCard('hydration', 10)],
    },
    {
      id: 'fixture-only',
      name: 'Sample',
      icon: HOME_ICON,
      cards: [newDashboardCard('layoutDemo')],
    },
  ],
});

async function exported() {
  const { json } = await serializeDashboardBackup(
    sampleLayout(),
    'Home',
    async () => jpeg
  );
  return json;
}

describe('Dashboard layout backups', () => {
  it('round-trips icons, gaps and duplicate cards on different pages, excluding development fixtures and private fields', async () => {
    const read = jest.fn(async () => jpeg);
    const original = { ...sampleLayout(), serverUrl: 'sensitive', debug: true };
    const { json } = await serializeDashboardBackup(original, 'Home', read);
    expect(json).not.toMatch(
      /sensitive|debug|layoutDemo|fixture-only|file-123/
    );
    expect(read).toHaveBeenCalledWith('file-123');
    const parsed = parseDashboardBackup(json);
    expect(parsed.images).toEqual({ 'image-1': jpeg });
    const replaced = applyDashboardImport(
      defaultDashboardLayout(),
      parsed,
      'replace',
      new Map([['image-1', 'new-local-id']])
    );
    expect(replaced.pages.map((page) => page.cards[0].row)).toEqual([7, 10]);
    expect(replaced.pages.map((page) => page.cards[0].cardKey)).toEqual([
      'hydration',
      'hydration',
    ]);
    expect(replaced.pages.map((page) => page.icon)).toEqual([
      { type: 'image', id: 'new-local-id' },
      { type: 'emoji', value: '🌙' },
    ]);
    expect(replaced.openingMode).toBe('lastUsed');
    expect(replaced.lastUsedPageId).toBe(replaced.pages[1].id);
  });

  it('appends with fresh IDs while keeping the opening preference and all original IDs', async () => {
    const original = sampleLayout();
    const imported = parseDashboardBackup(await exported());
    const appended = applyDashboardImport(
      original,
      imported,
      'append',
      new Map([['image-1', 'restored']])
    );
    expect(appended.pages.slice(0, original.pages.length)).toEqual(
      original.pages
    );
    expect(appended.lastUsedPageId).toBe(original.lastUsedPageId);
    expect(appended.openingMode).toBe(original.openingMode);
    expect(new Set(appended.pages.map((page) => page.id)).size).toBe(
      appended.pages.length
    );
    const cardIds = appended.pages.flatMap(({ cards }) =>
      cards.map(({ id }) => id)
    );
    expect(new Set(cardIds).size).toBe(cardIds.length);
  });

  it('skips unsupported cards and pages with only unsupported cards', async () => {
    const raw = JSON.parse(await exported());
    raw.pages[0].cards[0].cardKey = 'future';
    const parsed = parseDashboardBackup(JSON.stringify(raw));
    expect(parsed.skippedCards).toBe(1);
    expect(parsed.skippedPages).toBe(1);
    expect(parsed.pages.map((page) => page.id)).toEqual(['emoji']);
    expect(parsed.images).toEqual({});
    raw.pages[1].cards[0].cardKey = 'future';
    expect(() => parseDashboardBackup(JSON.stringify(raw))).toThrow('empty');
  });

  it.each([
    [
      'newer version',
      (raw) => {
        raw.version = 4;
      },
      'version',
    ],
    [
      'oversized image',
      (raw) => {
        raw.images['image-1'] = 'A'.repeat(131073);
      },
      'invalid',
    ],
    [
      'non-image content',
      (raw) => {
        raw.images['image-1'] = 'YQ==';
      },
      'invalid',
    ],
    [
      'missing image',
      (raw) => {
        raw.images = {};
      },
      'invalid',
    ],
    [
      'overlap',
      (raw) => {
        raw.pages[0].cards.push({
          ...raw.pages[0].cards[0],
          cardKey: 'exercise',
        });
      },
      'invalid',
    ],
    [
      'duplicate card',
      (raw) => {
        raw.pages[0].cards.push({ ...raw.pages[0].cards[0], row: 8 });
      },
      'invalid',
    ],
    [
      'duplicate page',
      (raw) => {
        raw.pages.push(raw.pages[0]);
      },
      'invalid',
    ],
    [
      'out-of-bounds position',
      (raw) => {
        raw.pages[0].cards[0].column = 2;
      },
      'invalid',
    ],
    [
      'non-integer position',
      (raw) => {
        raw.pages[0].cards[0].row = 0.1;
      },
      'invalid',
    ],
    [
      'unsupported settings',
      (raw) => {
        raw.pages[0].cards[0].settings = { credential: 'secret' };
      },
      'invalid',
    ],
    [
      'empty page',
      (raw) => {
        raw.pages[0].cards = [];
      },
      'invalid',
    ],
  ] as const)(
    'rejects %s without changing the layout',
    async (_title, mutate, reason) => {
      const text = await exported();
      const raw = JSON.parse(text);
      mutate(raw);
      expect(() => parseDashboardBackup(JSON.stringify(raw))).toThrow(reason);
    }
  );

  it('flags invalid JSON and an oversized backup', () => {
    expect(() => parseDashboardBackup('{')).toThrow('invalid');
    expect(() => parseDashboardBackup(' '.repeat(4 * 1024 * 1024 + 1))).toThrow(
      'large'
    );
  });

  it('falls back to a symbol when a custom image is missing during export', async () => {
    const result = await serializeDashboardBackup(
      sampleLayout(),
      'Home',
      async () => {
        throw Error('missing');
      }
    );
    expect(result.missingImages).toBe(1);
    expect(parseDashboardBackup(result.json).pages[0].icon).toEqual(HOME_ICON);
  });

  it('cleans up staged images if a later image fails and only commits after all images succeed', async () => {
    const parsed = parseDashboardBackup(await exported());
    parsed.images['image-2'] = jpeg;
    const commit = jest.fn();
    const restore = jest
      .fn()
      .mockResolvedValueOnce('new-file')
      .mockRejectedValueOnce(Error('failed'));
    await expect(stageDashboardImages(parsed, commit, restore)).rejects.toThrow(
      'failed'
    );
    expect(commit).not.toHaveBeenCalled();
    expect(deleteDashboardImage).toHaveBeenCalledWith('new-file');

    restore
      .mockReset()
      .mockResolvedValueOnce('one')
      .mockResolvedValueOnce('two');
    await stageDashboardImages(parsed, commit, restore);
    expect(commit).toHaveBeenCalledWith(
      new Map([
        ['image-1', 'one'],
        ['image-2', 'two'],
      ])
    );
  });
  it('keeps cleanup from scanning icons until import commits', async () => {
    const parsed = parseDashboardBackup(await exported());
    const directory = jest.mocked(Directory);
    directory.mockClear();
    await stageDashboardImages(
      parsed,
      async () => {
        cleanDashboardImages([]);
        expect(directory).not.toHaveBeenCalled();
      },
      async () => {
        cleanDashboardImages([]);
        expect(directory).not.toHaveBeenCalled();
        return 'staged-icon';
      }
    );

    cleanDashboardImages([]);
    expect(directory).toHaveBeenCalledTimes(1);
  });

  it('cleans up all imported files if the layout itself cannot be saved', async () => {
    const parsed = parseDashboardBackup(await exported());
    const commit = jest.fn().mockRejectedValue(new Error('cannot persist'));
    await expect(
      stageDashboardImages(parsed, commit, async () => 'new-local-file')
    ).rejects.toThrow('cannot persist');
    expect(deleteDashboardImage).toHaveBeenCalledWith('new-local-file');
  });
});

describe('Dashboard score card backup versions', () => {
  it('round-trips the logging streak action and other compatible cards in v1', async () => {
    const layout = defaultDashboardLayout();
    const legacy = newDashboardCard('dailyScores', 2);
    const goal = {
      ...newDashboardCard('goalProgress', 5),
      settings: { showTitle: false, metric: 'protein' },
    };
    const battery = newDashboardCard('bodyBatteryStress', 3);
    const streak = newDashboardCard('shareLoggingStreak', 6);
    layout.pages[0]!.cards = [legacy, battery, goal, streak];

    const { json } = await serializeDashboardBackup(
      layout,
      'Home',
      async () => ''
    );
    expect(JSON.parse(json).version).toBe(1);
    expect(parseDashboardBackup(json).pages[0]?.cards).toEqual([
      { ...legacy, id: 'home-0' },
      { ...battery, id: 'home-1' },
      { ...goal, id: 'home-2' },
      { ...streak, id: 'home-3' },
    ]);
  });

  it('consolidates v2 score cards and exports the unified card settings in v3', async () => {
    const layout = defaultDashboardLayout();
    const legacy = newDashboardCard('dailyScores', 0);
    const resizable = {
      ...newDashboardCard('dailyScores', 4, { columnSpan: 2, rowSpan: 2 }),
      settings: { showTitle: true, primary: 'sleep', days: '30' },
    };
    const second = {
      ...newDashboardCard('dailyScores', 8, { columnSpan: 3, rowSpan: 3 }),
      settings: { showTitle: false, primary: 'strain', days: '7' },
    };
    layout.pages[0]!.cards = [resizable];
    layout.pages.push({
      id: 'second',
      name: 'Training',
      icon: HOME_ICON,
      cards: [second],
    });

    const { json } = await serializeDashboardBackup(
      layout,
      'Home',
      async () => ''
    );
    const raw = JSON.parse(json);
    expect(raw.version).toBe(3);
    expect(parseDashboardBackup(json).pages[0]?.cards).toEqual([
      { ...resizable, id: 'home-0' },
    ]);

    raw.version = 2;
    raw.pages[0].cards[0].cardKey = 'dailyScoresV2';
    raw.pages[0].cards.unshift(legacy);
    raw.pages[1].cards[0].cardKey = 'dailyScoresV2';
    const parsed = parseDashboardBackup(JSON.stringify(raw));
    expect(parsed.pages[0]?.cards).toEqual([{ ...resizable, id: 'home-1' }]);
    expect(parsed.pages[1]?.cards[0]).toEqual({ ...second, id: 'second-0' });
    expect(
      applyDashboardImport(layout, parsed, 'replace', new Map()).version
    ).toBe(1);
  });
});
