import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LanguageModelUsage } from 'ai';
import {
  chatCategoryKey,
  rememberCategorySet,
  recentCategorySets,
  reuseCategorySet,
} from '../services/chatCategoryMemory.js';

const usage = (cacheReadTokens?: number, cacheWriteTokens?: number) =>
  ({
    inputTokenDetails: { cacheReadTokens, cacheWriteTokens },
  }) as LanguageModelUsage;

describe('chat category memory', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('keeps categories while the provider cache is alive, then forgets', () => {
    const key = chatCategoryKey('u', 'u', 's', 'keep');
    rememberCategorySet(key, ['food', 'vision'], usage(0, 9000));
    expect(recentCategorySets(key)).toEqual([['food', 'vision']]);
    vi.advanceTimersByTime(5 * 60 * 1000);
    expect(recentCategorySets(key)).toEqual([]);
  });

  it.each([
    ['reports none', usage(0, 0)],
    ['reports nothing', usage()],
    ['sent no usage', undefined],
  ])('remembers nothing when the provider %s', (_name, value) => {
    const key = chatCategoryKey('u', 'u', 's', 'none');
    rememberCategorySet(key, ['food'], usage(500));
    rememberCategorySet(key, ['food'], value);
    expect(recentCategorySets(key)).toEqual([]);
  });

  it('separates people, accounts, services and chats', () => {
    rememberCategorySet(
      chatCategoryKey('a', 'a', 's', 'c'),
      ['food'],
      usage(1)
    );
    for (const other of [
      chatCategoryKey('b', 'a', 's', 'c'),
      chatCategoryKey('a', 'b', 's', 'c'),
      chatCategoryKey('a', 'a', 't', 'c'),
      chatCategoryKey('a', 'a', 's', 'd'),
      chatCategoryKey('a', 'a', 's', 'c', 'second-chat'),
      chatCategoryKey('a', 'a', 's'),
    ])
      expect(recentCategorySets(other)).toEqual([]);
  });

  it('lets each set expire on its own', () => {
    const key = chatCategoryKey('u', 'u', 's', 'expire');
    rememberCategorySet(key, ['food', 'vision'], usage(1));
    vi.advanceTimersByTime(3 * 60 * 1000);
    rememberCategorySet(key, ['exercise'], usage(1));
    expect(recentCategorySets(key)).toEqual([['exercise'], ['food', 'vision']]);
    vi.advanceTimersByTime(3 * 60 * 1000);
    expect(recentCategorySets(key)).toEqual([['exercise']]);
  });

  it('reuses the smallest set that covers the pick, and never grows one', () => {
    const recent = [
      ['exercise', 'food', 'vision'],
      ['food', 'vision'],
    ] as const;
    expect(reuseCategorySet(['food'], recent)).toEqual(['food', 'vision']);
    expect(reuseCategorySet(['food', 'goals'], recent)).toEqual([
      'food',
      'goals',
    ]);
    expect(reuseCategorySet([], recent)).toEqual([]);
  });
});
