import { ensureRedisConnected, redisClient } from '../config/redis.js';
import { AppError } from '../utils/appError.js';

/**
 * Atomic increment with expiry using a single Redis Lua script.
 *
 * Replaces the previous INCR + EXPIRE pair (2 round trips, non-atomic,
 * and able to leave a counter with no TTL on crash) with one atomic
 * round trip: INCR the key, and if this is the first hit in the window
 * set its expiry. Returns the new count after increment.
 *
 * Mirrors the pattern already used by authRateLimit.middleware.js.
 *
 * @param {string} key
 * @param {number} windowSeconds
 * @returns {Promise<number>}
 */
async function incrementWithExpiry(key, windowSeconds) {
  // Lua script: INCR key, and on first hit set EXPIRE. Atomic on Redis.
  const script = `
    local count = redis.call('INCR', KEYS[1])
    if count == 1 then
      redis.call('EXPIRE', KEYS[1], ARGV[1])
    end
    return count
  `;
  return redisClient.eval(script, { keys: [key], arguments: [String(windowSeconds)] });
}

// Middleware to limit repeated requests to public APIs and/or endpoints
const rateLimiterMiddleware = async (req, res, next) => {
    try {
        if(!req.project) {
            return next();
        }
        await ensureRedisConnected();
        const projectId = req.project.Id;
        const perMinuteLimit = req.project.rateLimit; // requests per minute
        const dailyLimit = req.project.dailyQuota     // requests per day
        // Create unique keys for rate limiting
        const minuteKey = `rate_limit:${projectId}:minute`;
        const dailyKey = `rate_limit:${projectId}:daily`;

        // Atomic increment + expiry in a single Lua round trip per key.
        const currentMinuteCount = await incrementWithExpiry(minuteKey, 60);
        const currentDailyCount = await incrementWithExpiry(dailyKey, 86400);

        // Check if the request count exceeds the per minute limit
        if (currentMinuteCount > perMinuteLimit) {
            return res.status(429).json({ message: 'Too many requests - try again later' });
        }
        // Check if the request count exceeds the daily limit
        if (currentDailyCount > dailyLimit) {
            return res.status(429).json({ message: 'Daily request limit exceeded - try again tomorrow' });
        }

        next();

    } catch (error) {
        next(error);
    }
};

export default rateLimiterMiddleware;
