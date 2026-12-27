import fs from 'fs';
import path from 'path';

const css = fs.readFileSync(
  path.resolve(__dirname, '../../global.css'),
  'utf8'
);

/** The declarations of one `@variant` block. */
function themeBlock(theme: string): string {
  const start = css.indexOf(`@variant ${theme} {`);
  if (start === -1) throw new Error(`No @variant ${theme} in global.css`);
  return css.slice(start, css.indexOf('}', start));
}

function readHsl(block: string, token: string): [number, number, number] {
  const match = block.match(
    new RegExp(`^\\s*${token}:\\s*hsl\\((\\d+), (\\d+)%, (\\d+)%\\);`, 'm')
  );
  if (!match) throw new Error(`${token} is missing or not a plain hsl()`);
  return [Number(match[1]), Number(match[2]) / 100, Number(match[3]) / 100];
}

/** WCAG 2.1 relative luminance of the 8-bit colour the screen shows. */
function luminance([h, s, l]: [number, number, number]): number {
  const a = s * Math.min(l, 1 - l);
  const channel = (n: number) => {
    const k = (n + h / 30) % 12;
    const value = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    const srgb = Math.round(value * 255) / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(8) + 0.0722 * channel(4);
}

describe('accent-fill contrast', () => {
  it.each(['light', 'dark', 'amoled'])(
    'keeps a white button label at 4.5:1 or more in %s',
    (theme) => {
      const fill = readHsl(themeBlock(theme), '--color-accent-fill');
      expect(1.05 / (luminance(fill) + 0.05)).toBeGreaterThanOrEqual(4.5);
    }
  );
});
