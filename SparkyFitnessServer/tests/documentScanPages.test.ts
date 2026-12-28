import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../models/chatRepository.js', () => ({
  default: {
    getActiveAiServiceSetting: vi.fn(),
    getActiveVisionAiServiceSetting: vi.fn(),
    getAiServiceSettingForBackend: vi.fn(),
  },
}));
vi.mock('../ai/providerDispatch.js', () => ({ dispatchAiRequest: vi.fn() }));
vi.mock('../utils/outboundUrlPolicy.js', () => ({
  resolveAiNetworkPolicy: vi.fn(async () => ({})),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../services/pdfPageImages.js', () => ({
  MAX_IMAGE_DATA_MB: 15,
  MAX_SCANNED_PAGES: 20,
  renderScannedPages: vi.fn(),
}));

import {
  dispatchAiRequest,
  type DispatchResult,
} from '../ai/providerDispatch.js';
import chatRepository from '../models/chatRepository.js';
import { extractDocumentJson } from '../services/documentScanService.js';
import { renderScannedPages } from '../services/pdfPageImages.js';
import { buildPdf } from './helpers/buildPdf.js';

const TEXT = 'Tdap 2026-05-04 Lot AB1';
const withText = buildPdf([{ text: TEXT }]);
const withoutText = buildPdf([{}]);
const withTextAndImage = buildPdf([
  { text: TEXT, jpeg: { data: Buffer.from('jpeg'), width: 1, height: 1 } },
]);
const image = { base64: 'cGFnZQ==', mimeType: 'image/jpeg' as const };

const scan = (base64Document: string, sendScannedPages = true) =>
  extractDocumentJson({
    base64Document,
    mimeType: 'application/pdf',
    userId: 'u1',
    prompt: 'PROMPT',
    textHeading: 'Text:',
    noun: 'record',
    items: 'vaccines',
    logLabel: 'test',
    minPdfTextChars: 20,
    sendScannedPages,
  });

const requests = () =>
  vi.mocked(dispatchAiRequest).mock.calls.map(([request]) => request);

const answer = (...results: DispatchResult[]) => {
  for (const result of results) {
    vi.mocked(dispatchAiRequest).mockResolvedValueOnce(result);
  }
};
const ok: DispatchResult = { ok: true, text: '{}', json: { records: [] } };
const failure = (status: number): DispatchResult => ({
  ok: false,
  category: 'upstream_error',
  status,
  detail: `status ${status}`,
});

