
import { performance } from 'node:perf_hooks';

const API_URL = process.env.API_URL || 'http://localhost:3000/api/notifications';
const API_KEY = process.env.API_KEY;

const COUNT = Number(process.env.COUNT || 10);
const RATE = Number(process.env.RATE || 2); // requests per second

if (!API_KEY) {
    throw new Error('Missing API_KEY environment variable');
}

if (!Number.isInteger(COUNT) || COUNT <= 0 ||
    !Number.isFinite(RATE) || RATE <= 0) {
    throw new Error('COUNT and RATE must be positive numbers');
}

const results = [];

const sleep = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms));

const percentile = (values, p) => {
    if (values.length === 0) return 0;

    const sorted = [...values].sort((a, b) => a - b);
    const index = Math.ceil((p / 100) * sorted.length) - 1;

    return sorted[Math.max(0, index)];
};

async function sendNotification(index) {
    const payload = {
        type: 'EMAIL',
        payload: {
            to: `loadtest-${index}@example.com`,
            subject: `NotifyX Load Test #${index}`,
            body: `This is load test notification ${index}.`,
        },
    };

    const start = performance.now();

    try {
        const response = await fetch(API_URL, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-api-key': API_KEY,
            },
            body: JSON.stringify(payload),
        });

        const latency = performance.now() - start;

        results.push({
            index,
            status: response.status,
            latency,
            success: response.status === 201,
        });

        if (!response.ok) {
            const body = await response.text();
            console.error(`Request ${index} failed: HTTP ${response.status}`, body);
        }
    } catch (error) {
        results.push({
            index,
            status: 'NETWORK_ERROR',
            latency: performance.now() - start,
            success: false,
        });

        console.error(`Request ${index} error:`, error.message);
    }
}

async function runLoadTest() {
    console.log('\nNotifyX EMAIL Load Test');
    console.log(`Endpoint: ${API_URL}`);
    console.log(`Requests: ${COUNT}`);
    console.log(`Rate: ${RATE} requests/second\n`);

    const testStart = performance.now();
    const interval = 1000 / RATE;

    // Schedule requests at a fixed arrival rate.
    const requests = [];

    for (let i = 0; i < COUNT; i++) {
        const scheduledTime = testStart + i * interval;
        const delay = scheduledTime - performance.now();

        if (delay > 0) await sleep(delay);

        requests.push(sendNotification(i + 1));
    }

    await Promise.all(requests);

    const totalDuration = (performance.now() - testStart) / 1000;
    const latencies = results.map((r) => r.latency);
    const successful = results.filter((r) => r.success).length;
    const failed = results.length - successful;

    console.log('\n========== RESULTS ==========');
    console.log(`Attempted: ${results.length}`);
    console.log(`HTTP 201: ${successful}`);
    console.log(`Failed: ${failed}`);
    console.log(`Duration: ${totalDuration.toFixed(2)} seconds`);
    console.log(`Throughput: ${(results.length / totalDuration).toFixed(2)} requests/sec`);
    console.log(`Average latency: ${(latencies.reduce((a, b) => a + b, 0) / (latencies.length || 1)).toFixed(2)} ms`);
    console.log(`P50 latency: ${percentile(latencies, 50).toFixed(2)} ms`);
    console.log(`P95 latency: ${percentile(latencies, 95).toFixed(2)} ms`);
    console.log(`P99 latency: ${percentile(latencies, 99).toFixed(2)} ms`);
    console.log('=============================\n');
}

runLoadTest().catch((error) => {
    console.error('Load test failed:', error);
    process.exitCode = 1;
});
