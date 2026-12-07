import { createHash } from 'node:crypto';

/** One-way fingerprint of the bearer the hub issued at enrollment (kept in desktop.json, never the bearer). */
export const bearerFingerprint = value => createHash('sha256').update(String(value)).digest('hex');

/**
 * Which hub bearer an agent child gets: the stored one, otherwise (no keychain) the seller's environment variable,
 * but only if it is the bearer issued for the configured hub. A different value (for example one for an earlier hub)
 * is withheld and reported, so it is never sent to the new hub.
 */
export function resolveBearer({ stored, envValue, fingerprint }) {
  if (stored) return { bearer: stored, mismatch: false };
  if (!envValue) return { bearer: null, mismatch: false };
  if (fingerprint && bearerFingerprint(envValue) === fingerprint) return { bearer: envValue, mismatch: false };
  return { bearer: null, mismatch: true };
}
