import { createHarness } from './process-crash-harness.mjs';

const testRunId = process.env.TEST_RUN_ID || `harness-${Date.now()}`;
const redisUrl = process.env.NOTIFYX_TEST_REDIS_URL;
const databaseUrl = process.env.NOTIFYX_TEST_DATABASE_URL;

if (!redisUrl || !databaseUrl) throw new Error('NOTIFYX_TEST_REDIS_URL and NOTIFYX_TEST_DATABASE_URL are required');

const harness = createHarness({ testRunId, redisUrl, databaseUrl });
const worker = await harness.start({
    role: 'worker',
    script: './test/harness-worker-entry.mjs',
    env: { TEST_RUN_ID: testRunId }
});

await new Promise(resolve => setTimeout(resolve, 1500));
if (worker.exitCode === null) {
    console.log(JSON.stringify({ testRunId, pid: worker.pid, status: 'running' }));
}

await harness.terminate(worker, 'worker');
if (!await harness.waitForExit(worker, 100)) throw new Error('worker did not exit');

const replacement = await harness.start({
    role: 'worker',
    script: './test/harness-worker-entry.mjs',
    env: { TEST_RUN_ID: testRunId }
});
if (replacement.pid === worker.pid) throw new Error('replacement worker reused PID');
console.log(JSON.stringify({ testRunId, originalPid: worker.pid, replacementPid: replacement.pid }));

await harness.cleanup();
