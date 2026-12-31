import type { LanguageModelUsage } from 'ai';
import type { ChatToolCategorySlug } from '@workspace/shared';
import { TtlCache } from '../utils/ttlCache.js';

/**
 * Remembers which category sets a chat sent recently, so a message that needs
 * less than an earlier one can send that set again. The provider still has it
 * cached, which costs a fraction of sending a smaller but new set at full
 * price.
 *
 * Only for a chat whose replies really used the provider's cache, and only for
 * as long as that cache lives: without a cache, or once it has expired, extra
 * tools are just extra tokens. Sets are never merged, because a merged set is
 * new to the provider and larger. In memory on purpose: a miss (another
 * instance, a restart) only means the categories are picked afresh.
 */
const PROVIDER_CACHE_TTL_MS = 5 * 60 * 1000;

type CategorySet = readonly ChatToolCategorySlug[];
type SentSet = { categories: CategorySet; sentAt: number };

const memory = new TtlCache<SentSet[]>(PROVIDER_CACHE_TTL_MS);

/** The chat a turn belongs to, or null when the client did not name one. */
export function chatCategoryKey(
  authenticatedUserId: string,
  userId: string,
  serviceConfigId: string,
  conversationId?: string,
  chatId?: string
): string | null {
  const id = conversationId?.trim();
  return id
    ? `${authenticatedUserId}|${userId}|${serviceConfigId}|${chatId ?? 'original'}|${id}`
    : null;
}

/** The sets the provider should still have cached, newest first. */
export function recentCategorySets(key: string | null): CategorySet[] {
  const oldest = Date.now() - PROVIDER_CACHE_TTL_MS;
  return ((key && memory.get(key)) || [])
    .filter((sent) => sent.sentAt > oldest)
    .map((sent) => sent.categories);
}

const covers = (set: CategorySet, wanted: CategorySet) =>
  wanted.every((slug) => set.includes(slug));

export function rememberCategorySet(
  key: string | null,
  categories: CategorySet,
  usage: LanguageModelUsage | undefined
): void {
  if (!key) return;
  const cached =
    (usage?.inputTokenDetails?.cacheReadTokens ?? 0) +
    (usage?.inputTokenDetails?.cacheWriteTokens ?? 0);
  if (cached === 0 || categories.length === 0) {
    memory.delete(key);
    return;
  }
  const others = (memory.get(key) ?? []).filter(
    ({ categories: sent }) =>
      !(covers(sent, categories) && covers(categories, sent))
  );
  memory.set(key, [{ categories, sentAt: Date.now() }, ...others].slice(0, 5));
}

/**
 * The smallest recent set that covers this turn's pick, else the pick itself.
 * An empty pick means the classifier failed and every category is sent, so it
 * stays empty.
 */
export function reuseCategorySet(
  picked: CategorySet,
  recent: readonly CategorySet[]
): CategorySet {
  if (picked.length === 0) return picked;
  return (
    recent
      .filter((set) => covers(set, picked))
      .sort((a, b) => a.length - b.length)[0] ?? picked
  );
}
