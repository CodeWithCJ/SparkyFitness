import { describe, expect, it, vi } from 'vitest';
import { exchangeOAuthCodeOnce } from '../utils/oauthCodeExchange.js';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('exchangeOAuthCodeOnce', () => {
  it('runs one exchange for concurrent calls with the same code and gives both its result', async () => {
    const pending = deferred<{ success: boolean }>();
    const exchange = vi.fn(() => pending.promise);

    const first = exchangeOAuthCodeOnce('oura', 'user-1', 'code-a', exchange);
    const second = exchangeOAuthCodeOnce('oura', 'user-1', 'code-a', exchange);
    pending.resolve({ success: true });

    await expect(first).resolves.toEqual({ success: true });
    await expect(second).resolves.toEqual({ success: true });
    expect(exchange).toHaveBeenCalledTimes(1);
  });

  it('exchanges again for a new code, and for the same code once the first has settled', async () => {
    const exchange = vi.fn(async () => ({ success: true }));

    await exchangeOAuthCodeOnce('oura', 'user-1', 'code-b', exchange);
    await exchangeOAuthCodeOnce('oura', 'user-1', 'code-c', exchange);
    await exchangeOAuthCodeOnce('oura', 'user-1', 'code-c', exchange);

    expect(exchange).toHaveBeenCalledTimes(3);
  });

  it('keeps different users and providers apart', async () => {
    const pending = deferred<string>();
    const exchange = vi.fn(() => pending.promise);

    const calls = [
      exchangeOAuthCodeOnce('oura', 'user-1', 'code-d', exchange),
      exchangeOAuthCodeOnce('oura', 'user-2', 'code-d', exchange),
      exchangeOAuthCodeOnce('fitbit', 'user-1', 'code-d', exchange),
    ];
    pending.resolve('linked');
    await Promise.all(calls);

    expect(exchange).toHaveBeenCalledTimes(3);
  });

  it('gives a failure to every waiting call and does not keep it', async () => {
    const pending = deferred<{ success: boolean }>();
    const exchange = vi.fn(() => pending.promise);

    const first = exchangeOAuthCodeOnce('oura', 'user-1', 'code-e', exchange);
    const second = exchangeOAuthCodeOnce('oura', 'user-1', 'code-e', exchange);
    pending.reject(new Error('token endpoint answered 400'));

    await expect(first).rejects.toThrow('token endpoint answered 400');
    await expect(second).rejects.toThrow('token endpoint answered 400');
    expect(exchange).toHaveBeenCalledTimes(1);

    exchange.mockResolvedValueOnce({ success: true });
    await expect(
      exchangeOAuthCodeOnce('oura', 'user-1', 'code-e', exchange)
    ).resolves.toEqual({ success: true });
    expect(exchange).toHaveBeenCalledTimes(2);
  });

  it('turns an exchange that throws synchronously into a rejection', async () => {
    const exchange = vi.fn((): Promise<never> => {
      throw new Error('no credentials');
    });

    await expect(
      exchangeOAuthCodeOnce('oura', 'user-1', 'code-f', exchange)
    ).rejects.toThrow('no credentials');
  });
});
