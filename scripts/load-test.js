// scripts/load-test.js
// Load/latency test for POST /api/notifications (API ingestion path).
//
// Measures end-to-end HTTP ingestion latency (time to response) under a
// controlled arrival rate, reporting P50/P95/P99 and per-status-code counts.
//
// Two modes:
//
//   Paced mode (--rps): dispatches one request every 1000/rps ms on a timer,
//   so arrival is steady regardless of how long each request takes. One request
//   in flight at a time. Use this for realistic end-to-end tests.
//
//   Burst mode (positional / --concurrency): fires up to --concurrency
//   requests at once, as fast as the server responds. Original behaviour.
//
// Usage:
//   # Paced: 3000 requests at 1.67 req/s (~30 min)
//   API_KEY=sk_live_<64 hex> node scripts/load-test.js --rps 1.67 --total 3000
//
//   # Paced with custom URL and timeout
//   API_KEY=sk_live_<64 hex> node scripts/load-test.js --url http://localhost:8000/api/notifications --rps 1.67 --total 3000 --timeout 10000
//
//   # Burst (legacy positional): 50 concurrent, 500 total
//   API_KEY=sk_live_<64 hex> node scripts/load-test.js http://localhost:8000/api/notifications 50 500
//
//   # Burst (flags): same as above
//   API_KEY=sk_live_<64 hex> node scripts/load-test.js --concurrency 50 --total 500
//
// Exit code: 0 if zero 429/5xx/network errors, 1 otherwise (CI-friendly gate).

import http from 'http';

const DEFAULT_URL = 'http://localhost:8000/api/notifications';
const DEFAULT_CONCURRENCY = 50;
const DEFAULT_TOTAL = 500;
const DEFAULT_TIMEOUT_MS = 10000;
const PROGRESS_EVERY = 100;

// ---------- CLI parsing (flags with optional legacy positional fallback) ----------

const args = process.argv.slice(2);

let url = DEFAULT_URL;
let rps = null; // null => burst mode
let concurrency = DEFAULT_CONCURRENCY;
let total = DEFAULT_TOTAL;
let timeoutMs = DEFAULT_TIMEOUT_MS;

// Legacy positional: [URL] [CONCURRENCY] [TOTAL]
let positional = 0;

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--url') {
    url = args[++i];
  } else if (a.startsWith('--url=')) {
    url = a.slice(6);
  } else if (a === '--rps') {
    rps = Number(args[++i]);
  } else if (a.startsWith('--rps=')) {
    rps = Number(a.slice(6));
  } else if (a === '--concurrency') {
    concurrency = Number(args[++i]);
  } else if (a.startsWith('--concurrency=')) {
    concurrency = Number(a.slice(14));
  } else if (a === '--total') {
    total = Number(args[++i]);
  } else if (a.startsWith('--total=')) {
    total = Number(a.slice(8));
  } else if (a === '--timeout') {
    timeoutMs = Number(args[++i]);
  } else if (a.startsWith('--timeout=')) {
    timeoutMs = Number(a.slice(10));
  } else if (!a.startsWith('--') && positional === 0) {
    url = a;
    positional++;
  } else if (!a.startsWith('--') && positional === 1) {
    concurrency = Number(a);
    positional++;
  } else if (!a.startsWith('--') && positional === 2) {
    total = Number(a);
    positional++;
  }
}

const API_KEY = process.env.API_KEY;
if (!API_KEY) {
  console.error('ERROR: set API_KEY=sk_live_<64 hex> in the environment');
  process.exit(2);
}

if (!url) {
  console.error('ERROR: --url is required (or pass URL as first positional arg)');
  process.exit(2);
}

if (total < 1) {
  console.error('ERROR: --total must be >= 1');
  process.exit(2);
}

const paced = rps && rps > 0;
const intervalMs = paced ? 1000 / rps : 0;
const estMinutes = paced ? total / rps / 60 : 0;

const payload = JSON.stringify({
  type: 'EMAIL',
  payload: { to: 'loadtest@example.com', subject: 'Load test', body: 'hello' }
});

const urlMatch = url.match(/^(?:https?:\/\/)?([^:/]+)(?::(\d+))?(?:\/[^?]*)?$/);
const hostname = urlMatch ? urlMatch[1] : 'localhost';
const port = urlMatch && urlMatch[2] ? Number(urlMatch[2]) : 8000;
const pathname = new URL(url, 'http://placeholder').pathname || '/api/notifications';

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

// ---------- shared state ----------

let completed = 0;
let sent = 0;
let inFlight = 0;
let done = false;
let started = 0;
const latencies = [];
const statusCounts = {}; // status code (or 'NETWORK_ERROR') -> count
let networkErrors = 0;
let consecutiveErrors = 0;   // consecutive 5xx responses
const MAX_CONSECUTIVE_ERRORS = 10;
let firstErrorBody = '';     // body of the first 5xx, printed on abort

const startWall = Date.now();

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, Math.min(idx, sorted.length - 1))];
}

function statusKey(res) {
  return res && typeof res === 'object' && 'statusCode' in res ? String(res.statusCode) : String(res);
}

function record({ status, ms, body }) {
  completed++;
  latencies.push(ms);
  const key = statusKey({ statusCode: status });
  statusCounts[key] = (statusCounts[key] || 0) + 1;
  if (key === 'NETWORK_ERROR') networkErrors++;

  const num = Number(key);
  const isServerError = !isNaN(num) && num >= 500;
  if (isServerError) {
    consecutiveErrors++;
    if (!firstErrorBody && body) firstErrorBody = body.slice(0, 500);
    if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
      done = true;
      console.error(
        `\n[fail-fast] Aborted after ${MAX_CONSECUTIVE_ERRORS} consecutive 5xx responses. ` +
        `First error body: ${firstErrorBody || '(none)'}`
      );
      report();
      return;
    }
  } else {
    consecutiveErrors = 0;
  }
}

