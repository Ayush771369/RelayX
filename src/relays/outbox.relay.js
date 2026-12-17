import { prisma } from '../config/prisma.client.js';
import { Queue } from 'bullmq';

const LEASE_DURATION_MS = 10 * 60 * 1000;
const POLL_INTERVAL_MS = 3000;
const MAX_EVENTS_PER_CYCLE = 10;
const NOTIFICATION_QUEUE_NAME = 'notification-queue';
const MAX_ATTEMPTS = 3;
const BACKOFF_DELAY_MS = 2000;

let notificationQueue;
let relayTimer;
let relayRunning = false;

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
    await reclaimStaleClaims();
    const available = await fetchAvailableEventsRaw();
    let claimedCount = 0;

    for (const event of available) {
        if (claimedCount >= MAX_EVENTS_PER_CYCLE) break;
        const claimed = await claimEvent(event.id);
        if (!claimed) continue;

        claimedCount++;
        try {
            await publishClaimedEvent(claimed);
        } catch (error) {
            console.error(`Failed to publish outbox event ${claimed.id}:`, error.message);
            await prisma.outboxEvent.update({
                where: { id: claimed.id },
                data: { status: 'PENDING', claimed_at: null }
            });
        }
    }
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
