import argon2 from 'argon2';

/**
 * Argon2id configuration for password hashing
 * - memoryCost: 19456 KiB (~19 MiB) - moderate memory hardness
 * - timeCost: 2 iterations - balanced CPU time
 * - parallelism: 1 - single thread
 * - hashLength: 32 bytes
 * These settings provide strong protection against GPU/ASIC attacks
 * while keeping login latency reasonable (~100-200ms)
 */
const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19456, // 19 MiB
  timeCost: 2,
  parallelism: 1,
  hashLength: 32,
};

/**
 * Hash a plaintext password using Argon2id
 * @param {string} password - Plaintext password
 * @returns {Promise<string>} Argon2id encoded hash (includes salt, params, hash)
 */
export async function hashPassword(password) {
  return argon2.hash(password, ARGON2_OPTIONS);
}

/**
 * Verify a plaintext password against an Argon2id hash
 * @param {string} hash - Argon2id encoded hash from database
 * @param {string} password - Plaintext password to verify
 * @returns {Promise<boolean>} True if password matches
 */
export async function verifyPassword(hash, password) {
  try {
    return await argon2.verify(hash, password);
  } catch (error) {
    // Invalid hash format or other verification errors
    return false;
  }
}

/**
 * Check if a hash needs rehashing (e.g., parameters changed)
 * @param {string} hash - Argon2id encoded hash
 * @returns {boolean} True if rehashing is recommended
 */
export function needsRehash(hash) {
  try {
    return argon2.needsRehash(hash, ARGON2_OPTIONS);
  } catch {
    return true; // If we can't parse it, assume it needs rehashing
  }
}

export { ARGON2_OPTIONS };