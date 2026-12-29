// scripts/load-test.js
// Load/latency test for POST /api/notifications (API ingestion path).
//
// Measures end-to-end HTTP ingestion latency (time to 201 response) under
// controlled concurrency, reporting P50/P95/P99. No provider calls, Redis
// rate-limiting, or DB writes are skipped — this exercises the real sync path.
//
// Usage:
//   API_KEY=sk_live_<64 hex> node scripts/load-test.js [URL] [CONCURRENCY] [TOTAL]
//
// Example:
//   API_KEY=sk_live_abc... node scripts/load-test.js http://localhost:8000/api/notifications 50 500
//
// Exit code: 0 if P95 < 150ms, 1 otherwise (CI-friendly gate).

import http from 'http';

const URL = process.argv[2] || 'http://localhost:8000/api/notifications';
const CONCURRENCY = Number(process.argv[3] || 50);
const TOTAL = Number(process.argv[4] || 500);
const P95_TARGET_MS = 150;

const API_KEY = process.env.API_KEY;
if (!API_KEY) {
  console.error('ERROR: set API_KEY=sk_live_<64 hex> in the environment');
  process.exit(2);
}

const payload = JSON.stringify({
  type: 'EMAIL',
  payload: { to: 'loadtest@example.com', subject: 'Load test', body: 'hello' }
});

const urlMatch = URL.match(/^(?:https?:\/\/)?([^:/]+)(?::(\d+))?(?:\/[^?]*)?$/);
const hostname = urlMatch ? urlMatch[1] : 'localhost';
const port = urlMatch && urlMatch[2] ? Number(urlMatch[2]) : 8000;
const pathname = '/api/notifications';
const reqOptions = {
  hostname,
  port,
  path: pathname,
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'x-api-key': API_KEY,
    'Content-Length': Buffer.byteLength(payload),
  },
};

let completed = 0;
let failures = 0;
const latencies = [];
let done = false;
let started = 0;
let inFlight = 0;

function percentile(sorted, p) {
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, Math.min(idx, sorted.length - 1))];
}

function sendOne() {
  const start = process.hrtime.bigint();
  const req = http.request(reqOptions, (res) => {
    const end = process.hrtime.bigint();
    const ms = Number(end - start) / 1e6;
    let body = '';
    res.on('data', (chunk) => { body += chunk; });
    res.on('end', () => {
      completed++;
      inFlight--;
      if (res.statusCode === 201) {
        latencies.push(ms);
      } else {
        failures++;
        if (process.env.DEBUG) {
          console.log(`  non-201: ${res.statusCode} ${body.slice(0, 200)}`);
        }
      }
      pump();
    });
  });
  req.on('error', () => {
    completed++;
    inFlight--;
    failures++;
    pump();
  });
  req.write(payload);
  req.end();
}

function pump() {
  if (done) return;
  while (started < TOTAL && inFlight < CONCURRENCY) {
    started++;
    inFlight++;
    sendOne();
  }
  if (completed >= TOTAL) {
    done = true;
    report();
  }
}

function report() {
  latencies.sort((a, b) => a - b);
  const count = latencies.length;
  const p50 = percentile(latencies, 50);
  const p95 = percentile(latencies, 95);
  const p99 = percentile(latencies, 99);
  const max = latencies[count - 1] || 0;
  const avg = count ? (latencies.reduce((a, b) => a + b, 0) / count) : 0;

  console.log('\nLoad test results — POST /api/notifications');
  console.log('--------------------------------------------');
  console.log(`URL:           ${URL}`);
  console.log(`Concurrency:   ${CONCURRENCY}`);
  console.log(`Total:         ${TOTAL}`);
  console.log(`Completed:     ${completed}`);
  console.log(`Failures:      ${failures}`);
  console.log(`Avg latency:   ${avg.toFixed(2)} ms`);
  console.log(`P50 latency:   ${p50.toFixed(2)} ms`);
  console.log(`P95 latency:   ${p95.toFixed(2)} ms`);
  console.log(`P99 latency:   ${p99.toFixed(2)} ms`);
  console.log(`Max latency:   ${max.toFixed(2)} ms`);
  console.log(`P95 target:    ${P95_TARGET_MS} ms`);
  console.log(`P95 status:    ${p95 < P95_TARGET_MS ? 'PASS' : 'FAIL'}`);
  console.log('--------------------------------------------\n');

  process.exit(p95 < P95_TARGET_MS ? 0 : 1);
}

pump();
