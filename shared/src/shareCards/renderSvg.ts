import {
  SHARE_CARD_SIZES,
  type ShareCardBackground,
  type ShareCardModel,
  type ShareCardSize,
} from './types.ts';
import {
  isLightColor,
  midColor,
  normalizeHexColor,
  SHARE_GRADIENT_PRESETS,
} from './color.ts';
import { SHARE_BRAND_NAME, SHARE_LOGO_HREF } from './brand.ts';

export interface RenderShareCardOptions {
  size: ShareCardSize;
  background: ShareCardBackground;
  /** The card's color when the background is `color`. */
  color?: string;
  /** The two colors when the background is `gradient`. */
  gradient?: readonly [string, string];
  /** The logo and name at the foot; false only for a post inside the app. */
  branded?: boolean;
  fontFamily?: string;
}

const ACCENT = '#4f86f7';
const ON_DARK = { ink: '#ffffff', soft: '#eef1f7', accent: ACCENT };
const PALETTE = {
  dark: { ...ON_DARK, fill: '#111a2e', soft: '#c3cbdc' },
  light: { fill: '#ffffff', ink: '#111a2e', soft: '#58627a', accent: ACCENT },
  photo: { ...ON_DARK, fill: null },
  transparent: { ...ON_DARK, fill: null },
} as const;
const PAD = 26;

const escapeXml = (text: string) =>
  text
    // Control characters are not allowed in XML.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const isWide = (char: string) =>
  /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uff60]/.test(
    char
  );

/**
 * Turns the card's escaped text back, for a reader that draws it as written
 * (the app's SVG parser does not decode entities).
 */
export const unescapeXml = (text: string): string =>
  text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    // Last, so a typed "&lt;" stays as typed.
    .replace(/&amp;/g, '&');

