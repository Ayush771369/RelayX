import { Queue } from 'bullmq';

const delayMs = Number(process.env.NOTIFYX_RELAY_POST_ADD_DELAY_MS || 0);
const originalAdd = Queue.prototype.add;

Queue.prototype.add = async function (...args) {
    const result = await originalAdd.apply(this, args);
    if (process.env.NOTIFYX_RELAY_CRASH_AFTER_ADD === '1') {
        console.log(`CONTROLLED: Queue.add succeeded; delaying PUBLISHED update ${delayMs}ms`);
        await new Promise(resolve => setTimeout(resolve, delayMs));
    }
    return result;
};
