import chatRepository from '../models/chatRepository.js';
import {
  QueryDeadlineError,
  type QueryDeadlineOptions,
} from '../db/queryDeadline.js';
import { resolveIsAdminByUserId } from '../utils/adminCheck.js';
import {
  resolveAiNetworkPolicy,
  type AiNetworkPolicy,
} from '../utils/outboundUrlPolicy.js';
import type { ProviderConfig } from './providerDispatch.js';

export interface ResolvedAiProvider {
  provider: ProviderConfig;
  networkPolicy: AiNetworkPolicy;
}

function assertWithinDeadline(options?: QueryDeadlineOptions): void {
  if (options?.signal?.aborted) {
    throw new QueryDeadlineError('Provider lookup aborted');
  }
  if (options?.deadlineMs !== undefined && options.deadlineMs <= Date.now()) {
    throw new QueryDeadlineError('Provider lookup deadline exceeded');
  }
}

/**
 * The person's active AI service as a dispatch config, for work that has no
 * request behind it (a scheduled job) or that wants the one-shot path instead
 * of the chat stream. Null when they have no usable service.
 *
 * `actorIsAdmin` is for callers that already know it; without it the person's
 * own admin status decides which private-network URLs their service may use.
 */
export async function resolveTextAiProvider(
  userId: string,
  actorIsAdmin?: boolean,
  options?: QueryDeadlineOptions
): Promise<ResolvedAiProvider | null> {
  assertWithinDeadline(options);
  const setting = await chatRepository.getActiveAiServiceSetting(
    userId,
    options
  );
  if (!setting) return null;
  assertWithinDeadline(options);
  const aiService = await chatRepository.getAiServiceSettingForBackend(
    setting.id,
    userId,
    options
  );
  if (!aiService) return null;
  assertWithinDeadline(options);
  const isAdmin =
    actorIsAdmin ?? (await resolveIsAdminByUserId(userId, options));
  assertWithinDeadline(options);
  const networkPolicy = await resolveAiNetworkPolicy(
    aiService,
    isAdmin,
    options
  );
  assertWithinDeadline(options);
  return {
    provider: {
      service_type: aiService.service_type,
      api_key: aiService.api_key ?? undefined,
      model_name: aiService.model_name ?? undefined,
      custom_url: aiService.custom_url ?? undefined,
      request_timeout_seconds: aiService.request_timeout_seconds ?? undefined,
    },
    networkPolicy,
  };
}
