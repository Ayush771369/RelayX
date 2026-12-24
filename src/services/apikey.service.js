//code to generate and manage API keys
import crypto from 'crypto';
import { prisma } from '../config/prisma.client.js';

// Function to hash an API key using SHA-256
const hashApiKey = (apiKey) => {
    return crypto.createHash('sha256').update(apiKey).digest('hex');
};

// Function to generate a new API key
const createApiKey = async (projectid) => {
    const apiKey = crypto.randomBytes(32).toString('hex'); // Generate a random 64-character hex string
    //prepend a prefix to identify the key type
    const prefixedApiKey = `sk_live_${apiKey}`;

    const keyHash = hashApiKey(prefixedApiKey);

    await prisma.aPIKey.create({
        data: {
            keyHash,
            projectId: projectid,
        },
    });
    return prefixedApiKey;
};

/**
 * Atomically rotate an API key:
 * 1. Conditionally revoke the old active key (updateMany with count check)
 * 2. Create the replacement key
 * Both operations in a single transaction for atomicity
 * @param {string} projectId - The project ID
 * @param {string} apiKeyId - The API key ID to rotate
 * @returns {string} The new plaintext API key (returned once)
 * @throws {Error} If key not found, not active, or rotation fails
 */
const rotateApiKey = async (projectId, apiKeyId) => {
    return prisma.$transaction(async (tx) => {
        // Step 1: Conditionally revoke the old active key
        // Only revoke if it's currently ACTIVE (prevents double-rotation race)
        const revokeResult = await tx.aPIKey.updateMany({
            where: {
                Id: apiKeyId,
                projectId,
                status: 'ACTIVE',
            },
            data: {
                status: 'REVOKED',
            },
        });

        // If no rows updated, key doesn't exist, isn't active, or belongs to different project
        if (revokeResult.count === 0) {
            // Check if key exists at all (for better error message)
            const existingKey = await tx.aPIKey.findFirst({
                where: { Id: apiKeyId, projectId },
                select: { Id: true, status: true },
            });

            if (!existingKey) {
                throw new Error('API_KEY_NOT_FOUND');
            }
            if (existingKey.status !== 'ACTIVE') {
                throw new Error('KEY_NOT_ACTIVE');
            }
            // Should not reach here, but safety fallback
            throw new Error('ROTATION_FAILED');
        }

        // Step 2: Create the new replacement key
        const apiKey = crypto.randomBytes(32).toString('hex');
        const prefixedApiKey = `sk_live_${apiKey}`;
        const keyHash = hashApiKey(prefixedApiKey);

        await tx.aPIKey.create({
            data: {
                keyHash,
                projectId,
                status: 'ACTIVE',
            },
        });

        // Return the new plaintext key (caller must return it once)
        return prefixedApiKey;
    }, {
        maxWait: 5000, // 5 second transaction acquisition timeout
        timeout: 10000, // 10 second transaction execution timeout
    });
};

export { createApiKey, hashApiKey, rotateApiKey };