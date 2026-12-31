import { z } from 'zod';
import {
  DASHBOARD_CARD_KEYS,
  dashboardCardDefinition,
  type DashboardCardKey,
} from '../constants/dashboardCards';
import {
  DASHBOARD_COLUMNS,
  DASHBOARD_LAYOUT_VERSION,
  DASHBOARD_NAME_LIMIT,
  canPlace,
  dashboardIconSchema,
  dashboardPositionSchema,
  HOME_ICON,
  normalizeDailyScoresCard,
  type DashboardLayout,
  type DashboardPage,
} from './dashboardLayout';
import { newUuid } from './ids';

export const DASHBOARD_BACKUP_LIMIT = 4 * 1024 * 1024;
const IMAGE_LIMIT = 128 * 1024;
const format = 'sparky-dashboard';
const backupVersion = z.union([z.literal(1), z.literal(2), z.literal(3)]);
const identifier = z.string().regex(/^[a-zA-Z0-9-]{1,80}$/);
const backupCard = dashboardPositionSchema.extend({
  cardKey: z.string().min(1).max(80),
  settings: z.unknown().optional(),
});
const backupPage = z.object({
  id: identifier,
  name: z.string().trim().min(1).max(DASHBOARD_NAME_LIMIT),
  icon: dashboardIconSchema,
  cards: z.array(backupCard).min(1),
});
const backupSchema = z.object({
  format: z.literal(format),
  version: backupVersion,
  openingMode: z.enum(['first', 'lastUsed']),
  lastUsedPageId: identifier.nullable(),
  pages: z.array(backupPage).min(1),
  images: z.record(identifier, z.string().max(IMAGE_LIMIT)),
});

export class DashboardBackupError extends Error {
  constructor(
    public readonly reason: 'large' | 'version' | 'invalid' | 'empty'
  ) {
    super(reason);
  }
}

// Read JPEG frame dimensions without allocating a bitmap. Import stages a
// native decode too, since a valid frame header can precede corrupted pixels.
function isDashboardJpeg(value: string) {
  if (!/^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4 !== 0)
    return false;
  const alphabet =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const byte = (offset: number) => {
    const index = Math.floor(offset / 3) * 4 + (offset % 3);
    const shift = ((offset % 3) + 1) * 2;
    return (
      ((alphabet.indexOf(value[index]) << shift) |
        (alphabet.indexOf(value[index + 1]) >> (6 - shift))) &
      255
    );
  };
  const word = (offset: number) => byte(offset) * 256 + byte(offset + 1);
  const bytes =
    (value.length * 3) / 4 -
    (value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0);
  if (word(bytes - 2) !== 0xffd9) return false;
  for (let offset = 2; offset + 8 < bytes;) {
    if (byte(offset++) !== 255) return false;
    while (offset < bytes && byte(offset) === 255) offset++;
    const marker = byte(offset++);
    const length = word(offset);
    if (length < 2 || offset + length > bytes) return false;
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      return (
        length >= 8 && word(offset + 3) === 128 && word(offset + 5) === 128
      );
    }
    if (marker === 0xda || marker === 0xd9) return false;
    offset += length;
  }
  return false;
}

export type DashboardImport = {
  pages: DashboardPage[];
  openingMode: DashboardLayout['openingMode'];
  lastUsedPageId: string | null;
  images: Record<string, string>;
  skippedCards: number;
  skippedPages: number;
};

export function parseDashboardBackup(json: string): DashboardImport {
  if (json.length > DASHBOARD_BACKUP_LIMIT)
    throw new DashboardBackupError('large');
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new DashboardBackupError('invalid');
  }
  const header = z
    .object({ format: z.literal(format), version: z.number().int() })
    .safeParse(raw);
  if (header.success && !backupVersion.safeParse(header.data.version).success)
    throw new DashboardBackupError('version');
  const result = backupSchema.safeParse(raw);
  if (!result.success) throw new DashboardBackupError('invalid');
  const { pages, images, lastUsedPageId, openingMode } = result.data;
  if (Object.values(images).some((image) => !isDashboardJpeg(image)))
    throw new DashboardBackupError('invalid');
  const pageIds = new Set<string>();
  const referencedImages: Record<string, string> = Object.create(null);
  let skippedCards = 0;
  let skippedPages = 0;
  const accepted: DashboardPage[] = [];
  const singlePageKeys = new Set<DashboardCardKey>();
  for (const page of pages) {
    if (pageIds.has(page.id)) throw new DashboardBackupError('invalid');
    pageIds.add(page.id);
    if (page.icon.type === 'image' && !Object.hasOwn(images, page.icon.id))
      throw new DashboardBackupError('invalid');
    // Check each column in row order, including cards this app cannot render.
    const columnEnds = Array<number>(DASHBOARD_COLUMNS).fill(0);
    for (const card of [...page.cards].sort((a, b) => a.row - b.row)) {
      const right = card.column + card.columnSpan;
      const bottom = card.row + card.rowSpan;
      if (right > DASHBOARD_COLUMNS || !Number.isSafeInteger(bottom))
        throw new DashboardBackupError('invalid');
      for (let column = card.column; column < right; column++) {
        if (card.row < columnEnds[column])
          throw new DashboardBackupError('invalid');
        columnEnds[column] = bottom;
      }
    }
    const cardKeys = new Set<string>();
    const cards: DashboardPage['cards'] = [];
    const hasResizableScores = page.cards.some(
      ({ cardKey }) => cardKey === 'dailyScoresV2'
    );
    for (const [index, card] of page.cards.entries()) {
      if (cardKeys.has(card.cardKey)) throw new DashboardBackupError('invalid');
      cardKeys.add(card.cardKey);
      const { cardKey, settings, ...position } = normalizeDailyScoresCard(card);
      if (!DASHBOARD_CARD_KEYS.includes(cardKey as DashboardCardKey)) {
        skippedCards++;
        continue;
      }
      const key = cardKey as DashboardCardKey;
      const definition = dashboardCardDefinition(key);
      const validated = definition.parseSettings?.(settings);
      const instance = {
        ...position,
        id: page.id + '-' + index,
        cardKey: key,
        ...(validated !== undefined ? { settings: validated } : {}),
      };
      if (
        (settings !== undefined && validated === undefined) ||
        singlePageKeys.has(key) ||
        !canPlace(instance, cards)
      )
        throw new DashboardBackupError('invalid');
      if (hasResizableScores && card.cardKey === 'dailyScores') continue;
      if (definition.singlePage) singlePageKeys.add(key);
      cards.push(instance);
    }
    if (!cards.length) {
      skippedPages++;
      continue;
    }
    if (page.icon.type === 'image')
      referencedImages[page.icon.id] = images[page.icon.id];
    accepted.push({ ...page, cards });
  }
  if (!accepted.length) throw new DashboardBackupError('empty');
  if (lastUsedPageId !== null && !pageIds.has(lastUsedPageId))
    throw new DashboardBackupError('invalid');
  return {
    pages: accepted,
    images: referencedImages,
    lastUsedPageId,
    openingMode,
    skippedCards,
    skippedPages,
  };
}

