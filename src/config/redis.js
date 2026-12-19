import redis from 'redis';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const dns = require('dns');

// Force IPv4 for Redis connection to avoid IPv6 allowlist issues
dns.setDefaultResultOrder('ipv4first');

export const redisClient = redis.createClient({
    url: process.env.REDIS_URL || 'redis://localhost:6379',
    socket: {
        family: 4, // Force IPv4
        connectTimeout: 2000, // 2 second connection timeout
    }
});

redisClient.on('error', (err) => console.error('Redis Client Error', err));

let connectPromise;

export async function ensureRedisConnected() {
    if (redisClient.isOpen) return;
    if (!connectPromise) {
        connectPromise = redisClient.connect().catch((error) => {
            connectPromise = undefined;
            throw error;
        });
    }
    // Add a timeout to the connection promise
    await Promise.race([
        connectPromise,
        new Promise((_, reject) => setTimeout(() => reject(new Error('Redis connection timeout')), 3000))
    ]);
}

