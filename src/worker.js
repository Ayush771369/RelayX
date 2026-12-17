import 'dotenv/config';
import { startWorker, stopWorker } from './workers/notification.worker.js';

let shuttingDown = false;

async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Worker shutting down (${signal})`);
    await stopWorker();
    process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

startWorker().catch((error) => {
    console.error('Worker failed to start:', error.message);
    process.exit(1);
});