export async function serializeDashboardBackup(
  layout: DashboardLayout,
  homeName: string,
  readImage: (id: string) => Promise<string>
) {
  const images: Record<string, string> = {};
  const imageIds = new Map<string, string>();
  let missingImages = 0;
  const pages = [];
  for (const page of layout.pages) {
    // Enumerate each field so future local state does not become portable by accident.
    const cards = page.cards
      .filter(
        ({ cardKey }) => !dashboardCardDefinition(cardKey).developmentOnly
      )
      .map(({ cardKey, column, row, columnSpan, rowSpan, settings }) => {
        const validated =
          dashboardCardDefinition(cardKey).parseSettings?.(settings);
        return {
          cardKey,
          column,
          row,
          columnSpan,
          rowSpan,
          ...(validated !== undefined ? { settings: validated } : {}),
        };
      });
    if (!cards.length) continue;
    let icon = dashboardIconSchema.parse(page.icon);
    if (icon.type === 'image') {
      try {
        let reference = imageIds.get(icon.id);
        if (!reference) {
          const image = await readImage(icon.id);
          if (image.length > IMAGE_LIMIT || !isDashboardJpeg(image))
            throw new DashboardBackupError('invalid');
          reference = 'image-' + (imageIds.size + 1);
          imageIds.set(icon.id, reference);
          images[reference] = image;
        }
        icon = { type: 'image', id: reference };
      } catch {
        missingImages++;
        icon = HOME_ICON;
      }
    }
    pages.push({
      id: page.id,
      name: page.name.trim() || homeName,
      icon,
      cards,
    });
  }
  if (!pages.length) throw new DashboardBackupError('empty');
  const json = JSON.stringify({
    format,
    version: pages.some(({ cards }) =>
      cards.some(
        ({ cardKey, columnSpan, rowSpan, settings }) =>
          cardKey === 'dailyScores' &&
          (columnSpan !== 4 || rowSpan !== 1 || settings !== undefined)
      )
    )
      ? 3
      : 1,
    pages,
    images,
    openingMode: layout.openingMode,
    lastUsedPageId: pages.some(({ id }) => id === layout.lastUsedPageId)
      ? layout.lastUsedPageId
      : null,
  });
  return { json, missingImages };
}

export function applyDashboardImport(
  layout: DashboardLayout,
  parsed: DashboardImport,
  mode: 'append' | 'replace',
  stagedImages: ReadonlyMap<string, string>
): DashboardLayout {
  const pageIds = new Map<string, string>();
  const pages = parsed.pages.map((page) => {
    const id = newUuid();
    pageIds.set(page.id, id);
    let { icon } = page;
    if (icon.type === 'image') {
      const fileId = stagedImages.get(icon.id);
      if (!fileId) throw new DashboardBackupError('invalid');
      icon = { type: 'image', id: fileId };
    }
    return {
      ...page,
      id,
      icon,
      cards: page.cards.map((card) => ({ ...card, id: newUuid() })),
    };
  });
  if (mode === 'append') {
    const existing = new Set(
      layout.pages.flatMap((page) => page.cards.map(({ cardKey }) => cardKey))
    );
    if (
      pages.some((page) =>
        page.cards.some(
          ({ cardKey }) =>
            existing.has(cardKey) && dashboardCardDefinition(cardKey).singlePage
        )
      )
    )
      throw new DashboardBackupError('invalid');
    return {
      ...layout,
      pages: [...layout.pages, ...pages],
      isCustomized: true,
    };
  }
  return {
    version: DASHBOARD_LAYOUT_VERSION,
    pages,
    isCustomized: true,
    openingMode: parsed.openingMode,
    lastUsedPageId: parsed.lastUsedPageId
      ? (pageIds.get(parsed.lastUsedPageId) ?? null)
      : null,
  };
}
