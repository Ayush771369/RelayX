#!/usr/bin/env node
/**
 * Migration script to backfill keyHash for existing API keys.
 * Run this after deploying the keyHash column migration.
 *
 * Usage: node scripts/backfill-apikey-hash.js
 */

import crypto from 'crypto';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const hashApiKey = (apiKey) => {
    return crypto.createHash('sha256').update(apiKey).digest('hex');
};

async function backfillApiKeyHashes() {
    console.log('Starting API key hash backfill...');

    // Find all API keys that have a key but no keyHash
    // Using raw query since Prisma's `not: null` syntax doesn't work as expected
    const apiKeys = await prisma.$queryRaw`
        SELECT "Id", "key" FROM "APIKey"
        WHERE "key" IS NOT NULL AND "keyHash" IS NULL
    `;

    console.log(`Found ${apiKeys.length} API keys to backfill`);

    if (apiKeys.length === 0) {
        console.log('No API keys need backfilling. Exiting.');
        await prisma.$disconnect();
        return;
    }

    let successCount = 0;
    let errorCount = 0;

    for (const apiKey of apiKeys) {
        try {
            const keyHash = hashApiKey(apiKey.key);

            await prisma.aPIKey.update({
                where: { Id: apiKey.Id },
                data: { keyHash }
            });

            successCount++;
            console.log(`Backfilled keyHash for API key ${apiKey.Id}`);
        } catch (error) {
            errorCount++;
            console.error(`Failed to backfill API key ${apiKey.Id}:`, error.message);
        }
    }

    console.log(`\nBackfill complete:`);
    console.log(`  Successful: ${successCount}`);
    console.log(`  Failed: ${errorCount}`);

    // Verify no duplicates in keyHash
    const duplicates = await prisma.$queryRaw`
        SELECT "keyHash", COUNT(*) as count
        FROM "APIKey"
        WHERE "keyHash" IS NOT NULL
        GROUP BY "keyHash"
        HAVING COUNT(*) > 1
    `;

    if (duplicates.length > 0) {
        console.warn('\nWARNING: Duplicate keyHash values found:', duplicates);
    } else {
        console.log('\nNo duplicate keyHash values found. Unique constraint is valid.');
    }

    await prisma.$disconnect();
}

backfillApiKeyHashes().catch(async (error) => {
    console.error('Backfill script failed:', error);
    await prisma.$disconnect();
    process.exit(1);
});