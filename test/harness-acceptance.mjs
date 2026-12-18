import { createHarness } from './process-crash-harness.mjs';
import { Queue, Worker } from 'bullmq';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const testRunId = process.env.TEST_RUN_ID || `acceptance-${Date.now()}`;
const redisUrl = process.env.NOTIFYX_TEST_REDIS_URL;
const databaseUrl = process.env.NOTIFYX_TEST_DATABASE_URL;
const queueName = `notifyx-harness-${testRunId}`;
const providerLog = resolve(process.env.MOCK_PROVIDER_REQUEST_LOG || `.notifyx-test-logs/${testRunId}-provider.ndjson`);
const processLog = resolve(process.env.NOTIFYX_TEST_LOG_DIR || '.notifyx-test-logs', `${testRunId}-process.ndjson`);

function assert(condition, message) {
    if (!condition) throw new Error(message);
}

async function health(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`health ${response.status}`);
    return response.json();
}

async function providerRequest(url, body) {
    const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
    });
    if (!response.ok) throw new Error(`provider ${response.status}`);
    return response.json();
}

async function main() {
    if (!redisUrl || !databaseUrl) throw new Error('isolated test URLs required');
    const harness = createHarness({ testRunId, redisUrl, databaseUrl, processLog });
    let provider;
    let worker;
    let replacement;
    try {
        provider = await harness.start({
            role: 'provider',
            script: './test/durable-provider-mock.mjs',
            env: {
                TEST_RUN_ID: testRunId,
                MOCK_PROVIDER_REQUEST_LOG: providerLog,
                MOCK_PROVIDER_PORT: process.env.MOCK_PROVIDER_PORT || '3192'
            }
        });
        await new Promise(resolve => setTimeout(resolve, 500));
        const providerHealth = await health(`http://127.0.0.1:${process.env.MOCK_PROVIDER_PORT || 3192}/health`);
        harness.event('provider', provider.pid, process.pid, 'health_verified', providerHealth);

        const queue = new Queue(queueName, { connection: { url: redisUrl } });
        const preflight = {
            waiting: await queue.getWaitingCount(),
            active: await queue.getActiveCount(),
            delayed: await queue.getDelayedCount(),
            completed: await queue.getCompletedCount(),
            failed: await queue.getFailedCount(),
            workers: await queue.getWorkersCount()
        };
        assert(preflight.workers === 0, `unexpected workers before start: ${preflight.workers}`);
        harness.event('harness', process.pid, process.ppid, 'queue_preflight', { queueName, ...preflight, limitation: 'BullMQ queue metadata does not prove OS-level consumer exclusivity' });
        worker = await harness.start({
            role: 'worker',
            script: './test/harness-worker-entry.mjs',
            env: { TEST_RUN_ID: testRunId, NOTIFICATION_QUEUE_NAME: queueName }
        });
        await new Promise(resolve => setTimeout(resolve, 1000));
        assert(await queue.getWorkersCount() === 1, 'expected exactly one worker registration');

        const controlledRequest = await providerRequest(`http://127.0.0.1:${process.env.MOCK_PROVIDER_PORT || 3192}/send`, {
            notificationId: 'harness-notification',
            requestIdentity: 'harness-request-key'
        });
        assert(controlledRequest.outcome === 'DEFINITIVE_SUCCESS', 'provider did not return success');

        const before = existsSync(providerLog) ? readFileSync(providerLog, 'utf8').trim().split(/\r?\n/).filter(Boolean) : [];
        assert(before.length === 1, `expected one provider record, found ${before.length}`);

        await harness.terminate('worker', worker);
        assert(!harness.processExists(worker.pid), 'worker remains');
        await health(`http://127.0.0.1:${process.env.MOCK_PROVIDER_PORT || 3192}/health`);
        const afterWorkerLog = existsSync(providerLog) ? readFileSync(providerLog, 'utf8').trim().split(/\r?\n/).filter(Boolean) : [];
        assert(afterWorkerLog.length === 1, 'provider log changed after worker termination');
        const records = await (await fetch(`http://127.0.0.1:${process.env.MOCK_PROVIDER_PORT || 3192}/records`)).json();
        assert(records.counts['harness-request-key'].requestCount === 1, 'provider request count changed unexpectedly');

        replacement = await harness.start({
            role: 'replacement-worker',
            script: './test/harness-worker-entry.mjs',
            env: { TEST_RUN_ID: testRunId, NOTIFICATION_QUEUE_NAME: queueName }
        });
        assert(replacement.pid !== worker.pid, 'replacement reused original PID');
        await new Promise(resolve => setTimeout(resolve, 500));
        assert(await queue.getWorkersCount() === 1, 'expected exactly one replacement worker registration');
        const replacementPreflight = {
            waiting: await queue.getWaitingCount(),
            active: await queue.getActiveCount(),
            workers: await queue.getWorkersCount()
        };
        harness.event('harness', process.pid, process.ppid, 'replacement_queue_preflight', { queueName, ...replacementPreflight });

        await harness.terminate('replacement-worker', replacement);
        await harness.terminate('provider', provider);
        console.log(JSON.stringify({ testRunId, queueName, workerPid: worker.pid, replacementPid: replacement.pid, providerPid: provider.pid }));
        await queue.close();
    } catch (error) {
        harness.event('harness', process.pid, process.ppid, 'assertion_failed', { message: error.message });
        throw error;
    } finally {
        await harness.cleanup();
    }
}

main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
