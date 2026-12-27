import { setImmediate as nextTick } from 'node:timers/promises';
import {
  getDocumentProxy,
  inspectPages,
  renderPageAsImage,
  type PageInspection,
} from 'unpdf';

/**
 * Renders the scanned pages of a PDF to JPEG, for AI providers that take
 * images but not PDFs. A page with a proper text layer is left out: its text
 * is exact and already goes along as text.
 */

export interface PdfPageImage {
  /** Counts from 1. */
  pageNumber: number;
  base64: string;
  mimeType: 'image/jpeg';
}

export type PdfPageImagesResult =
  | { kind: 'images'; images: PdfPageImage[]; totalPages: number }
  /** `hasVisibleText`: the document also holds real, not just OCR, text. */
  | { kind: 'too_many'; hasVisibleText: boolean }
  | { kind: 'failed' };

// Anthropic lowers its size limit per image past 20 images in one request.
export const MAX_SCANNED_PAGES = 20;
// Gemini refuses an inline request over about 20 MB, prompt included.
const MAX_TOTAL_BASE64_CHARS = 15_000_000;
// The long edge the dispatcher caps images at, so no page is resized twice.
const PAGE_LONG_EDGE_PX = 2048;
const JPEG_QUALITY = 0.85;
// The same 50 megapixels a photo may have. pdf.js leaves a larger image out.
const MAX_EMBEDDED_IMAGE_PIXELS = 50_000_000;
// Rendering runs on the server's only thread. A page takes about 0.3 s; this
// stops a document built to be slow, between two pages.
const RENDER_BUDGET_MS = 30_000;
// Above a logo or a letterhead, below a card pasted into a page.
const MIN_SCAN_COVERAGE = 0.3;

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

export async function renderScannedPages(
  base64: string
): Promise<PdfPageImagesResult> {
  let pdf: Awaited<ReturnType<typeof getDocumentProxy>> | undefined;
  try {
    pdf = await getDocumentProxy(
      new Uint8Array(Buffer.from(base64, 'base64')),
      { maxImageSize: MAX_EMBEDDED_IMAGE_PIXELS }
    );
    const deadline = Date.now() + RENDER_BUDGET_MS;
    const { pages } = await inspectPages(pdf);
    const hasVisibleText = pages.some((page) => visibleTextLength(page) > 0);
    const scanned = pages.flatMap((page, index) =>
      isScannedPage(page, hasVisibleText) ? [index + 1] : []
    );
    if (scanned.length > MAX_SCANNED_PAGES) {
      return { kind: 'too_many', hasVisibleText };
    }

    const images: PdfPageImage[] = [];
    let total = 0;
    for (const pageNumber of scanned) {
      if (Date.now() > deadline) return { kind: 'failed' };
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
      const image = Buffer.from(jpeg).toString('base64');
      total += image.length;
      if (total > MAX_TOTAL_BASE64_CHARS) {
        return { kind: 'too_many', hasVisibleText };
      }
      images.push({ pageNumber, base64: image, mimeType: 'image/jpeg' });
      // Lets other requests in between two pages.
      await nextTick();
    }
    return { kind: 'images', images, totalPages: pages.length };
  } catch {
    // Also when the canvas binary is missing on this platform.
    return { kind: 'failed' };
  } finally {
    await pdf?.loadingTask.destroy().catch(() => undefined);
  }
}
