import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inspect } from 'node:util';

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock('../utils/outboundUrlPolicy.js', () => ({
  createGuardedFetch: () => fetchMock,
  PUBLIC_ONLY_AI_NETWORK_POLICY: {},
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

import { log } from '../config/logging.js';
import {
  downloadBlsArchiveToFile,
  redactUrlForDisplay,
} from '../integrations/bls/blsService.js';

let tempDir: string;
let destination: string;

beforeEach(async () => {
  vi.clearAllMocks();
  tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'bls-service-'));
  destination = path.join(tempDir, 'archive.zip');
});

afterEach(async () => {
  await fs.promises.rm(tempDir, { recursive: true, force: true });
});

/** A Response whose body is observable: `cancelled` flips on cancel(). */
function trackedResponse(
  init: ResponseInit,
  chunks: Uint8Array[] = [new Uint8Array([1, 2, 3])]
) {
  const state = { cancelled: false };
  let index = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index < chunks.length) controller.enqueue(chunks[index++]);
      else controller.close();
    },
    cancel() {
      state.cancelled = true;
    },
  });
  return { response: new Response(body, init), state };
}

describe('downloadBlsArchiveToFile', () => {
  it('writes the response body to the destination file', async () => {
    const { response } = trackedResponse({ status: 200 }, [
      new Uint8Array([1, 2]),
      new Uint8Array([3, 4, 5]),
    ]);
    fetchMock.mockResolvedValueOnce(response);

    await downloadBlsArchiveToFile('https://example.com/a.zip', destination);

    expect([...(await fs.promises.readFile(destination))]).toEqual([
      1, 2, 3, 4, 5,
    ]);
  });

  it('cancels the response body before throwing on an HTTP error', async () => {
    const { response, state } = trackedResponse({ status: 503 });
    fetchMock.mockResolvedValueOnce(response);

    await expect(
      downloadBlsArchiveToFile('https://example.com/a.zip', destination)
    ).rejects.toThrow('HTTP 503');
    expect(state.cancelled).toBe(true);
  });

  it('cancels the response body before throwing on an oversized Content-Length', async () => {
    const { response, state } = trackedResponse({
      status: 200,
      headers: { 'content-length': String(1024 * 1024 * 1024) },
    });
    fetchMock.mockResolvedValueOnce(response);

    await expect(
      downloadBlsArchiveToFile('https://example.com/a.zip', destination)
    ).rejects.toThrow(/over the \d+ byte limit/);
    expect(state.cancelled).toBe(true);
  });

  it('rejects, instead of crashing the process, when the file cannot be written', async () => {
    // The destination's directory does not exist: the write stream emits an
    // error event, which must become a rejection of the download.
    const { response } = trackedResponse({ status: 200 });
    fetchMock.mockResolvedValueOnce(response);

    await expect(
      downloadBlsArchiveToFile(
        'https://example.com/a.zip',
        path.join(tempDir, 'missing-dir', 'archive.zip')
      )
    ).rejects.toThrow(/ENOENT/);
  });

  it('refuses to download over plain http, before any request is made', async () => {
    await expect(
      downloadBlsArchiveToFile(
        'http://example.com/a.zip?token=SECRET',
        destination
      )
    ).rejects.toThrow('only be downloaded over https');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a redirect from https to http and releases the redirect response', async () => {
    const { response, state } = trackedResponse({
      status: 302,
      headers: { location: 'http://example.com/elsewhere.zip' },
    });
    fetchMock.mockResolvedValueOnce(response);

    await expect(
      downloadBlsArchiveToFile('https://example.com/a.zip', destination)
    ).rejects.toThrow('only be downloaded over https');
    // Only the first hop was requested, and its body was released.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(state.cancelled).toBe(true);
  });

  it('does not leak the signed download URL when a redirect is malformed', async () => {
    const signed = 'https://example.com/dl/PATHSECRET/a.zip?token=SECRET';
    const { response, state } = trackedResponse({
      status: 302,
      headers: { location: 'http://[bad' },
    });
    fetchMock.mockResolvedValueOnce(response);

    const failure = await downloadBlsArchiveToFile(signed, destination).then(
      () => null,
      (error: unknown) => error
    );

    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toBe(
      'The BLS download redirected to an invalid URL.'
    );
    // The original URL error carries `input` and `base` (the signed URL) and
    // would be printed with the rest of it by the error logger.
    expect((failure as Error).cause).toBeUndefined();
    expect(Object.keys(failure as object)).not.toContain('base');
    expect(Object.keys(failure as object)).not.toContain('input');
    const printed = inspect(failure);
    for (const secret of ['SECRET', 'PATHSECRET', 'a.zip', 'bad']) {
      expect(printed).not.toContain(secret);
    }
    expect(state.cancelled).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('follows a redirect to another https URL', async () => {
    const redirect = trackedResponse({
      status: 301,
      headers: { location: '/moved/a.zip' },
    });
    const final = trackedResponse({ status: 200 });
    fetchMock
      .mockResolvedValueOnce(redirect.response)
      .mockResolvedValueOnce(final.response);

    await downloadBlsArchiveToFile('https://example.com/a.zip', destination);

    expect(fetchMock.mock.calls[1][0]).toBe('https://example.com/moved/a.zip');
  });

  it('rejects an empty download', async () => {
    const { response } = trackedResponse({ status: 200 }, []);
    fetchMock.mockResolvedValueOnce(response);

    await expect(
      downloadBlsArchiveToFile('https://example.com/a.zip', destination)
    ).rejects.toThrow('empty');
  });

  it('stops a download that is still running when the signal aborts (server shutdown)', async () => {
    // A body that sends one chunk and then never ends.
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1]));
      },
    });
    fetchMock.mockResolvedValueOnce(new Response(body, { status: 200 }));
    const controller = new AbortController();

    const download = downloadBlsArchiveToFile(
      'https://example.com/a.zip',
      destination,
      controller.signal
    );
    // Let the first chunk through, then shut down.
    await new Promise((resolve) => setTimeout(resolve, 20));
    controller.abort();

    await expect(download).rejects.toThrow(/abort/i);
  });

  it('logs a custom download URL by host only, so no query or path token reaches the log', async () => {
    const { response } = trackedResponse({ status: 200 });
    fetchMock.mockResolvedValueOnce(response);

    await downloadBlsArchiveToFile(
      'https://user:pw@example.com/dl/PATHSECRET/a.zip?token=SECRET',
      destination
    );

    const logged = vi
      .mocked(log)
      .mock.calls.map((call) => call.map(String).join(' '))
      .join('\n');
    expect(logged).toContain('https://example.com/…');
    for (const secret of ['SECRET', 'PATHSECRET', 'pw@', 'a.zip']) {
      expect(logged).not.toContain(secret);
    }
  });
});

describe('redactUrlForDisplay', () => {
  it('reduces a custom URL to its host: credentials, path and query can all carry a secret', () => {
    expect(
      redactUrlForDisplay('https://u:p@example.com:8443/a/TOKEN/b.zip?t=1#x')
    ).toBe('https://example.com:8443/…');
  });

  it('shows the official download URL whole, it is public', () => {
    expect(
      redactUrlForDisplay('https://blsdb.de/assets/uploads/BLS_4_0_2025_DE.zip')
    ).toBe('https://blsdb.de/assets/uploads/BLS_4_0_2025_DE.zip');
    // The same file with a query is still the official one.
    expect(
      redactUrlForDisplay(
        'https://blsdb.de/assets/uploads/BLS_4_0_2025_DE.zip?x=1'
      )
    ).toBe('https://blsdb.de/assets/uploads/BLS_4_0_2025_DE.zip');
  });

  it('does not echo a value that is not a URL', () => {
    expect(redactUrlForDisplay('not a url?token=SECRET')).toBe('[invalid URL]');
  });
});