/** A rough text width: SVG cannot measure, and both apps must lay out alike. */
export function estimateTextWidth(text: string, fontSize: number): number {
  let units = 0;
  for (const char of text) {
    if (isWide(char)) units += 1;
    else if (/[il.,:;'|! ]/.test(char)) units += 0.3;
    else if (/[mwMW@]/.test(char)) units += 0.88;
    else if (/[A-Z0-9]/.test(char)) units += 0.63;
    else units += 0.54;
  }
  return units * fontSize;
}

export function fitText(text: string, fontSize: number, width: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (estimateTextWidth(flat, fontSize) <= width) return flat;
  const chars = Array.from(flat);
  // Binary search: notes have no length limit, so never trim one at a time.
  let low = 1;
  let high = chars.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    const candidate = `${chars.slice(0, middle).join('')}…`;
    if (estimateTextWidth(candidate, fontSize) > width) high = middle - 1;
    else low = middle;
  }
  return `${chars.slice(0, low).join('').trimEnd()}…`;
}

interface Block {
  height: number;
  draw: (x: number, y: number) => string;
}

interface Ink {
  fill: string | null;
  ink: string;
  soft: string;
  accent: string;
}

const gradientColors = (
  gradient?: readonly [string, string]
): [string, string] => [
  normalizeHexColor(gradient?.[0] ?? '') ?? SHARE_GRADIENT_PRESETS[0][0],
  normalizeHexColor(gradient?.[1] ?? '') ?? SHARE_GRADIENT_PRESETS[0][1],
];

/** On a chosen color, text and charts take whichever of dark or light reads. */
function inkFor(
  background: ShareCardBackground,
  color?: string,
  gradient?: readonly [string, string]
): Ink {
  if (background !== 'color' && background !== 'gradient') {
    return PALETTE[background];
  }
  const [from, to] = gradientColors(gradient);
  const fill =
    background === 'gradient'
      ? midColor(from, to)
      : (normalizeHexColor(color ?? '') ?? PALETTE.dark.fill);
  const [ink, soft] = isLightColor(fill)
    ? ['#111a2e', '#26314a']
    : ['#ffffff', '#f2f4f9'];
  return { fill, ink, soft, accent: ink };
}

function textNode(
  x: number,
  y: number,
  size: number,
  color: string,
  value: string,
  extra = ''
): string {
  return `<text x="${x}" y="${y}" font-size="${size}" fill="${color}"${extra}>${escapeXml(value)}</text>`;
}

function heroBlock(model: ShareCardModel, width: number, ink: Ink): Block[] {
  if (!model.hero) return [];
  const { value, label } = model.hero;
  let size = 56;
  while (size > 28 && estimateTextWidth(value, size) > width) size -= 2;
  return [
    {
      height: size + (label ? 22 : 6),
      draw: (x, y) =>
        textNode(
          x,
          y + size * 0.85,
          size,
          ink.ink,
          fitText(value, size, width),
          ' font-weight="700"'
        ) +
        (label
          ? textNode(x, y + size + 14, 14, ink.soft, fitText(label, 14, width))
          : ''),
    },
  ];
}

function statsBlock(model: ShareCardModel, width: number, ink: Ink): Block[] {
  const stats = model.stats ?? [];
  if (!stats.length) return [];
  const lines: { stat: (typeof stats)[number]; w: number }[][] = [[]];
  let used = 0;
  for (const stat of stats) {
    const w = Math.min(
      width,
      Math.max(
        estimateTextWidth(stat.value, 22),
        estimateTextWidth(stat.label, 12)
      )
    );
    if (used + w > width && lines[lines.length - 1]!.length) {
      lines.push([]);
      used = 0;
    }
    lines[lines.length - 1]!.push({ stat, w });
    used += w + 22;
  }
  return [
    {
      height: lines.length * 46,
      draw: (x, y) =>
        lines
          .map((line, i) => {
            let left = x;
            return line
              .map(({ stat, w }) => {
                const out =
                  textNode(
                    left,
                    y + i * 46 + 22,
                    22,
                    ink.ink,
                    fitText(stat.value, 22, w),
                    ' font-weight="600"'
                  ) +
                  textNode(
                    left,
                    y + i * 46 + 39,
                    12,
                    ink.soft,
                    fitText(stat.label, 12, w)
                  );
                left += w + 22;
                return out;
              })
              .join('');
          })
          .join(''),
    },
  ];
}

function rowBlocks(model: ShareCardModel, width: number, ink: Ink): Block[] {
  return (model.rows ?? []).map((row) => {
    const value = fitText(row.value, 13, width * 0.6);
    const room = width - estimateTextWidth(value, 13) - 14;
    return {
      height: 23,
      draw: (x, y) =>
        textNode(x, y + 16, 13, ink.ink, fitText(row.label, 13, room)) +
        textNode(x + width, y + 16, 13, ink.ink, value, ' text-anchor="end"'),
    };
  });
}

function lineBlock(model: ShareCardModel, width: number, ink: Ink): Block[] {
  const values = model.line ?? [];
  if (values.length < 2) return [];
  const height = 70;
  const min = Math.min(...values);
  const span = Math.max(...values) - min || 1;
  return [
    {
      height,
      draw: (x, y) => {
        const points = values
          .map((v, i) => {
            const px = x + 3 + (i / (values.length - 1)) * (width - 6);
            const py = y + 6 + (1 - (v - min) / span) * (height - 12);
            return `${px.toFixed(1)},${py.toFixed(1)}`;
          })
          .join(' ');
        return `<polyline points="${points}" fill="none" stroke="${ink.accent}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`;
      },
    },
  ];
}

function barsBlock(model: ShareCardModel, width: number, ink: Ink): Block[] {
  const values = model.bars ?? [];
  if (!values.length) return [];
  const height = 80;
  const max = Math.max(...values) || 1;
  const gap = 6;
  const bar = (width - gap * (values.length - 1)) / values.length;
  return [
    {
      height,
      draw: (x, y) =>
        values
          .map((v, i) => {
            const h = Math.max(3, (v / max) * height);
            return `<rect x="${(x + i * (bar + gap)).toFixed(1)}" y="${(y + height - h).toFixed(1)}" width="${bar.toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="${ink.accent}"/>`;
          })
          .join(''),
    },
  ];
}

function dotsBlock(model: ShareCardModel, ink: Ink): Block[] {
  const count = Math.min(model.dots ?? 0, 35);
  if (count <= 0) return [];
  return [
    {
      height: Math.ceil(count / 7) * 22,
      draw: (x, y) =>
        Array.from(
          { length: count },
          (_, i) =>
            `<circle cx="${x + 8 + (i % 7) * 22}" cy="${y + 8 + Math.floor(i / 7) * 22}" r="8" fill="${ink.accent}"/>`
        ).join(''),
    },
  ];
}

function ringBlock(model: ShareCardModel, width: number, ink: Ink): Block[] {
  const ring = model.ring;
  if (!ring || ring.length <= 0) return [];
  const radius = 68;
  const height = radius * 2 + 16;
  const around = 2 * Math.PI * radius;
  const share = (days: number) => Math.min(1, Math.max(0, days / ring.length));
  return [
    {
      height,
      draw: (x, y) => {
        const cx = x + width / 2;
        const cy = y + height / 2;
        const circle = `<circle cx="${cx}" cy="${cy}" r="${radius}" fill="none" stroke-width="12"`;
        const track =
          `${circle} stroke="${ink.soft}" stroke-opacity="0.25"/>` +
          (ring.periodDays
            ? `${circle} stroke="#ff5a7a" stroke-dasharray="${(share(ring.periodDays) * around).toFixed(1)} ${around.toFixed(1)}" transform="rotate(-90 ${cx} ${cy})"/>`
            : '');
        const today = ring.today;
        if (!today) return track;
        // The middle of the day, clockwise from the top.
        const at = share(today.day - 0.5) * 2 * Math.PI;
        return (
          track +
          `<circle cx="${(cx + radius * Math.sin(at)).toFixed(1)}" cy="${(cy - radius * Math.cos(at)).toFixed(1)}" r="9" fill="${ink.ink}" stroke="#ff5a7a" stroke-width="3"/>` +
          textNode(
            cx,
            cy + 6,
            34,
            ink.ink,
            today.text,
            ' font-weight="700" text-anchor="middle"'
          ) +
          textNode(
            cx,
            cy + 26,
            12,
            ink.soft,
            fitText(today.label, 12, radius * 1.6),
            ' text-anchor="middle"'
          )
        );
      },
    },
  ];
}

function routeBlock(model: ShareCardModel, width: number, ink: Ink): Block[] {
  const route = model.route ?? [];
  if (route.length < 2) return [];
  const height = Math.min(150, width * 0.55);
  const lat0 = route[0]!.lat;
  const squeeze = Math.cos((lat0 * Math.PI) / 180);
  const xs = route.map((p) => p.lon * squeeze);
  const ys = route.map((p) => -p.lat);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const spanX = Math.max(...xs) - minX || 1e-9;
  const spanY = Math.max(...ys) - minY || 1e-9;
  const scale = Math.min((width - 12) / spanX, (height - 12) / spanY);
  return [
    {
      height,
      draw: (x, y) => {
        const left = x + (width - spanX * scale) / 2;
        const top = y + (height - spanY * scale) / 2;
        const points = route
          .map(
            (_, i) =>
              `${(left + (xs[i]! - minX) * scale).toFixed(1)},${(top + (ys[i]! - minY) * scale).toFixed(1)}`
          )
          .join(' ');
        return `<polyline points="${points}" fill="none" stroke="${ink.ink}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`;
      },
    },
  ];
}

function imagesBlock(
  model: ShareCardModel,
  width: number,
  height: number,
  ink: Ink
): Block[] {
  const images = model.images ?? [];
  if (!images.length) return [];
  const gap = 8;
  const each = (width - gap * (images.length - 1)) / images.length;
  const captions = images.some((image) => image.caption) ? 20 : 0;
  const tall = Math.max(120, Math.min(height - captions, each * 1.8));
  return [
    {
      height: tall + captions,
      draw: (x, y) =>
        images
          .map((image, i) => {
            const left = x + i * (each + gap);
            return (
              `<clipPath id="photo${i}"><rect x="${left}" y="${y}" width="${each}" height="${tall}" rx="8"/></clipPath>` +
              `<image x="${left}" y="${y}" width="${each}" height="${tall}" href="${escapeXml(image.href)}" preserveAspectRatio="xMidYMid slice" clip-path="url(#photo${i})"/>` +
              (image.caption
                ? textNode(
                    left + each / 2,
                    y + tall + 15,
                    12,
                    ink.soft,
                    fitText(image.caption, 12, each),
                    ' text-anchor="middle"'
                  )
                : '')
            );
          })
          .join(''),
    },
  ];
}

const sumHeight = (blocks: Block[], gap: number) =>
  blocks.reduce((total, block) => total + block.height, 0) +
  Math.max(0, blocks.length - 1) * gap;

/**
 * Draws blocks centred in the room given. Numbers the person chose to show are
 * never cut off: a column that is too tall is scaled down to fit instead.
 */
function stack(blocks: Block[], x: number, top: number, room: number): string {
  const gap = 10;
  const total = sumHeight(blocks, gap);
  let y = top + Math.max(0, (room - total) / 2);
  const drawn = blocks
    .map((block) => {
      const out = block.draw(x, y);
      y += block.height + gap;
      return out;
    })
    .join('');
  if (total <= room) return drawn;
  const scale = (room / total).toFixed(3);
  return `<g transform="translate(${x} ${top}) scale(${scale}) translate(${-x} ${-top})">${drawn}</g>`;
}

/**
 * The card as an SVG document. Laid out on a 360-wide (480 for wide) grid and
 * scaled to the export size, so every preview and export looks alike. A photo
 * background is drawn by the app behind a transparent card.
 */
export function renderShareCardSvg(
  model: ShareCardModel,
  options: RenderShareCardOptions
): string {
  const size = SHARE_CARD_SIZES[options.size];
  const wide = options.size === 'wide';
  const width = wide ? 480 : 360;
  const height = (width * size.height) / size.width;
  const ink = inkFor(options.background, options.color, options.gradient);
  const font = options.fontFamily ?? 'Helvetica, Arial, sans-serif';

  const inner = width - PAD * 2;
  const column = wide ? (inner - 24) / 2 : inner;
  const headerHeight = model.subtitle ? 44 : 26;
  const header =
    textNode(
      PAD,
      PAD + 19,
      21,
      ink.ink,
      fitText(model.title, 21, column),
      ' font-weight="600"'
    ) +
    (model.subtitle
      ? textNode(
          PAD,
          PAD + 39,
          13,
          ink.soft,
          fitText(model.subtitle, 13, column)
        )
      : '');
  const branded = options.branded !== false;
  const footerHeight = branded ? 30 : 0;
  // The logo sits on white so it stays visible on any background.
  const footer = branded
    ? `<rect x="${PAD}" y="${height - PAD - 17}" width="22" height="22" rx="6" fill="#ffffff"/>` +
      `<image x="${PAD + 1}" y="${height - PAD - 16}" width="20" height="20" href="${SHARE_LOGO_HREF}"/>` +
      textNode(
        PAD + 30,
        height - PAD - 1,
        14,
        ink.ink,
        SHARE_BRAND_NAME,
        ' font-weight="700"'
      )
    : '';

  const bodyTop = PAD + headerHeight + 12;
  const room = height - bodyTop - PAD - footerHeight;
  const note = model.note
    ? [
        {
          height: 18,
          draw: (x: number, y: number) =>
            textNode(x, y + 14, 13, ink.soft, fitText(model.note!, 13, column)),
        },
      ]
    : [];

  const lead = [
    ...heroBlock(model, column, ink),
    ...statsBlock(model, column, ink),
  ];
  const art = [
    ...lineBlock(model, column, ink),
    ...barsBlock(model, column, ink),
    ...dotsBlock(model, ink),
    ...routeBlock(model, column, ink),
    ...ringBlock(model, column, ink),
  ];
  const detail = [...rowBlocks(model, column, ink), ...note];

  let body: string;
  if (wide) {
    const right = PAD + column + 24;
    const rightTop = PAD;
    const rightRoom = height - PAD * 2 - footerHeight;
    const side = [
      ...art,
      ...imagesBlock(model, column, rightRoom, ink),
      ...detail,
    ];
    // Only the list at the end is shortened; the chart and pictures stay.
    const keep = Math.max(1, side.length - detail.length);
    while (side.length > keep && sumHeight(side, 10) > rightRoom) side.pop();
    body =
      stack(lead, PAD, bodyTop, room) + stack(side, right, rightTop, rightRoom);
  } else {
    const fixed = sumHeight([...lead, ...art], 10);
    const pictures = imagesBlock(model, column, room - fixed, ink);
    const blocks = [...art, ...lead, ...pictures, ...detail];
    // What does not fit is dropped from the end: the last rows of a long list.
    const keep = Math.max(1, blocks.length - detail.length);
    while (blocks.length > keep && sumHeight(blocks, 10) > room) blocks.pop();
    body = stack(blocks, PAD, bodyTop, room);
  }

  const [from, to] = gradientColors(options.gradient);
  const background =
    options.background === 'gradient'
      ? `<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs><rect width="${width}" height="${height}" fill="url(#bg)"/>`
      : ink.fill !== null
        ? `<rect width="${width}" height="${height}" fill="${ink.fill}"/>`
        : options.background === 'photo'
          ? `<rect width="${width}" height="${height}" fill="#000000" fill-opacity="0.38"/>`
          : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}" viewBox="0 0 ${width} ${height}" font-family="${escapeXml(font)}">${background}${header}${body}${footer}</svg>`;
}
