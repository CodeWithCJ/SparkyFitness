import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getActiveAiServiceSetting: vi.fn(),
  getAiServiceSettingForBackend: vi.fn(),
  resolveIsAdminByUserId: vi.fn(),
  resolveAiNetworkPolicy: vi.fn(),
}));

vi.mock('../models/chatRepository.js', () => ({
  default: {
    getActiveAiServiceSetting: mocks.getActiveAiServiceSetting,
    getAiServiceSettingForBackend: mocks.getAiServiceSettingForBackend,
  },
}));
vi.mock('../utils/adminCheck.js', () => ({
  resolveIsAdminByUserId: mocks.resolveIsAdminByUserId,
}));
vi.mock('../utils/outboundUrlPolicy.js', () => ({
  resolveAiNetworkPolicy: mocks.resolveAiNetworkPolicy,
}));

import { resolveTextAiProvider } from '../ai/resolveTextAiProvider.js';
import { QueryDeadlineError } from '../db/queryDeadline.js';

describe('resolveTextAiProvider', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getActiveAiServiceSetting.mockResolvedValue({ id: 'svc-1' });
    mocks.getAiServiceSettingForBackend.mockResolvedValue({
      id: 'svc-1',
      service_type: 'openai',
      api_key: 'sk-test',
      model_name: 'gpt-4o-mini',
      custom_url: null,
      request_timeout_seconds: 30,
      is_public: false,
    });
    mocks.resolveIsAdminByUserId.mockResolvedValue(false);
    mocks.resolveAiNetworkPolicy.mockResolvedValue({
      allowPrivateNetwork: false,
      reason: 'public-only',
    });
  });

  it('forwards deadline and abort signal options to every underlying DB step', async () => {
    const controller = new AbortController();
    const options = {
      deadlineMs: Date.now() + 10_000,
      signal: controller.signal,
    };

    const resolved = await resolveTextAiProvider('u1', undefined, options);

    expect(resolved?.provider).toMatchObject({
      service_type: 'openai',
      request_timeout_seconds: 30,
    });
    expect(mocks.getActiveAiServiceSetting).toHaveBeenCalledWith('u1', options);
    expect(mocks.getAiServiceSettingForBackend).toHaveBeenCalledWith(
      'svc-1',
      'u1',
      options
    );
    expect(mocks.resolveIsAdminByUserId).toHaveBeenCalledWith('u1', options);
    expect(mocks.resolveAiNetworkPolicy).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'svc-1' }),
      false,
      options
    );
  });

  it('stops before the next DB lookup when the signal aborts mid-resolution', async () => {
    const controller = new AbortController();
    mocks.getActiveAiServiceSetting.mockImplementationOnce(async () => {
      controller.abort();
      return { id: 'svc-1' };
    });

    await expect(
      resolveTextAiProvider('u1', undefined, {
        deadlineMs: Date.now() + 10_000,
        signal: controller.signal,
      })
    ).rejects.toBeInstanceOf(QueryDeadlineError);

    expect(mocks.getAiServiceSettingForBackend).not.toHaveBeenCalled();
    expect(mocks.resolveIsAdminByUserId).not.toHaveBeenCalled();
    expect(mocks.resolveAiNetworkPolicy).not.toHaveBeenCalled();
  });

  it('rejects if aborted while the final network policy lookup is in flight', async () => {
    const controller = new AbortController();
    mocks.resolveAiNetworkPolicy.mockImplementationOnce(async () => {
      controller.abort();
      return { allowPrivateNetwork: false, reason: 'public-only' };
    });

    await expect(
      resolveTextAiProvider('u1', undefined, {
        deadlineMs: Date.now() + 10_000,
        signal: controller.signal,
      })
    ).rejects.toBeInstanceOf(QueryDeadlineError);
  });
});
