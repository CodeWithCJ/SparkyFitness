import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type FakeChild = EventEmitter & {
  pid: undefined;
  exitCode: number | null;
  signalCode: string | null;
  kill: ReturnType<typeof vi.fn>;
  send: (request: unknown, done: (error: Error | null) => void) => void;
};

const children = vi.hoisted(() => [] as FakeChild[]);
vi.mock('node:child_process', async () => {
  const { EventEmitter: Emitter } = await import('node:events');
  return {
    fork: () => {
      const child = Object.assign(new Emitter(), {
        pid: undefined,
        exitCode: null,
        signalCode: null,
        kill: vi.fn(),
        send: (_request: unknown, done: (error: Error | null) => void) =>
          done(null),
      }) as FakeChild;
      // As Node does, the exit codes are set before 'exit' is emitted.
      child.prependListener(
        'exit',
        (code: number | null, signal: string | null) => {
          child.exitCode = code;
          child.signalCode = signal;
        }
      );
      children.push(child);
      return child;
    },
  };
});

import {
  renderScannedPages,
  type PdfPageImagesResult,
} from '../services/pdfPageImages.js';

const result: PdfPageImagesResult = {
  kind: 'images',
  images: [{ base64: 'AAAA', mimeType: 'image/jpeg', pageNumber: 1 }],
  totalPages: 1,
};

describe('renderScannedPages over IPC', () => {
  beforeEach(() => {
    children.length = 0;
  });

  it('keeps a result that arrives after the child has exited', async () => {
    const rendering = renderScannedPages('JVBERi0=');
    await vi.waitFor(() => expect(children).toHaveLength(1));
    const child = children[0]!;
    // A large result is still being read from the pipe when the child is
    // reaped; the channel closes only once it has been read.
    child.emit('exit', 0, null);
    child.emit('message', result);
    child.emit('disconnect');
    expect(await rendering).toEqual(result);
  });

  it('frees the render slot only once the child has exited', async () => {
    const rendering = renderScannedPages('JVBERi0=');
    await vi.waitFor(() => expect(children).toHaveLength(1));
    const child = children[0]!;
    child.emit('message', result);
    let settled = false;
    void rendering.then(() => (settled = true));
    await new Promise((r) => setTimeout(r, 20));
    expect(child.kill).toHaveBeenCalledWith('SIGKILL');
    expect(settled).toBe(false);
    child.emit('exit', null, 'SIGKILL');
    expect(await rendering).toEqual(result);
  });

  it('fails when the channel closes without a result', async () => {
    const rendering = renderScannedPages('JVBERi0=');
    await vi.waitFor(() => expect(children).toHaveLength(1));
    const child = children[0]!;
    child.emit('exit', 1, null);
    child.emit('disconnect');
    expect(await rendering).toEqual({ kind: 'failed' });
  });
});