describe('extractDocumentJson with scanned pages', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(chatRepository.getActiveAiServiceSetting).mockResolvedValue({
      id: 'text',
    });
    vi.mocked(chatRepository.getActiveVisionAiServiceSetting).mockResolvedValue(
      { id: 'vision' }
    );
    vi.mocked(chatRepository.getAiServiceSettingForBackend).mockImplementation(
      async (id: string) => ({ service_type: 'openai', model_name: id })
    );
    vi.mocked(renderScannedPages).mockResolvedValue({
      kind: 'images',
      images: [{ pageNumber: 2, ...image }],
      totalPages: 3,
    });
  });

  it('sends the page images and the text to the vision service', async () => {
    answer(ok);

    expect(await scan(withText)).toMatchObject({ success: true });

    const [request] = requests();
    expect(request!.provider.model_name).toBe('vision');
    expect(request!.images).toEqual([image]);
    expect(request!.prompt).toContain('in order: 2 (of 3)');
    expect(request!.prompt).toContain('trust the image');
    expect(request!.prompt).toContain(`Text:\n${TEXT}`);
  });

  it('reads a scan that has no text at all', async () => {
    answer(ok);

    expect(await scan(withoutText)).toMatchObject({ success: true });

    expect(requests()[0]!.images).toEqual([image]);
    expect(requests()[0]!.prompt).not.toContain('Text:');
  });

  it('sends a digital PDF exactly as before', async () => {
    vi.mocked(renderScannedPages).mockResolvedValue({
      kind: 'images',
      images: [],
      totalPages: 1,
    });
    answer(ok);

    expect(await scan(withText)).not.toHaveProperty('textOnly');

    expect(requests()[0]!.provider.model_name).toBe('text');
    expect(requests()[0]!.images).toBeUndefined();
    expect(requests()[0]!.prompt).toBe(`PROMPT\n\nText:\n${TEXT}`);
  });

  it('does not render pages for a scan that did not ask for them', async () => {
    answer(ok);

    await scan(withText, false);

    expect(renderScannedPages).not.toHaveBeenCalled();
    expect(requests()[0]!.images).toBeUndefined();
  });

  it('falls back to the text when a page cannot be rendered', async () => {
    vi.mocked(renderScannedPages).mockResolvedValue({ kind: 'failed' });
    answer(ok);

    expect(await scan(withText)).toMatchObject({
      success: true,
      textOnly: true,
    });
    expect(requests()[0]!.images).toBeUndefined();
    expect(await scan(withoutText)).toMatchObject({
      success: false,
      category: 'unreadable_pdf',
    });
  });

  it.each([400, 404, 500])(
    'asks the text service again when the images are refused with %i',
    async (status) => {
      answer(failure(status), ok);

      expect(await scan(withText)).toMatchObject({
        success: true,
        textOnly: true,
      });

      expect(requests()).toHaveLength(2);
      expect(requests()[1]!.provider.model_name).toBe('text');
      expect(requests()[1]!.images).toBeUndefined();
      expect(requests()[1]!.prompt).toBe(`PROMPT\n\nText:\n${TEXT}`);
    }
  );

  it.each([
    'unsupported_provider',
    'api_key_missing',
    'custom_url_missing',
  ] as const)(
    'asks the text service when the image service has a %s',
    async (category) => {
      answer({ ok: false, category, detail: category }, ok);

      expect(await scan(withText)).toMatchObject({ success: true });

      expect(requests()[1]!.provider.model_name).toBe('text');
    }
  );

  it.each([401, 429, 503])(
    'reports a %i instead of quietly reading the worse text',
    async (status) => {
      answer(failure(status));

      expect(await scan(withText)).toMatchObject({
        success: false,
        category: 'upstream_error',
      });
      expect(requests()).toHaveLength(1);
    }
  );

  it('reports refused images when there is no text to use instead', async () => {
    answer(failure(400));

    expect(await scan(withoutText)).toMatchObject({ success: false });
    expect(requests()).toHaveLength(1);
  });

  it.each([
    ['too_many_pages', 'document_too_large', 'more than 20 scanned pages'],
    ['too_much_image_data', 'document_too_large', 'more than 15 MB of images'],
    ['busy', 'busy', 'Try again'],
  ] as const)(
    'reports %s instead of reading the text alone',
    async (kind, category, message) => {
      vi.mocked(renderScannedPages).mockResolvedValue({ kind });

      expect(await scan(withTextAndImage)).toEqual({
        success: false,
        category,
        error: expect.stringContaining(message),
      });
      expect(requests()).toHaveLength(0);
    }
  );

  it('reads a PDF without images while rendering is busy', async () => {
    vi.mocked(renderScannedPages).mockResolvedValue({ kind: 'busy' });
    answer(ok);

    // Said to be text only, since an image the quick check missed was not
    // looked at.
    expect(await scan(withText)).toMatchObject({
      success: true,
      textOnly: true,
    });
    expect(requests()[0]!.images).toBeUndefined();
    expect(await scan(withoutText)).toMatchObject({ category: 'busy' });
    for (const type of ['/Im#61ge', '/#49mage', ' 5 0 R']) {
      const disguised = Buffer.from(withTextAndImage, 'base64')
        .toString('latin1')
        .replace('/Subtype /Image', `/Subtype ${type}`);
      expect(
        await scan(Buffer.from(disguised, 'latin1').toString('base64'))
      ).toMatchObject({ category: 'busy' });
    }
  });
});
