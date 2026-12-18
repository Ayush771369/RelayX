import { Queue } from 'bullmq';

const delayMs = Number(process.env.NOTIFYX_RELAY_QUEUE_ADD_DELAY_MS || 0);
const originalAdd = Queue.prototype.add;

Queue.prototype.add = async function (...args) {
    if (process.env.NOTIFYX_RELAY_CRASH_BEFORE_ADD === '1') {
        console.log(`CONTROLLED: Queue.add delayed ${delayMs}ms`);
        await new Promise(resolve => setTimeout(resolve, delayMs));
    }
    return originalAdd.apply(this, args);
};
