import crypto from 'node:crypto';

/**
 * Sensitive device identifiers are hashed locally via SHA-256 before transmission
 * rather than sent as raw plaintext.
 */
export function localSha256(input: string, namespace = 'amber-sparrow:v1'): string {
  return crypto
    .createHash('sha256')
    .update(`${namespace}:${input}`)
    .digest('hex')
    .slice(0, 32);
}
