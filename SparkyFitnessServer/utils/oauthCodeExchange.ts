// An OAuth authorization code can be exchanged once. When the same callback
// reaches the server several times at once (a repeated browser request, a
// proxy retry), every exchange after the first fails, and a provider may then
// revoke the tokens the first one was issued (RFC 6749, section 4.1.2), so
// linking fails even though one exchange succeeded.
//
// Calls for the same provider, user and code made while an exchange is running
// wait for that exchange and get its outcome, success or failure, instead of
// starting another one. The entry is dropped as soon as the exchange settles:
// nothing is cached, and a later call (a new code, or a retry after a failure)
// exchanges again. The map is per process.

const inFlightExchanges = new Map<string, Promise<unknown>>();

export function exchangeOAuthCodeOnce<T>(
  provider: string,
  userId: string,
  code: string,
  exchange: () => Promise<T>
): Promise<T> {
  const key = JSON.stringify([provider, userId, code]);
  const running = inFlightExchanges.get(key);
  if (running) {
    return running as Promise<T>;
  }
  // No await between the lookup above and the set below, so two calls in the
  // same tick cannot both start an exchange.
  const started = (async () => exchange())();
  inFlightExchanges.set(key, started);
  const forget = () => {
    if (inFlightExchanges.get(key) === started) {
      inFlightExchanges.delete(key);
    }
  };
  // Handles the rejection too, so a failed exchange is never reported as an
  // unhandled rejection here; each caller still receives it from `started`.
  started.then(forget, forget);
  return started;
}
