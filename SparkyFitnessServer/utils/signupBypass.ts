import { AsyncLocalStorage } from 'node:async_hooks';

const allowed = new AsyncLocalStorage<boolean>();

/**
 * Runs an account creation the server itself decided on (an accepted invite, a
 * parent adding a child) even while public sign-up is off. Only server code can
 * set this; nothing in a request can.
 */
export function runWithSignupAllowed<T>(work: () => Promise<T>): Promise<T> {
  return allowed.run(true, work);
}

export function isSignupAllowed(): boolean {
  return allowed.getStore() === true;
}
