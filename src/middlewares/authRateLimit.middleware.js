import crypto from 'crypto';
import { ensureRedisConnected, redisClient } from '../config/redis.js';
import { AppError } from '../utils/appError.js';

// Configuration with environment variable overrides
const LIMITS = {
  register: {
    ip: parseInt(process.env.AUTH_REGISTER_IP_LIMIT || '5', 10),
  },
  login: {
    ip: parseInt(process.env.AUTH_LOGIN_IP_LIMIT || '10', 10),
    email: parseInt(process.env.AUTH_LOGIN_EMAIL_LIMIT || '10', 10),
  },
  refresh: {
    ip: parseInt(process.env.AUTH_REFRESH_IP_LIMIT || '30', 10),
  },
};

const WINDOW_SECONDS = parseInt(process.env.AUTH_RATE_LIMIT_WINDOW || '60', 10); // 1 minute default

/**
 * Hash a string for safe use in Redis keys (prevents injection, hides PII)
 * @param {string} str
 * @returns {string} First 16 chars of SHA-256 hex
 */
function hashForKey(str) {
  return crypto.createHash('sha256').update(str).digest('hex').slice(0, 16);
}

/**
 * Atomic increment with expiry using Redis Lua script.
 * Returns the new count after increment.
 * @param {string} key
 * @param {number} windowSeconds
 * @returns {Promise<number>}
 */
async function incrementWithExpiry(key, windowSeconds) {
  // Lua script: INCR key, if new value == 1 then EXPIRE key windowSeconds
  // Returns the new count
  const script = `
    local count = redis.call('INCR', KEYS[1])
    if count == 1 then
      redis.call('EXPIRE', KEYS[1], ARGV[1])
    end
    return count
  `;
  return redisClient.eval(script, { keys: [key], arguments: [String(windowSeconds)] });
}

/**
 * Create rate limiter middleware for a specific endpoint type.
 * @param {'register' | 'login' | 'refresh'} type
 * @returns {Function} Express middleware
 */
export function authRateLimit(type) {
  return async (req, res, next) => {
    try {
      await ensureRedisConnected();

      const ip = req.ip || req.socket.remoteAddress || 'unknown';
      const ipHash = hashForKey(ip);

      if (type === 'register') {
        // Register: IP-based limit only
        const key = `auth:register:ip:${ipHash}`;
        const count = await incrementWithExpiry(key, WINDOW_SECONDS);
        if (count > LIMITS.register.ip) {
          return res.status(429).json({
            success: false,
            message: 'Too many registration attempts from this IP. Please try again later.',
            code: 'RATE_LIMIT_EXCEEDED',
          });
        }
      } else if (type === 'login') {
        // Login: independent IP-based AND email-based limits
        const email = req.body?.email;
        const emailHash = email ? hashForKey(email.trim().toLowerCase()) : 'unknown';

        // IP limit
        const ipKey = `auth:login:ip:${ipHash}`;
        const ipCount = await incrementWithExpiry(ipKey, WINDOW_SECONDS);
        if (ipCount > LIMITS.login.ip) {
          return res.status(429).json({
            success: false,
            message: 'Too many login attempts from this IP. Please try again later.',
            code: 'RATE_LIMIT_EXCEEDED',
          });
        }

        // Email limit (hashed)
        const emailKey = `auth:login:email:${emailHash}`;
        const emailCount = await incrementWithExpiry(emailKey, WINDOW_SECONDS);
        if (emailCount > LIMITS.login.email) {
          return res.status(429).json({
            success: false,
            message: 'Too many login attempts for this account. Please try again later.',
            code: 'RATE_LIMIT_EXCEEDED',
          });
        }
      } else if (type === 'refresh') {
        // Refresh: IP-based limit only
        const key = `auth:refresh:ip:${ipHash}`;
        const count = await incrementWithExpiry(key, WINDOW_SECONDS);
        if (count > LIMITS.refresh.ip) {
          return res.status(429).json({
            success: false,
            message: 'Too many token refresh attempts from this IP. Please try again later.',
            code: 'RATE_LIMIT_EXCEEDED',
          });
        }
      }

      next();
    } catch (error) {
      // Fail closed: if Redis is unavailable, block the request
      // Do not expose internal error details
      return res.status(503).json({
        success: false,
        message: 'Authentication service temporarily unavailable. Please try again later.',
        code: 'SERVICE_UNAVAILABLE',
      });
    }
  };
}