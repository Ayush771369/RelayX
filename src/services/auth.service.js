import { prisma } from '../config/prisma.client.js';
import { hashPassword, verifyPassword } from './password.service.js';
import {
  generateOpaqueToken,
  hashRefreshToken,
  signAccessToken,
  createAuthSession,
  findValidSession,
  revokeSession,
  revokeAllUserSessions,
} from './token.service.js';
import { AppError } from '../utils/appError.js';

/**
 * Register a new user
 * @param {Object} params - Registration parameters
 * @param {string} params.email - User email
 * @param {string} params.password - Plaintext password
 * @param {string} [params.name] - Optional user name
 * @returns {Promise<Object>} User and tokens
 */
export async function register({ email, password, name }) {
  // Check if user already exists
  const existingUser = await prisma.user.findUnique({ where: { email } });
  if (existingUser) {
    throw new AppError('Email already registered', 409, 'EMAIL_EXISTS');
  }

  // Hash password
  const passwordHash = await hashPassword(password);

  // Create user
  const user = await prisma.user.create({
    data: {
      email,
      passwordHash,
      name,
    },
    select: {
      id: true,
      email: true,
      name: true,
      createdAt: true,
    },
  });

  // Generate tokens
  const accessToken = signAccessToken({ userId: user.id, email: user.email });
  const refreshToken = generateOpaqueToken();
  const refreshTokenHash = hashRefreshToken(refreshToken);

  await createAuthSession({
    userId: user.id,
    refreshTokenHash,
  });

  return {
    user,
    accessToken,
    refreshToken,
  };
}

/**
 * Login user with email and password
 * @param {Object} params - Login parameters
 * @param {string} params.email - User email
 * @param {string} params.password - Plaintext password
 * @param {Object} [params.meta] - Optional metadata (userAgent, ip)
 * @returns {Promise<Object>} User and tokens
 */
export async function login({ email, password, meta = {} }) {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || !user.passwordHash) {
    throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
  }

  const isValid = await verifyPassword(user.passwordHash, password);
  if (!isValid) {
    throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
  }

  // Generate tokens
  const accessToken = signAccessToken({ userId: user.id, email: user.email });
  const refreshToken = generateOpaqueToken();
  const refreshTokenHash = hashRefreshToken(refreshToken);

  await createAuthSession({
    userId: user.id,
    refreshTokenHash,
    userAgent: meta.userAgent,
    ip: meta.ip,
  });

  return {
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      createdAt: user.createdAt,
    },
    accessToken,
    refreshToken,
  };
}

/**
 * Refresh access token using refresh token
 * @param {string} refreshToken - Opaque refresh token
 * @returns {Promise<Object>} New access token and optionally new refresh token
 */
export async function refresh(refreshToken) {
  const refreshTokenHash = hashRefreshToken(refreshToken);
  const session = await findValidSession(refreshTokenHash);

  if (!session) {
    throw new AppError('Invalid or expired refresh token', 401, 'INVALID_REFRESH_TOKEN');
  }

  // Generate new access token
  const accessToken = signAccessToken({ userId: session.user.id, email: session.user.email });

  // Rotate refresh token (optional but recommended for security)
  const newRefreshToken = generateOpaqueToken();
  const newRefreshTokenHash = hashRefreshToken(newRefreshToken);

  // Revoke old session and create new one
  await revokeSession(refreshTokenHash);
  await createAuthSession({
    userId: session.user.id,
    refreshTokenHash: newRefreshTokenHash,
    userAgent: session.userAgent,
    ip: session.ip,
  });

  return {
    accessToken,
    refreshToken: newRefreshToken,
  };
}

/**
 * Logout user (revoke session)
 * @param {string} refreshToken - Opaque refresh token
 * @returns {Promise<void>}
 */
export async function logout(refreshToken) {
  const refreshTokenHash = hashRefreshToken(refreshToken);
  await revokeSession(refreshTokenHash);
}

/**
 * Get current user profile
 * @param {string} userId - User ID
 * @returns {Promise<Object>} User profile
 */
export async function getProfile(userId) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      name: true,
      createdAt: true,
    },
  });

  if (!user) {
    throw new AppError('User not found', 404, 'USER_NOT_FOUND');
  }

  return user;
}

/**
 * Change user password
 * @param {Object} params - Password change parameters
 * @param {string} params.userId - User ID
 * @param {string} params.currentPassword - Current password
 * @param {string} params.newPassword - New password
 * @returns {Promise<void>}
 */
export async function changePassword({ userId, currentPassword, newPassword }) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || !user.passwordHash) {
    throw new AppError('User not found', 404, 'USER_NOT_FOUND');
  }

  const isValid = await verifyPassword(user.passwordHash, currentPassword);
  if (!isValid) {
    throw new AppError('Current password is incorrect', 401, 'INVALID_CURRENT_PASSWORD');
  }

  const newPasswordHash = await hashPassword(newPassword);
  await prisma.user.update({
    where: { id: userId },
    data: { passwordHash: newPasswordHash },
  });

  // Revoke all sessions to force re-login
  await revokeAllUserSessions(userId);
}