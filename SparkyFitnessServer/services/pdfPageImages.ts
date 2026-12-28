import { fork } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { RenderRequest } from './pdfPageImages.child.js';

/**
 * Renders the scanned pages of a PDF to JPEG, for AI providers that take
 * images but not PDFs. A page with a proper text layer is left out: its text
 * is exact and already goes along as text.
 *
 * The PDF is a stranger's file and drawing a page cannot be interrupted, so
 * the work is done in a child process with a time and a memory limit.
 */

export interface PdfPageImage {
  /** Counts from 1. */
  pageNumber: number;
  base64: string;
  mimeType: 'image/jpeg';
}

export type PdfPageImagesResult =
  | { kind: 'images'; images: PdfPageImage[]; totalPages: number }
  /** More scanned pages, or more image data, than one request takes. */
  | { kind: 'too_many_pages' | 'too_much_image_data' }
  /** Too many PDFs are waiting already, or this one waited too long. */
  | { kind: 'busy' }
  | { kind: 'failed' };

export interface RenderLimits {
  timeoutMs: number;
  maxMemoryBytes: number;
  maxWaitMs?: number;
}

// Anthropic lowers its size limit per image past 20 images in one request.
export const MAX_SCANNED_PAGES = 20;
// Gemini refuses an inline request over about 20 MB, prompt included.
export const MAX_IMAGE_DATA_MB = 15;
// A page takes about 0.3 s, so 20 of them fit with room for a slow machine.
const DEFAULT_LIMITS: RenderLimits = {
  timeoutMs: 30_000,
  maxMemoryBytes: 1024 * 1024 * 1024,
};
const MEMORY_CHECK_MS = 100;
// How many PDFs are rendered at once; the others wait for their turn. Each one
// that waits is held in memory, so both their number and their wait are limited.
const MAX_CONCURRENT = 2;
const MAX_WAITING = 6;
const DEFAULT_MAX_WAIT_MS = 30_000;

const CHILD_PATH = fileURLToPath(
  new URL('./pdfPageImages.child.ts', import.meta.url)
);

let running = 0;
const waiting: (() => void)[] = [];

/** Takes a slot, waiting for one if need be. False when there is none in time. */
async function takeSlot(maxWaitMs: number): Promise<boolean> {
  if (running < MAX_CONCURRENT) {
    running += 1;
    return true;
  }
  if (waiting.length >= MAX_WAITING) return false;
  return new Promise((resolve) => {
    const start = () => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      waiting.splice(waiting.indexOf(start), 1);
      resolve(false);
    }, maxWaitMs);
    waiting.push(start);
  });
}

async function withSlot(
  work: () => Promise<PdfPageImagesResult>,
  maxWaitMs: number
): Promise<PdfPageImagesResult> {
  if (!(await takeSlot(maxWaitMs))) return { kind: 'busy' };
  try {
    return await work();
  } finally {
    // A waiting PDF takes over the slot; otherwise it is free again.
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  }
}

/** Memory a process holds. Null off Linux, where only the time limit applies. */
async function residentBytes(pid: number): Promise<number | null> {
  try {
    const status = await readFile(`/proc/${pid}/status`, 'utf8');
    const kb = /^VmRSS:\s+(\d+) kB$/m.exec(status);
    return kb ? Number(kb[1]) * 1024 : null;
  } catch {
    return null;
  }
}

// How long a killed child may take to exit before its slot is freed anyway.
const EXIT_WAIT_MS = 5_000;

function renderInChild(
  request: RenderRequest,
  { timeoutMs, maxMemoryBytes }: RenderLimits
): Promise<PdfPageImagesResult> {
  return new Promise((resolve) => {
    const child = fork(CHILD_PATH, {
      // None of the server's environment, which holds its secrets.
      env: { NODE_ENV: 'production' },
      execArgv: ['--max-old-space-size=512'],
      serialization: 'advanced',
      stdio: 'ignore',
    });
    let settled = false;
    const finish = (result: PdfPageImagesResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(memoryCheck);
      child.kill('SIGKILL');
      // The slot frees once the child is gone, so a new render does not start
      // beside one still letting go of its memory. A child that has not exited
      // after EXIT_WAIT_MS frees it anyway: a stuck exit must not stop every
      // later scan, so for that long the two-child limit can be exceeded.
      if (child.exitCode !== null || child.signalCode !== null) {
        resolve(result);
        return;
      }
      const giveUp = setTimeout(() => resolve(result), EXIT_WAIT_MS);
      child.once('exit', () => {
        clearTimeout(giveUp);
        resolve(result);
      });
    };
    const failed = () => finish({ kind: 'failed' });
    const timer = setTimeout(failed, timeoutMs);
    const memoryCheck = setInterval(async () => {
      const bytes = child.pid ? await residentBytes(child.pid) : null;
      if (bytes !== null && bytes > maxMemoryBytes) failed();
    }, MEMORY_CHECK_MS);
    child.once('message', (result) => finish(result as PdfPageImagesResult));
    child.once('error', failed);
    // Not 'exit': the child can be reaped while a large result is still being
    // read from the pipe. The channel closes only once that has been read, so
    // a message that was sent has arrived by now.
    child.once('disconnect', failed);
    child.send(request, (error) => {
      if (error) failed();
    });
  });
}

export function renderScannedPages(
  base64: string,
  limits: RenderLimits = DEFAULT_LIMITS
): Promise<PdfPageImagesResult> {
  return withSlot(
    () =>
      renderInChild(
        {
          pdf: Buffer.from(base64, 'base64'),
          maxScannedPages: MAX_SCANNED_PAGES,
          maxTotalBase64Chars: MAX_IMAGE_DATA_MB * 1_000_000,
        },
        limits
      ),
    limits.maxWaitMs ?? DEFAULT_MAX_WAIT_MS
  );
}
