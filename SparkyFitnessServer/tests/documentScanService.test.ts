import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';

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
  MAX_IMAGE_DATA_MB: 10,
  MAX_SCANNED_PAGES: 8,
  renderScannedPages: vi.fn(),
}));

import { extractDocumentJson } from '../services/documentScanService.js';
import chatRepository from '../models/chatRepository.js';
import { dispatchAiRequest } from '../ai/providerDispatch.js';
import { renderScannedPages } from '../services/pdfPageImages.js';

const options = (base64Document: string, mimeType: string) => ({
  base64Document,
  mimeType,
  userId: 'u1',
  actorIsAdmin: false,
  prompt: 'p',
  textHeading: 'h',
  noun: 'record',
  items: 'vaccines',
  logLabel: 'test',
});

describe('extractDocumentJson image format', () => {
  it('refuses a decodable image that is not JPEG, PNG or WebP', async () => {
    const tiff = await sharp({
      create: { width: 8, height: 8, channels: 3, background: '#fff' },
    })
      .tiff()
      .toBuffer();
    const result = await extractDocumentJson(
      options(tiff.toString('base64'), 'image/png')
    );
    expect(result).toMatchObject({
      success: false,
      category: 'unsupported_media',
    });
  });
});

/** A minimal one-page PDF whose only text is `line`. */
function buildPdf(line: string): string {
  const content = `BT /F1 12 Tf 1 0 0 1 72 100 Tm (${line}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [5 0 R] >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 3 0 R >> >> >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    out += `${String(offset).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1').toString('base64');
}

describe('extractDocumentJson minimum PDF text', () => {
  const shortLine = 'Tdap 2026-05-04 Lot AB1'; // 23 characters
  const pdf = buildPdf(shortLine);

  it('refuses a short PDF as unreadable by default (80 characters)', async () => {
    const result = await extractDocumentJson(options(pdf, 'application/pdf'));
    expect(result).toMatchObject({
      success: false,
      category: 'unreadable_pdf',
    });
  });

  it('accepts the same PDF when the scan asks for a lower minimum', async () => {
    const result = await extractDocumentJson({
      ...options(pdf, 'application/pdf'),
      minPdfTextChars: 20,
    });
    // Past the text check; no AI provider is set up in this test.
    expect(result).toMatchObject({
      success: false,
      category: 'no_ai_configured',
    });
  });
});

describe('extractDocumentJson scannedPagesNeedImages', () => {
  const pdf = buildPdf('garbled recognised text of a scanned sheet');
  const scan = () =>
    extractDocumentJson({
      ...options(pdf, 'application/pdf'),
      minPdfTextChars: 10,
      sendScannedPages: true,
      scannedPagesNeedImages: true,
    });

  it('sends the page without its text, with no text-only retry', async () => {
    vi.mocked(renderScannedPages).mockResolvedValue({
      kind: 'images',
      images: [{ pageNumber: 1, base64: 'img', mimeType: 'image/jpeg' }],
      totalPages: 1,
    });
    vi.mocked(chatRepository.getActiveVisionAiServiceSetting).mockResolvedValue(
      { id: 's' } as never
    );
    vi.mocked(chatRepository.getAiServiceSettingForBackend).mockResolvedValue({
      service_type: 'openai',
    } as never);
    vi.mocked(dispatchAiRequest).mockResolvedValue({
      ok: false,
      category: 'unsupported_media',
      detail: 'no images',
    } as never);

    expect(await scan()).toMatchObject({
      success: false,
      category: 'unsupported_media',
    });
    expect(dispatchAiRequest).toHaveBeenCalledOnce();
    expect(
      vi.mocked(dispatchAiRequest).mock.calls[0]?.[0].prompt
    ).not.toContain('garbled');
  });

  it('still sends the text when only some pages are scanned', async () => {
    vi.mocked(renderScannedPages).mockResolvedValue({
      kind: 'images',
      images: [{ pageNumber: 2, base64: 'img', mimeType: 'image/jpeg' }],
      totalPages: 2,
    });
    vi.mocked(chatRepository.getActiveVisionAiServiceSetting).mockResolvedValue(
      { id: 's' } as never
    );
    vi.mocked(chatRepository.getAiServiceSettingForBackend).mockResolvedValue({
      service_type: 'openai',
    } as never);
    vi.mocked(dispatchAiRequest).mockClear();
    vi.mocked(dispatchAiRequest).mockResolvedValue({
      ok: false,
      category: 'unsupported_media',
      detail: 'no images',
    } as never);

    await scan();
    expect(vi.mocked(dispatchAiRequest).mock.calls[0]?.[0].prompt).toContain(
      'garbled'
    );
  });
});
