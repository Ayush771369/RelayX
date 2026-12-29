import { prisma } from '../config/prisma.client.js';
import { Queue } from 'bullmq';

const LEASE_DURATION_MS = 10 * 60 * 1000;
const POLL_INTERVAL_MS = 250;
const MAX_EVENTS_PER_CYCLE = 10;
const RELAY_PUBLICATION_CONCURRENCY = 3;
const NOTIFICATION_QUEUE_NAME = 'notification-queue';
const MAX_ATTEMPTS = 3;
const BACKOFF_DELAY_MS = 2000;

let notificationQueue;
let relayTimer;
let relayRunning = false;

function nowMs() {
    return Date.now();
}

function logCycleSummary(summary) {
    console.log(JSON.stringify({ type: 'relay_cycle', ...summary }));
}

async function runWithConcurrency(tasks, concurrency) {
    const results = [];
    const executing = [];
    for (const task of tasks) {
        const promise = task().then(result => {
            results.push({ success: true, value: result });
            executing.splice(executing.indexOf(promise), 1);
            return result;
        }).catch(error => {
            results.push({ success: false, error });
            executing.splice(executing.indexOf(promise), 1);
            throw error;
        });
        executing.push(promise);
        if (executing.length >= concurrency) {
            await Promise.race(executing);
        }
    }
    await Promise.allSettled(executing);
    return results;
}

function getQueue() {
    if (!notificationQueue) {
        notificationQueue = new Queue(NOTIFICATION_QUEUE_NAME, {
            connection: { url: process.env.REDIS_URL }
        });
    }
    return notificationQueue;
}

export async function reclaimStaleClaims() {
    const staleBefore = new Date(Date.now() - LEASE_DURATION_MS);
    const stale = await prisma.outboxEvent.updateMany({
        where: {
            status: 'CLAIMED',
            claimed_at: { lt: staleBefore }
        },
        data: {
            status: 'PENDING',
            claimed_at: null
        }
    });
    if (stale.count > 0) {
        console.log(`Revoked ${stale.count} stale outbox claims`);
    }
    return stale.count;
}

export async function fetchAvailableEventsRaw() {
    return prisma.$queryRaw`
        SELECT * FROM "OutboxEvent"
        WHERE "status"::text = 'PENDING'
        ORDER BY "created_at" ASC
        LIMIT 50
    `;
}

export async function claimEvent(outboxEventId) {
    const staleBefore = new Date(Date.now() - LEASE_DURATION_MS);
    const claimed = await prisma.$queryRaw`
        UPDATE "OutboxEvent"
        SET "status" = 'CLAIMED', "claimed_at" = NOW()
        WHERE "id" = ${outboxEventId}
          AND "status"::text = 'PENDING'
          AND ("claimed_at" IS NULL OR "claimed_at" < ${staleBefore})
        RETURNING *
    `;
    return claimed[0] ?? null;
}

/**
 * Claim up to `batchSize` pending outbox events in a single DB round trip.
 *
 * Uses a CTE with FOR UPDATE SKIP LOCKED to atomically lock and return the
 * oldest PENDING rows, then updates them to CLAIMED in the same statement.
 * Competing relays automatically skip already-locked rows, so no two relays
 * can claim the same event. The lease check (claimed_at freshness) is applied
 * inside the UPDATE so recently-claimed rows are not reclaimed.
 *
 * @param {number} batchSize - max number of events to claim
 * @returns {Promise<Array>} claimed outbox event rows
 */
export async function claimEventsBatch(batchSize) {
    const staleBefore = new Date(Date.now() - LEASE_DURATION_MS);
    const claimed = await prisma.$queryRaw`
        WITH to_claim AS (
            SELECT "id" FROM "OutboxEvent"
            WHERE "status"::text = 'PENDING'
            ORDER BY "created_at" ASC
            LIMIT ${batchSize}
            FOR UPDATE SKIP LOCKED
        )
        UPDATE "OutboxEvent"
        SET "status" = 'CLAIMED', "claimed_at" = NOW()
        WHERE "id" IN (SELECT "id" FROM to_claim)
          AND ("claimed_at" IS NULL OR "claimed_at" < ${staleBefore})
        RETURNING *
    `;
    return claimed;
}

export async function pushJobToBullMQ({ outboxEventId, entity_type, entity_id, event_type, payload }) {
    await getQueue().add('process-notification', {
        outboxEventId,
        entity_type,
        entity_id,
        event_type,
        payload
    }, {
        jobId: outboxEventId,
        attempts: MAX_ATTEMPTS,
        backoff: { type: 'exponential', delay: BACKOFF_DELAY_MS }
    });
}