function logProgress(tag) {
  const sorted = latencies.slice().sort((a, b) => a - b);
  const p95 = percentile(sorted, 95);
  const elapsedMs = Date.now() - startWall;
  const rate = completed / (elapsedMs / 1000);
  const parts = [];
  for (const [code, count] of Object.entries(statusCounts)) {
    parts.push(`${code}:${count}`);
  }
  console.log(
    `[progress] ${tag} completed=${completed}/${total} ` +
    `elapsed=${(elapsedMs / 1000).toFixed(1)}s rate=${rate.toFixed(2)} req/s ` +
    `p95=${p95.toFixed(2)} ms [${parts.join(' ')}]`
  );
}

// ---------- request ----------

function sendOne() {
  if (done) return;
  const start = process.hrtime.bigint();
  const req = http.request(reqOptions, (res) => {
    let body = '';
    res.on('data', (chunk) => { body += chunk; });
    res.on('end', () => {
      const end = process.hrtime.bigint();
      const ms = Number(end - start) / 1e6;
      record({ status: res.statusCode, ms, body });
      inFlight--;
      if (res.statusCode !== 201 && process.env.DEBUG) {
        console.log(`  non-201: ${res.statusCode} ${body.slice(0, 200)}`);
      }
      pumpOrSchedule();
    });
  });
  req.on('error', () => {
    const end = process.hrtime.bigint();
    const ms = Number(end - start) / 1e6;
    record({ status: 'NETWORK_ERROR', ms });
    inFlight--;
    pumpOrSchedule();
  });
  req.on('timeout', () => {
    req.destroy(new Error('request timeout'));
  });
  req.setTimeout(timeoutMs);
  req.write(payload);
  req.end();
  inFlight++;
}

// ---------- burst mode (concurrency-based) ----------

function pumpBurst() {
  if (done) return;
  while (started < total && inFlight < concurrency) {
    started++;
    sendOne();
  }
  if (completed >= total) {
    done = true;
    report();
  }
}

// ---------- paced mode (steady arrival) ----------

async function runPaced() {
  for (let i = 0; i < total; i++) {
    if (done) break;
    sendOne();
    sent++;
    if (sent % PROGRESS_EVERY === 0) {
      logProgress(`sent=${sent}`);
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  if (!done) {
    done = true;
    report();
  }
}

// ---------- completion / reporting ----------

function pumpOrSchedule() {
  if (paced) return; // runPaced owns scheduling; completion handler does nothing here
  if (completed % PROGRESS_EVERY === 0 && completed > 0) {
    logProgress(`started=${started}`);
  }
  pumpBurst();
}

function report() {
  const sorted = latencies.slice().sort((a, b) => a - b);
  const count = latencies.length;
  const p50 = percentile(sorted, 50);
  const p95 = percentile(sorted, 95);
  const p99 = percentile(sorted, 99);
  const max = sorted[count - 1] || 0;
  const avg = count ? (latencies.reduce((a, b) => a + b, 0) / count) : 0;
  const elapsedMs = Date.now() - startWall;

  const errTotal = (statusCounts['429'] || 0) + (statusCounts['5xx'] || 0) + networkErrors;
  // bucket any 5xx code under '5xx' for the gate check
  const fiveXX = Object.entries(statusCounts).reduce((sum, [code, c]) => sum + (code.startsWith('5') ? c : 0), 0);
  const badTotal = (statusCounts['429'] || 0) + fiveXX + networkErrors;

  console.log('\nLoad test results — POST ' + pathname);
  console.log('--------------------------------------------');
  console.log(`Mode:          ${paced ? `paced @ ${rps} req/s` : `burst concurrency=${concurrency}`}`);
  console.log(`URL:           ${url}`);
  console.log(`Total:         ${total}`);
  console.log(`Completed:     ${completed}`);
  console.log(`Elapsed:       ${(elapsedMs / 1000).toFixed(2)}s`);
  console.log(`Network errors:${networkErrors}`);
  console.log(`Status counts:`);
  const codes = Object.keys(statusCounts).sort((a, b) => {
    const na = Number(a), nb = Number(b);
    if (!isNaN(na) && !isNaN(nb)) return na - nb;
    return a.localeCompare(b);
  });
  for (const code of codes) {
    console.log(`               ${code}: ${statusCounts[code]}`);
  }
  console.log(`Avg latency:   ${avg.toFixed(2)} ms`);
  console.log(`P50 latency:   ${p50.toFixed(2)} ms`);
  console.log(`P95 latency:   ${p95.toFixed(2)} ms`);
  console.log(`P99 latency:   ${p99.toFixed(2)} ms`);
  console.log(`Max latency:   ${max.toFixed(2)} ms`);
  console.log(`Bad responses  (429 + 5xx + network): ${badTotal}`);
  console.log(`Overall:       ${badTotal === 0 ? 'PASS' : 'FAIL'}`);
  console.log('--------------------------------------------\n');

  process.exit(badTotal === 0 ? 0 : 1);
}

console.log(
  `Starting load test: ${total} request${total !== 1 ? 's' : ''} at ${
    paced ? rps + ' req/s (~' + estMinutes.toFixed(1) + 'm)' : concurrency + ' concurrent'
  }...`
);

// Kick off
if (paced) {
  runPaced();
} else {
  pumpBurst();
}
