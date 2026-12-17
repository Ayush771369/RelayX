import 'dotenv/config';
import { startWorker, stopWorker } from '../src/workers/notification.worker.js';

process.on('SIGTERM', async () => {
    await stopWorker();
    process.exit(0);
});

await startWorker();