async function publishClaimedEvent(claimed) {
    await pushJobToBullMQ({
        outboxEventId: claimed.id,
        entity_type: claimed.entity_type,
        entity_id: claimed.entity_id,
        event_type: claimed.event_type,
        payload: claimed.payload
    });
    await prisma.outboxEvent.update({
        where: { id: claimed.id },
        data: {
            status: 'PUBLISHED',
            claimed_at: null,
            published_at: new Date()
        }
    });
}

async function relayCycle() {
    const cycleStart = nowMs();

    const fetchStart = nowMs();
    await reclaimStaleClaims();
    const claimedEvents = await claimEventsBatch(MAX_EVENTS_PER_CYCLE);
    const fetchDurationMs = nowMs() - fetchStart;
    const candidatesFetched = claimedEvents.length;

    let claimedCount = claimedEvents.length;
    const claimDurations = claimedEvents.map(() => 0);

    const bullmqDurations = [];
    const publishedUpdateDurations = [];
    let successes = 0;
    let failures = 0;

    async function processClaimedEvent(claimed) {
        const bullmqStart = nowMs();
        await pushJobToBullMQ({
            outboxEventId: claimed.id,
            entity_type: claimed.entity_type,
            entity_id: claimed.entity_id,
            event_type: claimed.event_type,
            payload: claimed.payload
        });
        const bullmqDurationMs = nowMs() - bullmqStart;
        bullmqDurations.push(bullmqDurationMs);

        const publishedStart = nowMs();
        await prisma.outboxEvent.update({
            where: { id: claimed.id },
            data: {
                status: 'PUBLISHED',
                claimed_at: null,
                published_at: new Date()
            }
        });
        const publishedDurationMs = nowMs() - publishedStart;
        publishedUpdateDurations.push(publishedDurationMs);
    }

    if (claimedEvents.length > 0) {
        const tasks = claimedEvents.map(claimed => async () => {
            try {
                await processClaimedEvent(claimed);
                successes++;
            } catch (error) {
                console.error(`Failed to publish outbox event ${claimed.id}:`, error.message);
                await prisma.outboxEvent.update({
                    where: { id: claimed.id },
                    data: { status: 'PENDING', claimed_at: null }
                });
                failures++;
                throw error;
            }
        });

        await runWithConcurrency(tasks, RELAY_PUBLICATION_CONCURRENCY);
    }

    const totalCycleDurationMs = nowMs() - cycleStart;

    const avgClaimMs = claimDurations.length ? (claimDurations.reduce((a, b) => a + b, 0) / claimDurations.length) : 0;
    const maxClaimMs = claimDurations.length ? Math.max(...claimDurations) : 0;
    const avgBullmqMs = bullmqDurations.length ? (bullmqDurations.reduce((a, b) => a + b, 0) / bullmqDurations.length) : 0;
    const maxBullmqMs = bullmqDurations.length ? Math.max(...bullmqDurations) : 0;
    const avgPublishedMs = publishedUpdateDurations.length ? (publishedUpdateDurations.reduce((a, b) => a + b, 0) / publishedUpdateDurations.length) : 0;
    const maxPublishedMs = publishedUpdateDurations.length ? Math.max(...publishedUpdateDurations) : 0;

    logCycleSummary({
        fetchDurationMs,
        candidatesFetched,
        claimedCount,
        avgClaimMs: Math.round(avgClaimMs),
        maxClaimMs,
        avgBullmqMs: Math.round(avgBullmqMs),
        maxBullmqMs,
        avgPublishedMs: Math.round(avgPublishedMs),
        maxPublishedMs,
        totalCycleDurationMs,
        successes,
        failures
    });
}

export async function startRelay() {
    if (relayRunning) return;
    relayRunning = true;
    console.log('Outbox relay started');

    const run = async () => {
        if (!relayRunning) return;
        try {
            await relayCycle();
        } catch (error) {
            console.error('Outbox relay cycle failed:', error.message);
        }
        relayTimer = setTimeout(run, POLL_INTERVAL_MS);
    };

    await reclaimStaleClaims();
    relayTimer = setTimeout(run, 0);
}

export async function stopRelay() {
    relayRunning = false;
    if (relayTimer) clearTimeout(relayTimer);
    if (notificationQueue) await notificationQueue.close();
    notificationQueue = undefined;
}
