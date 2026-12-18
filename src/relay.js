import 'dotenv/config';
import { startRelay, stopRelay } from './relays/outbox.relay.js';

let shuttingDown = false;

async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Relay shutting down (${signal})`);
    await stopRelay();
    process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

startRelay().catch((error) => {
    console.error('Relay failed to start:', error.message);
    process.exit(1);
});
