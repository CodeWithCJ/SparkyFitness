import crypto from 'node:crypto';
import { ENCRYPTION_KEY } from '../security/encryption.js';

/**
 * Signs a self-hosted recipe picture path (#4031). The server signs only the
 * picture URLs a provider's own recipe answer contained, and fetches or saves
 * only signed paths, so a person who may use a provider (shared or global)
 * cannot have the server fetch other files from that host with the provider's
 * credentials. The provider's origin (scheme, host and port) is part of the
 * signature, so a stored path stops working rather than loading a file from
 * another server once the provider is pointed at another origin.
 */
const PURPOSE = 'food-provider-image-v1';

// Its own key, derived once from the encryption key, so the HMAC never shares
// key material with the AES encryption of stored credentials.
const SIGNING_KEY = Buffer.from(
  crypto.hkdfSync(
    'sha256',
    Buffer.from(ENCRYPTION_KEY, 'hex'),
    Buffer.alloc(0),
    `sparkyfitness ${PURPOSE}`,
    32
  )
);

function digest(providerId: string, origin: string, src: string): Buffer {
  return crypto
    .createHmac('sha256', SIGNING_KEY)
    .update(JSON.stringify([PURPOSE, providerId, origin, src]))
    .digest();
}

export function signProviderImageSrc(
  providerId: string,
  origin: string,
  src: string
): string {
  return digest(providerId, origin, src).toString('base64url');
}

export function hasValidProviderImageSignature(
  providerId: string,
  origin: string,
  src: string,
  sig: string
): boolean {
  const given = Buffer.from(sig, 'base64url');
  const expected = digest(providerId, origin, src);
  return (
    given.length === expected.length && crypto.timingSafeEqual(given, expected)
  );
}
