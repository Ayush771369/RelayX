import { verifyAccessToken } from '../services/token.service.js';
import { AppError } from '../utils/appError.js';

/**
 * Authentication middleware - verifies JWT access token
 * Attaches user to request object if valid
 */
export async function authenticate(req, res, next) {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new AppError('Access token required', 401, 'TOKEN_REQUIRED');
    }

    const token = authHeader.slice(7); // Remove 'Bearer ' prefix
    const payload = await verifyAccessToken(token);

    if (!payload) {
      throw new AppError('Invalid or expired access token', 401, 'INVALID_TOKEN');
    }

    // Attach user info to request
    req.user = {
      userId: payload.userId,
      email: payload.email,
    };

    next();
  } catch (error) {
    next(error);
  }
}

/**
 * Optional authentication - attaches user if token is valid, but doesn't require it
 */
export async function optionalAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return next();
    }

    const token = authHeader.slice(7);
    const payload = await verifyAccessToken(token);

    if (payload) {
      req.user = {
        userId: payload.userId,
        email: payload.email,
      };
    }

    next();
  } catch {
    // Ignore errors for optional auth
    next();
  }
}