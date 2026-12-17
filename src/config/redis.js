import redis from 'redis';

export const redisClient = redis.createClient({
    url: process.env.REDIS_URL || 'redis://localhost:6379'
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
    await connectPromise;
}

