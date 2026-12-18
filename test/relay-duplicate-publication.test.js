import test from 'node:test';
import assert from 'node:assert/strict';
import { Queue } from 'bullmq';

const isolatedRedisUrl = process.env.NOTIFYX_REDIS_TEST_URL;

test('deterministic outbox job id deduplicates concurrent waiting publication', { skip: !isolatedRedisUrl }, async () => {
    const queue = new Queue('notifyx-relay-dedup-test', { connection: { url: isolatedRedisUrl } });
    await queue.obliterate({ force: true });
    const jobId = 'outbox-deterministic-test';
    const first = await queue.add('process-notification', { publication: 1 }, { jobId });
    const duplicate = await queue.add('process-notification', { publication: 2 }, { jobId });

    assert.equal(first.id, jobId);
    assert.equal(duplicate.id, jobId);
    assert.deepEqual(first.data, { publication: 1 });
    assert.deepEqual(duplicate.data, { publication: 2 });
    assert.equal(await queue.getJobCountByTypes('waiting', 'active', 'delayed'), 1);
    await queue.obliterate({ force: true });
    await queue.close();
});

test('same deterministic job id can be added again after remove-on-complete', { skip: !isolatedRedisUrl }, async () => {
    const queue = new Queue('notifyx-relay-readd-test', { connection: { url: isolatedRedisUrl } });
    await queue.obliterate({ force: true });
    const jobId = 'outbox-readd-test';
    const first = await queue.add('process-notification', { publication: 1 }, { jobId, removeOnComplete: true });
    await first.remove();
    const readded = await queue.add('process-notification', { publication: 2 }, { jobId, removeOnComplete: true });

    assert.equal(readded.id, jobId);
    assert.deepEqual(readded.data, { publication: 2 });
    await queue.obliterate({ force: true });
    await queue.close();
});
