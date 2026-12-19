import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { prisma } from '../config/prisma.client.js';

// JWT configuration
const JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET;
const ACCESS_TOKEN_EXPIRY = process.env.ACCESS_TOKEN_EXPIRY || '15m'; // 15 minutes
const REFRESH_TOKEN_EXPIRY_DAYS = parseInt(process.env.REFRESH_TOKEN_EXPIRY_DAYS || '30', 10); // 30 days
const MIN_SECRET_BYTES = 32;

if (!JWT_ACCESS_SECRET) {
  throw new Error('JWT_ACCESS_SECRET must be set in environment variables');
}

if (Buffer.byteLength(JWT_ACCESS_SECRET, 'utf8') < MIN_SECRET_BYTES) {
  throw new Error('JWT_ACCESS_SECRET must be at least 32 bytes');
}

/**
 * Generate a cryptographically secure opaque refresh token
 * @returns {string} Base64url-encoded random token (43 chars for 32 bytes)
 */
export function generateOpaqueToken() {
  return crypto.randomBytes(32).toString('base64url');
}

/**
 * Hash a refresh token for storage using SHA-256
 * @param {string} token - Opaque refresh token
 * @returns {string} Hex-encoded SHA-256 hash
 */
export function hashRefreshToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/**
 * Sign a JWT access token
 * @param {Object} payload - Token payload (userId, email, projectId?)
 * @returns {string} Signed JWT
 */
export function signAccessToken(payload) {
  return jwt.sign(payload, JWT_ACCESS_SECRET, {
    expiresIn: ACCESS_TOKEN_EXPIRY,
    issuer: 'notifyx',
    audience: 'notifyx-api',
  });
}

/**
 * Verify a JWT access token
 * @param {string} token - JWT access token
 * @returns {Promise<Object|null>} Decoded payload or null if invalid
 */
export async function verifyAccessToken(token) {
  try {
    return jwt.verify(token, JWT_ACCESS_SECRET, {
      issuer: 'notifyx',
      audience: 'notifyx-api',
    });
  } catch {
    return null;
  }
}

/**
 * Create a new auth session with refresh token
 * @param {Object} params - Session parameters
 * @param {string} params.userId - User ID
 * @param {string} params.refreshTokenHash - Hashed refresh token
 * @param {string} [params.userAgent] - Client user agent
 * @param {string} [params.ip] - Client IP address
 * @returns {Promise<Object>} Created auth session
 */
export async function createAuthSession({ userId, refreshTokenHash, userAgent, ip }) {
  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + REFRESH_TOKEN_EXPIRY_DAYS);

  // Enforce single active session per user: revoke existing sessions
  await prisma.authSession.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });

  return prisma.authSession.create({
    data: {
      userId,
      refreshTokenHash,
      userAgent,
      ipAddress: ip,
      expiresAt,
    },
  });
}

/**
 * Find a valid auth session by refresh token hash
 * @param {string} refreshTokenHash - Hashed refresh token
 * @returns {Promise<Object|null>} Auth session with user or null
 */
export async function findValidSession(refreshTokenHash) {
  const session = await prisma.authSession.findFirst({
    where: { refreshTokenHash },
    include: { user: true },
  });

  if (!session) return null;
  if (session.revokedAt) return null;
  if (session.expiresAt < new Date()) return null;

  return session;
}

/**
 * Revoke an auth session (logout)
 * @param {string} refreshTokenHash - Hashed refresh token
 * @returns {Promise<void>}
 */
export async function revokeSession(refreshTokenHash) {
  await prisma.authSession.updateMany({
    where: { refreshTokenHash, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

/**
 * Revoke all sessions for a user
 * @param {string} userId - User ID
 * @returns {Promise<void>}
 */
export async function revokeAllUserSessions(userId) {
  await prisma.authSession.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

/**
 * Decode JWT without verification (for debugging/logging)
 * @param {string} token - JWT token
 * @returns {Object|null} Decoded payload or null
 */
export function decodeTokenUnverified(token) {
  try {
    return jwt.decode(token);
  } catch {
    return null;
  }
}

export { ACCESS_TOKEN_EXPIRY, REFRESH_TOKEN_EXPIRY_DAYS };