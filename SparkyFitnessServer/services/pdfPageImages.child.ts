import { writeFileSync } from 'node:fs';
import {
  getDocumentProxy,
  inspectPages,
  renderPageAsImage,
  type PageInspection,
} from 'unpdf';
import type { PdfPageImagesResult } from './pdfPageImages.js';

/**
 * Runs as its own process, started by `pdfPageImages.ts` for one PDF, so a
 * document built to be slow or huge is ended without touching the server.
 * Node runs this file by stripping its types: keep to erasable syntax and
 * import nothing of the server at run time.
 */

export interface RenderRequest {
  pdf: Uint8Array;
  maxScannedPages: number;
  maxTotalBase64Chars: number;
}

type Pdf = Awaited<ReturnType<typeof getDocumentProxy>>;

// The long edge the dispatcher caps images at, so no page is resized twice.
const PAGE_LONG_EDGE_PX = 2048;
const JPEG_QUALITY = 0.85;
// The same 50 megapixels a photo may have.
const MAX_EMBEDDED_IMAGE_PIXELS = 50_000_000;
// Above a logo or a letterhead, below a card pasted into a page.
const MIN_SCAN_COVERAGE = 0.3;

// pdf.js leaves a larger image out and only warns, also with `stopAtErrors`,
// so the page would go along blank. The warning is the one sign of it.
let hasOmittedImage = false;
console.warn = (message: unknown) => {
  if (String(message).includes('Image exceeded maximum allowed size')) {
    hasOmittedImage = true;
  }
};

const visibleTextLength = (page: PageInspection): number =>
  page.textLength - page.invisibleTextLength;

/**
 * A page is a scan when images cover much of it, or when it has no real text
 * but could still show something: any image, or anything at all in a document
 * without text (letters drawn as shapes). An empty back page of a digital
 * document is not one.
 */
const isScannedPage = (page: PageInspection, hasVisibleText: boolean) =>
  page.imageCoverage >= MIN_SCAN_COVERAGE ||
  (visibleTextLength(page) <= 0 && (page.imageCount > 0 || !hasVisibleText));

/**
 * Inspects one page and frees its decoded images. `inspectPages` walks the
 * whole document and, given an open one, keeps every page's images, so it
 * gets a view of the document that has this page only.
 */
async function inspectPage(
  pdf: Pdf,
  pageNumber: number
): Promise<PageInspection> {
  const page = await pdf.getPage(pageNumber);
  const onePage = Object.create(pdf, {
    numPages: { value: 1 },
    getPage: { value: async () => page },
  }) as Pdf;
  const { pages } = await inspectPages(onePage);
  page.cleanup();
  return pages[0]!;
}

async function render({
  pdf: data,
  maxScannedPages,
  maxTotalBase64Chars,
}: RenderRequest): Promise<PdfPageImagesResult> {
  const pdf = await getDocumentProxy(new Uint8Array(data), {
    maxImageSize: MAX_EMBEDDED_IMAGE_PIXELS,
  });
  const pages: PageInspection[] = [];
  for (let number = 1; number <= pdf.numPages; number += 1) {
    pages.push(await inspectPage(pdf, number));
    if (hasOmittedImage) return { kind: 'failed' };
  }
  const hasVisibleText = pages.some((page) => visibleTextLength(page) > 0);
  const scanned = pages.flatMap((page, index) =>
    isScannedPage(page, hasVisibleText) ? [index + 1] : []
  );
  // Whether the text alone still covers the scanned pages too.
  const isTextComplete = scanned.every(
    (pageNumber) => visibleTextLength(pages[pageNumber - 1]!) > 0
  );
  if (scanned.length > maxScannedPages) {
    return { kind: 'too_many', isTextComplete };
  }

  const images: Extract<PdfPageImagesResult, { kind: 'images' }>['images'] = [];
  let total = 0;
  for (const pageNumber of scanned) {
    const page = await pdf.getPage(pageNumber);
    const { width, height } = page.getViewport({ scale: 1 });
    const jpeg = await renderPageAsImage(pdf, pageNumber, {
      canvasImport: () => import('@napi-rs/canvas'),
      ...(width > height
        ? { width: PAGE_LONG_EDGE_PX }
        : { height: PAGE_LONG_EDGE_PX }),
      format: 'jpeg',
      quality: JPEG_QUALITY,
    });
    page.cleanup();
    const base64 = Buffer.from(jpeg).toString('base64');
    total += base64.length;
    if (total > maxTotalBase64Chars) {
      return { kind: 'too_many', isTextComplete };
    }
    images.push({ pageNumber, base64, mimeType: 'image/jpeg' });
  }
  return { kind: 'images', images, totalPages: pages.length };
}

try {
  // On Linux, if memory runs out, this process goes before the server does.
  writeFileSync('/proc/self/oom_score_adj', '1000');
} catch {
  // Not Linux, or not allowed.
}

process.once('message', (request: RenderRequest) => {
  render(request)
    // Also when the canvas binary is missing on this platform.
    .catch((): PdfPageImagesResult => ({ kind: 'failed' }))
    .then((result) => process.send?.(result, () => process.disconnect?.()));
});
