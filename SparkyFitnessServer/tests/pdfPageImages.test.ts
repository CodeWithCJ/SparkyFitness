import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';

// The real unpdf and canvas are used on purpose: what counts as a scan, and
// whether a page really renders, has to hold against the libraries.
import {
  MAX_SCANNED_PAGES,
  renderScannedPages,
} from '../services/pdfPageImages.js';
import { buildPdf, type PdfPageSpec } from './helpers/buildPdf.js';

let scan: NonNullable<PdfPageSpec['jpeg']>;

beforeAll(async () => {
  const data = await sharp({
    create: { width: 306, height: 396, channels: 3, background: '#c00000' },
  })
    .jpeg()
    .toBuffer();
  scan = { data, width: 306, height: 396 };
});

const pageNumbers = async (pages: PdfPageSpec[]) => {
  const result = await renderScannedPages(buildPdf(pages));
  if (result.kind !== 'images') throw new Error(result.kind);
  return result.images.map((image) => image.pageNumber);
};

describe('renderScannedPages', () => {
  it('renders a scanned page as a JPEG that shows the scan', async () => {
    const result = await renderScannedPages(buildPdf([{ jpeg: scan }]));

    if (result.kind !== 'images') throw new Error(result.kind);
    expect(result.totalPages).toBe(1);
    const buffer = Buffer.from(result.images[0]!.base64, 'base64');
    const { format, width, height } = await sharp(buffer).metadata();
    expect(format).toBe('jpeg');
    expect(Math.max(width, height)).toBe(2048);
    const { channels } = await sharp(buffer).stats();
    expect(channels[0]!.mean).toBeGreaterThan(180);
    expect(channels[1]!.mean).toBeLessThan(20);
  });

  it('picks scans, with or without an OCR layer, and leaves digital pages out', async () => {
    expect(
      await pageNumbers([
        { text: 'Tdap 2026-05-04' },
        { jpeg: scan },
        { jpeg: scan, ocrText: 'Tclap 2O26' },
        { text: 'Clinic letter', jpeg: scan, imageShare: 0.1 },
        { text: 'See the card below', jpeg: scan, imageShare: 0.5 },
      ])
    ).toEqual([2, 3, 5]);
  });

  it('leaves out the empty back page of a digital document', async () => {
    expect(await pageNumbers([{ text: 'Tdap 2026-05-04' }, {}])).toEqual([]);
  });

  it('refuses more scanned pages than one request takes', async () => {
    const pages = (page: PdfPageSpec) =>
      Array.from({ length: MAX_SCANNED_PAGES + 1 }, () => page);
    // One digital page does not make up for the scans without text.
    expect(
      await renderScannedPages(
        buildPdf([{ text: 'Tdap 2026-05-04' }, ...pages({ jpeg: scan })])
      )
    ).toEqual({ kind: 'too_many', isTextComplete: false });
    expect(
      await renderScannedPages(
        buildPdf(pages({ jpeg: scan, text: 'Tdap 2026-05-04' }))
      )
    ).toEqual({ kind: 'too_many', isTextComplete: true });
  });

  it('fails on an image over the size limit instead of sending a blank page', async () => {
    const huge = { ...scan, width: 8000, height: 8000 };
    expect(await renderScannedPages(buildPdf([{ jpeg: huge }]))).toEqual({
      kind: 'failed',
    });
  });

  it('reports a file that is not a PDF as failed', async () => {
    expect(
      await renderScannedPages(Buffer.from('nope').toString('base64'))
    ).toEqual({ kind: 'failed' });
  });

  it('ends a render that takes too long or too much memory', async () => {
    const pdf = buildPdf([{ jpeg: scan }]);
    const limits = { timeoutMs: 30_000, maxMemoryBytes: 2 ** 30 };

    expect(await renderScannedPages(pdf, { ...limits, timeoutMs: 1 })).toEqual({
      kind: 'failed',
    });
    if (process.platform === 'linux') {
      expect(
        await renderScannedPages(pdf, { ...limits, maxMemoryBytes: 1 })
      ).toEqual({ kind: 'failed' });
    }
  });

  it('serves every PDF when more arrive than run at once', async () => {
    const pdf = buildPdf([{ jpeg: scan }, { jpeg: scan }]);
    const results = await Promise.all(
      Array.from({ length: 4 }, () => renderScannedPages(pdf))
    );

    expect(results.map((result) => result.kind)).toEqual(
      Array(4).fill('images')
    );
  });
});
