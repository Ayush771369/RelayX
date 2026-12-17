import 'dotenv/config';
import { startRelay, stopRelay } from '../src/relays/outbox.relay.js';

process.on('SIGTERM', async () => {
    await stopRelay();
    process.exit(0);
});

await startRelay();
