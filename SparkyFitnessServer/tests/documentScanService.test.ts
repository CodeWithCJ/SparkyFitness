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

import { extractDocumentJson } from '../services/documentScanService.js';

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
