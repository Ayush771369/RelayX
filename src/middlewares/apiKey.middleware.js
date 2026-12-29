import crypto from 'crypto';
import { prisma } from '../config/prisma.client.js';
import { redisClient } from '../config/redis.js';

// Function to hash an API key using SHA-256 (must match hashApiKey in apikey.service.js)
const hashApiKey = (apiKey) => {
    return crypto.createHash('sha256').update(apiKey).digest('hex');
};

// Cache TTL for API key + project lookups (seconds). Short TTL keeps
// revocation/rotation responsive while cutting WAN trips to remote Postgres.
const API_KEY_CACHE_TTL_SECONDS = 60;

/**
 * Look up an API key + its project, with a short-lived Redis cache.
 *
 * On a cache hit we return the cached record immediately (no Postgres round trip).
 * On a miss we query Postgres, then populate Redis for subsequent requests.
 *
 * Revocation/rotation invalidation is handled by deleting the cache key
 * in the controllers that mutate API keys (see apiKey.controller.js).
 *
 * @param {string} keyHash - SHA-256 hex of the x-api-key value
 * @returns {Promise<{ id: string, projectId: string, status: string, project: any } | null>}
 */
async function findApiKeyCached(keyHash) {
  const cacheKey = `apikey:${keyHash}`;

  // 1. Check Redis cache first
  try {
    const cached = await redisClient.get(cacheKey);
    if (cached) {
      return JSON.parse(cached);
    }
  } catch (cacheError) {
    // Redis unavailable — fall straight through to Postgres
    console.error('API key cache read error:', cacheError.message);
  }

  // 2. Cache miss: query Postgres (includes project)
  const apiKeyRecord = await prisma.aPIKey.findUnique({
    where: { keyHash },
    include: { project: true },
  });
  if (!apiKeyRecord) return null;

  // 3. Populate Redis cache (best-effort; failure doesn't block the request)
  try {
    await redisClient.setEx(
      cacheKey,
      API_KEY_CACHE_TTL_SECONDS,
      JSON.stringify(apiKeyRecord)
    );
  } catch (setError) {
    console.error('API key cache write error:', setError.message);
  }

  return apiKeyRecord;
}

/**
 * Invalidate the cached record for a given API key hash.
 * Called on revoke / rotate so the change takes effect immediately.
 *
 * @param {string} keyHash
 * @returns {Promise<void>}
 */
async function invalidateApiKeyCache(keyHash) {
  try {
    await redisClient.del(`apikey:${keyHash}`);
  } catch (err) {
    console.error('API key cache invalidation error:', err.message);
  }
}

const apiKeyMiddleware = async (req, res, next) => {
    try {
        //read apikey from headers
        const apiKey = req.headers['x-api-key']; // Assuming the API key is sent in the 'x-api-key' header
        if (!apiKey) {
            return res.status(401).json({message: 'API key missing'});
        }

        const keyHash = hashApiKey(apiKey);

        const apiKeyRecord = await findApiKeyCached(keyHash);
        if (!apiKeyRecord) {
            return res.status(403).json({message: 'Invalid API key'});
        }
        if(apiKeyRecord.status !== 'ACTIVE') {
            return res.status(403).json({message: 'API key revoked'});
        }

        if (!apiKeyRecord.project) {
            return res.status(403).json({message: 'Associated project not found'});
        }
        if(apiKeyRecord.project.status != 'ACTIVE') {
            return res.status(403).json({message: 'Project is not active'});
        }
        req.project = apiKeyRecord.project; // Attach project info to request object
        req.apiKey = apiKeyRecord; // Attach apiKey info to request object
        next();

    } catch (error) {
        next(error);
    }
};

export default apiKeyMiddleware;
export { findApiKeyCached, invalidateApiKeyCache, API_KEY_CACHE_TTL_SECONDS };
