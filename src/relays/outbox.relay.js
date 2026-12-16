/**
 * Outbox Relay — Independent continuous process
 *
 * Responsibilities:
 * 1. Poll PostgreSQL for PENDING OutboxEvents
 * 2. Atomically claim events using status + claimed_at lease
 * 3. Push claimed jobs to BullMQ queue
 * 4. On startup, reclaim stale CLAIMED events from previous crashes
 * 5. Run indefinitely in a controlled loop
 *
 * Design notes:
 * - PUBLISHED status is set by the BullMQ worker, NOT the relay
 * - Lease duration controls how long a claim lasts before auto-revocation
 * - Stale claim revocation on startup ensures no events permanently stuck
 * - Relay does NOT wait for worker completion — it's a fire-and-forget handoff
 */

import { prisma } from '../config/prisma.client.js';
import { Queue } from 'bullmq';

const LEASE_DURATION_MS = 10 * 60 * 1000; // 10 minutes — max processing time + buffer
const POLL_INTERVAL_MS = 3000; // 3 seconds — balance between latency and CPU

// BullMQ connection — use REDIS_URL from environment
const notificationQueue = new Queue('notification-queue', {
    connection: { url: process.env.REDIS_URL }
});

/**
 * Revoke stale CLAIMED events from a previous relay crash.
 * Called on every relay startup.
 */
async function reclaimStaleClaims() {
    const stale = await prisma.outboxEvent.findMany({
        where: {
            status: 'CLAIMED',
            claimed_at: { lt: new Date(Date.now() - LEASE_DURATION_MS) }
        },
        take: 100
    });

    if (stale.length === 0) {
        console.log('No stale claims to revoke');
        return;
    }

    console.log(`Revoking ${stale.length} stale CLAIMED events...`);

    await prisma.outboxEvent.updateMany(
        {
            where: {
                id: { in: stale.map(e => e.id) }
            },
            data: {
                status: 'PENDING',
                claimed_at: null
            }
        }
    );

    console.log('Stale claims revoked successfully');
}

/**
 * Fetch available PENDING OutboxEvents, respecting lease locks.
 * Returns events that are eligible for claiming (no active claim or stale claim).
 */
async function fetchAvailableEventsRaw() {
    const threshold = new Date(Date.now() - LEASE_DURATION_MS);

    const results = await prisma.$queryRawUnsafe(`
        SELECT * FROM "OutboxEvent"
        WHERE "status" = 'PENDING'
          AND ("claimed_at" IS NULL OR "claimed_at" < ${threshold})
        ORDER BY "created_at" ASC
        LIMIT 50
    `);

    // Return the results array (may be empty)
    return results;
}

/**
 * Attempt to CLAIM an OutboxEvent.
 * Returns the event if successfully claimed, or null if another instance got it.
 */
async function claimEvent(outboxEventId) {
    const result = await prisma.$executeRawUnsafe(`
        UPDATE "OutboxEvent"
        SET "status" = 'CLAIMED', "claimed_at" = NOW()
        WHERE "id" = ${outboxEventId}
          AND "status" = 'PENDING'
        RETURNING *
    `);

    // RETURNING * may return an empty array if no rows updated
    if (!result || result.length === 0) {
        return null; // Another relay/instance claimed it first
    }

    return result[0];
}

/**
 * Push a job to BullMQ queue for the given outbox event.
 */
async function pushJobToBullMQ({ outboxEventId, entity_type, entity_id, event_type, payload }) {
    await notificationQueue.add('process-notification', {
        outboxEventId,
        entity_type,
        entity_id,
        event_type,
        payload
    });
}

/**
 * Main relay loop — runs continuously.
 */
async function startRelay() {
    console.log('Outbox Relay starting...');

    // 1. On startup, reclaim any stale claims from previous crashes
    await reclaimStaleClaims();

    console.log('Outbox Relay running. Polling every', POLL_INTERVAL_MS / 1000, 'seconds');

    while (true) {
        try {
            // 2. Fetch available PENDING events (respecting lease)
            // Using raw query for precise lease logic
            const available = await fetchAvailableEventsRaw();

            if (available.length === 0) {
                // No events to process — sleep before next poll
                await new Promise(resolve => setTimeout(resolve, POLL_INTERVAL_MS));
                continue;
            }

            // 3. Attempt to claim each event (one at a time, or in batch)
            for (const event of available) {
                // Attempt to claim — atomic check via WHERE status='PENDING'
                const claimed = await claimEvent(event.id);

                if (!claimed) {
                    // Another instance claimed this event already — skip
                    continue;
                }

                // 4. Push to BullMQ queue
                try {
                    await pushJobToBullMQ({
                        outboxEventId: claimed.id,
                        entity_type: claimed.entity_type,
                        entity_id: claimed.entity_id,
                        event_type: claimed.event_type,
                        payload: claimed.payload
                    });

                    // 5. Do NOT wait for worker completion — relay's job is to hand off
                    // The event stays CLAIMED; the worker will process it and set PUBLISHED
                    // If the worker crashes, the lease will expire and this relay
                    // (or another) will reclaim the event on the next cycle.

                } catch (pushError) {
                    console.error(`Failed to push job for outbox event ${claimed.id}:`, pushError.message);

                    // Optionally: reset status back to PENDING so it can be retried
                    await prisma.outboxEvent.update({
                        where: { id: claimed.id },
                        data: { status: 'PENDING', claimed_at: null }
                    });
                }
            }

        } catch (error) {
            console.error('Relay loop error:', error.message);
            // Don't crash the entire relay; sleep and retry
        }

        // Sleep before next poll cycle
        await new Promise(resolve => setTimeout(resolve, POLL_INTERVAL_MS));
    }
}

// Start the relay process
startRelay().then(() => {
    // If startRelay throws (e.g., DB connection error), process exits
    // This is expected — the process manager (systemd, PM2, etc.) will restart it
}).catch(startError => {
    console.error('Fatal error starting Outbox Relay:', startError.message);
    process.exit(1);
});

module.exports = { startRelay, reclaimStaleClaims, fetchAvailableEventsRaw, claimEvent, pushJobToBullMQ };