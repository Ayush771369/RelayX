import http from 'node:http';
import { appendFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

const port = Number(process.env.MOCK_PROVIDER_PORT || 3192);
const logPath = resolve(process.env.MOCK_PROVIDER_REQUEST_LOG || '.notifyx-test-logs/provider.ndjson');
mkdirSync(resolve(logPath, '..'), { recursive: true });

const counts = new Map();
const server = http.createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/health') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok', pid: process.pid }));
        return;
    }
    if (req.method === 'GET' && req.url === '/records') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ counts: Object.fromEntries(counts) }));
        return;
    }
    if (req.method !== 'POST' || req.url !== '/send') {
        res.writeHead(404).end();
        return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const prior = counts.get(body.requestIdentity) || { requestCount: 0, sideEffectCount: 0 };
    const requestCount = prior.requestCount + 1;
    const sideEffectCount = prior.sideEffectCount + (prior.requestCount === 0 ? 1 : 0);
    counts.set(body.requestIdentity, { requestCount, sideEffectCount });
    appendFileSync(logPath, JSON.stringify({
        testRunId: process.env.TEST_RUN_ID,
        notificationId: body.notificationId,
        providerRequestKey: body.requestIdentity,
        requestTimestamp: new Date().toISOString(),
        uniqueRequestId: randomUUID(),
        requestCount,
        sideEffectCount,
        outcome: 'DEFINITIVE_SUCCESS'
    }) + '\n');

    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ outcome: 'DEFINITIVE_SUCCESS', providerRequestIdentity: body.requestIdentity }));
});

server.listen(port, '127.0.0.1', () => {
    console.log(`mock provider listening ${port}`);
});
