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
const MAX_EVENTS_PER_CYCLE = 10; // Rate limit: max events to claim per poll cycle

let isShuttingDown = false;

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
 * Uses SQL NOW() - INTERVAL 'X minutes' directly — no JavaScript Date parameters,
 * avoiding the timestamp without time zone / with time zone type mismatch entirely.
 * This matches the pattern used in notification.worker.js for processing_started_at lease checks.
 */
async function fetchAvailableEventsRaw() {
    const intervalMinutes = LEASE_DURATION_MS / 60000; // 10

    const results = await prisma.$queryRawUnsafe(`
        SELECT * FROM "OutboxEvent"
        WHERE "status" = 'PENDING'
          AND ("claimed_at" IS NULL OR "claimed_at" < NOW() - INTERVAL '${intervalMinutes} minutes')
        ORDER BY "created_at" ASC
        LIMIT 50
    `);

    // Return the results array (may be empty)
    return results;
}

/**
 * Attempt to CLAIM an OutboxEvent.
 * Returns the event if successfully claimed, or null if another instance got it.
 * Includes lease check in the WHERE clause to atomically verify the claim is valid.
 * Uses SQL NOW() - INTERVAL 'X minutes' directly — no JavaScript Date parameters,
 * avoiding the timestamp without time zone / with time zone type mismatch entirely.
 * This matches the claim lease pattern used in notification.worker.js.
 */
async function claimEvent(outboxEventId) {
    const intervalMinutes = LEASE_DURATION_MS / 60000; // 10

    const result = await prisma.$executeRawUnsafe(`
        UPDATE "OutboxEvent"
        SET "status" = 'CLAIMED', "claimed_at" = NOW()
        WHERE "id" = ${outboxEventId}
          AND "status" = 'PENDING'
          AND ("claimed_at" IS NULL OR "claimed_at" < NOW() - INTERVAL '${intervalMinutes} minutes')
        RETURNING *
    `);

    // RETURNING * may return an empty array if no rows updated
    if (!result || result.length === 0) {
        return null; // Another relay/instance claimed it first, or lease is still active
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

    let cycleCount = 0;

while (true) {
        try {
            // 2. Fetch available PENDING events (respecting lease)
            // Using raw query for precise lease logic
            const available = await fetchAvailableEventsRaw();

            if (available.length === 0) {
                // No events to process — sleep before next poll
                await new Promise(resolve => setTimeout(resolve, POLL_INTERVAL_MS));
                cycleCount = 0; // reset cycle counter when no events found
                continue;
            }

            cycleCount++;

            // 3. Periodic stale claim reclamation every 30 cycles (~90 seconds)
            if (cycleCount % 30 === 0) {
                console.log('Performing periodic stale claim reclamation...');
                await reclaimStaleClaims();
            }

            // 3. Attempt to claim events (rate-limited)
            let eventsClaimedThisCycle = 0;

            for (const event of available) {
                // Rate limit: only claim MAX_EVENTS_PER_CYCLE events per poll
                if (eventsClaimedThisCycle >= MAX_EVENTS_PER_CYCLE) {
                    console.log(`Rate limit reached: ${MAX_EVENTS_PER_CYCLE} events claimed this cycle, skipping remaining`);
                    break;
                }

                // Attempt to claim — atomic check via WHERE status='PENDING'
                // Lease check included in claimEvent() SQL
                const claimed = await claimEvent(event.id);

                if (!claimed) {
                    // Another instance claimed this event already — skip
                    continue;
                }

                eventsClaimedThisCycle++;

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

            // Reset cycle counter after processing a batch
            cycleCount = 0;

        } catch (error) {
            console.error('Relay loop error:', error.message);
            // Don't crash the entire relay; sleep and retry
            cycleCount = 0;
        }

        // Sleep before next poll cycle
        await new Promise(resolve => setTimeout(resolve, POLL_INTERVAL_MS));
    }
}

// Start the relay process
const shutdown = async () => {
    console.log('Shutting down Outbox Relay...');
    try {
        await notificationQueue.close();
        console.log('BullMQ queue connection closed');
    } catch (err) {
        console.error('Error closing BullMQ queue:', err.message);
    }
    isShuttingDown = true;
    process.exit(0);
};

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

isShuttingDown = false;

startRelay().then(() => {
    // If startRelay throws (e.g., DB connection error), process exits
    // This is expected — the process manager (systemd, PM2, etc.) will restart it
}).catch(startError => {
    console.error('Fatal error starting Outbox Relay:', startError.message);
    shutdown().then(() => process.exit(1));
});

export{ startRelay, reclaimStaleClaims, fetchAvailableEventsRaw, claimEvent, pushJobToBullMQ };