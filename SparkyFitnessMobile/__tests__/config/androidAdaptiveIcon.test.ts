import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import type { ExpoConfig } from 'expo/config';

jest.mock('tsx/cjs', () => ({}));

const MOBILE_ROOT = path.resolve(__dirname, '../..');
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

interface DecodedRgbaPng {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  data: Uint8Array;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function readPngHeader(filePath: string): {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  interlace: number;
  idat: Buffer;
} {
  const raw = fs.readFileSync(filePath);
  if (raw.length < 33 || !raw.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error(`Invalid PNG signature in ${filePath}`);
  }

  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let sawIhdr = false;
  const idatChunks: Buffer[] = [];

  let offset = 8;
  while (offset + 12 <= raw.length) {
    const length = raw.readUInt32BE(offset);
    const type = raw.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > raw.length) {
      throw new Error(`Truncated PNG chunk ${type} in ${filePath}`);
    }

    if (type === 'IHDR') {
      width = raw.readUInt32BE(dataStart);
      height = raw.readUInt32BE(dataStart + 4);
      bitDepth = raw[dataStart + 8];
      colorType = raw[dataStart + 9];
      interlace = raw[dataStart + 12];
      sawIhdr = true;
    } else if (type === 'IDAT') {
      idatChunks.push(raw.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }

    offset = dataEnd + 4;
  }

  if (!sawIhdr) {
    throw new Error(`Missing IHDR chunk in ${filePath}`);
  }

  return {
    width,
    height,
    bitDepth,
    colorType,
    interlace,
    idat: Buffer.concat(idatChunks),
  };
}

function decodeRgbaPng(filePath: string): DecodedRgbaPng {
  const header = readPngHeader(filePath);
  if (
    header.bitDepth !== 8 ||
    header.colorType !== 6 ||
    header.interlace !== 0
  ) {
    throw new Error(
      `Expected non-interlaced 8-bit RGBA PNG, got bitDepth=${header.bitDepth} colorType=${header.colorType} interlace=${header.interlace}`
    );
  }

  const inflated = zlib.inflateSync(header.idat);
  const bpp = 4;
  const stride = header.width * bpp;
  const expectedLength = header.height * (stride + 1);
  if (inflated.length !== expectedLength) {
    throw new Error(
      `Unexpected inflated length ${inflated.length}, expected ${expectedLength}`
    );
  }

  const data = new Uint8Array(header.height * stride);
  for (let y = 0; y < header.height; y += 1) {
    const rowStart = y * (stride + 1);
    const filter = inflated[rowStart];
    const outStart = y * stride;
    const prevStart = (y - 1) * stride;

    for (let i = 0; i < stride; i += 1) {
      const rawByte = inflated[rowStart + 1 + i];
      const left = i >= bpp ? data[outStart + i - bpp] : 0;
      const up = y > 0 ? data[prevStart + i] : 0;
      const upLeft = y > 0 && i >= bpp ? data[prevStart + i - bpp] : 0;

      let recon: number;
      switch (filter) {
        case 0:
          recon = rawByte;
          break;
        case 1:
          recon = (rawByte + left) & 0xff;
          break;
        case 2:
          recon = (rawByte + up) & 0xff;
          break;
        case 3:
          recon = (rawByte + ((left + up) >> 1)) & 0xff;
          break;
        case 4:
          recon = (rawByte + paethPredictor(left, up, upLeft)) & 0xff;
          break;
        default:
          throw new Error(`Unsupported PNG scanline filter ${filter}`);
      }
      data[outStart + i] = recon;
    }
  }

  return {
    width: header.width,
    height: header.height,
    bitDepth: header.bitDepth,
    colorType: header.colorType,
    data,
  };
}

function loadAppConfig(variant: 'dev' | 'production'): Partial<ExpoConfig> {
  const prevVariant = process.env.APP_VARIANT;
  process.env.APP_VARIANT = variant;
  try {
    let resolved: Partial<ExpoConfig> = {};
    jest.isolateModules(() => {
      const factory = require('../../app.config.ts').default as (ctx: {
        config: Record<string, unknown>;
      }) => Partial<ExpoConfig>;
      resolved = factory({ config: {} });
    });
    return resolved;
  } finally {
    if (prevVariant === undefined) {
      delete process.env.APP_VARIANT;
    } else {
      process.env.APP_VARIANT = prevVariant;
    }
  }
}

describe('Android monochrome adaptive icon configuration', () => {
  it.each(['dev', 'production'] as const)(
    'exposes monochromeImage and foregroundImage for %s builds',
    (variant) => {
      const config = loadAppConfig(variant);
      const adaptiveIcon = config.android?.adaptiveIcon;

      expect(adaptiveIcon?.foregroundImage).toBe(
        './assets/icons/adaptiveicon.png'
      );
      expect(adaptiveIcon?.monochromeImage).toBe(
        './assets/icons/monochromeicon.png'
      );
      expect(adaptiveIcon?.backgroundColor).toBe('#FFFFFF');

      const foregroundPath = path.resolve(
        MOBILE_ROOT,
        adaptiveIcon!.foregroundImage!
      );
      const monochromePath = path.resolve(
        MOBILE_ROOT,
        adaptiveIcon!.monochromeImage!
      );
      expect(fs.existsSync(foregroundPath)).toBe(true);
      expect(fs.existsSync(monochromePath)).toBe(true);
    }
  );

  it('uses a pure white anti-aliased RGBA monochrome asset within the 66dp safe zone', () => {
    const foregroundHeader = readPngHeader(
      path.resolve(MOBILE_ROOT, 'assets/icons/adaptiveicon.png')
    );
    const mono = decodeRgbaPng(
      path.resolve(MOBILE_ROOT, 'assets/icons/monochromeicon.png')
    );

    expect(mono.width).toBe(foregroundHeader.width);
    expect(mono.height).toBe(foregroundHeader.height);
    expect(mono.width).toBe(mono.height);
    expect(mono.bitDepth).toBe(8);
    expect(mono.colorType).toBe(6);

    const center = mono.width / 2;
    // Android adaptive icon safe zone: 66dp diameter inside a 108dp canvas.
    const safeRadius = mono.width * (66 / 108) * 0.5;

    let opaquePixels = 0;
    let semiTransparentPixels = 0;
    let nonWhiteVisiblePixels = 0;
    let nonZeroTransparentRgbPixels = 0;
    let outsideSafeZonePixels = 0;
    let minX = mono.width;
    let maxX = -1;
    let minY = mono.height;
    let maxY = -1;

    for (let y = 0; y < mono.height; y += 1) {
      for (let x = 0; x < mono.width; x += 1) {
        const idx = (y * mono.width + x) * 4;
        const r = mono.data[idx];
        const g = mono.data[idx + 1];
        const b = mono.data[idx + 2];
        const a = mono.data[idx + 3];

        if (a === 0) {
          if (r !== 0 || g !== 0 || b !== 0) {
            nonZeroTransparentRgbPixels += 1;
          }
          continue;
        }

        if (r !== 255 || g !== 255 || b !== 255) {
          nonWhiteVisiblePixels += 1;
        }
        if (a === 255) {
          opaquePixels += 1;
        } else {
          semiTransparentPixels += 1;
        }

        const radius = Math.hypot(x + 0.5 - center, y + 0.5 - center);
        if (radius > safeRadius) {
          outsideSafeZonePixels += 1;
        }

        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }

    expect(nonWhiteVisiblePixels).toBe(0);
    expect(nonZeroTransparentRgbPixels).toBe(0);
    expect(outsideSafeZonePixels).toBe(0);
    expect(opaquePixels).toBeGreaterThan(0);
    expect(semiTransparentPixels).toBeGreaterThan(0);

    // Outer 18dp viewport inset margin is completely transparent.
    const viewportInset = Math.floor(mono.width * (18 / 108));
    expect(minX).toBeGreaterThan(viewportInset);
    expect(minY).toBeGreaterThan(viewportInset);
    expect(maxX).toBeLessThan(mono.width - viewportInset);
    expect(maxY).toBeLessThan(mono.height - viewportInset);

    // Preserve internal transparent cutouts (runner + dumbbell silhouette).
    const centerAlpha =
      mono.data[(Math.floor(center) * mono.width + Math.floor(center)) * 4 + 3];
    expect(centerAlpha).toBe(0);
  });
});
