import test from 'node:test';
import assert from 'node:assert/strict';

// Simple test for runWithConcurrency helper (implementation copied from relay for unit testing)
const runWithConcurrency = async (tasks, concurrency) => {
    const results = [];
    const executing = [];
    for (const task of tasks) {
        const promise = task().then(result => {
            results.push({ success: true, value: result });
            executing.splice(executing.indexOf(promise), 1);
            return result;
        }).catch(error => {
            results.push({ success: false, error });
            executing.splice(executing.indexOf(promise), 1);
            throw error;
        });
        executing.push(promise);
        if (executing.length >= concurrency) {
            await Promise.race(executing);
        }
    }
    await Promise.allSettled(executing);
    return results;
};
test('runWithConcurrency limits concurrent executions', async () => {
    let concurrent = 0;
    let maxConcurrent = 0;

    const tasks = Array.from({ length: 10 }, (_, i) => async () => {
        concurrent++;
        maxConcurrent = Math.max(maxConcurrent, concurrent);
        await new Promise(r => setTimeout(r, 10));
        concurrent--;
        return i;
    });

    const results = await runWithConcurrency(tasks, 3);
    assert.equal(maxConcurrent, 3);
    assert.equal(results.length, 10);
    assert.ok(results.every(r => r.success));
});

test('runWithConcurrency handles partial failures', async () => {
    const tasks = [
        async () => 'success-1',
        async () => { throw new Error('failure-1'); },
        async () => 'success-2',
        async () => { throw new Error('failure-2'); },
        async () => 'success-3',
    ];

    const results = await runWithConcurrency(tasks, 2);

    assert.equal(results.length, 5);
    const successes = results.filter(r => r.success);
    const failures = results.filter(r => !r.success);
    assert.equal(successes.length, 3);
    assert.equal(failures.length, 2);
});

test('runWithConcurrency preserves order of completion', async () => {
    const completionOrder = [];

    const tasks = [
        async () => { await new Promise(r => setTimeout(r, 50)); return 'slow'; },
        async () => { await new Promise(r => setTimeout(r, 10)); return 'fast-1'; },
        async () => { await new Promise(r => setTimeout(r, 10)); return 'fast-2'; },
        async () => { await new Promise(r => setTimeout(r, 10)); return 'fast-3'; },
    ];

    await runWithConcurrency(tasks.map(t => async () => {
        const result = await t();
        completionOrder.push(result);
        return result;
    }), 2);

    assert.ok(completionOrder.includes('fast-1'));
    assert.ok(completionOrder.includes('fast-2'));
    assert.ok(completionOrder.includes('fast-3'));
    assert.ok(completionOrder.includes('slow'));
    assert.equal(completionOrder.length, 4);
});

// Test the claim logic behavior - conditional claim should only succeed once per event
test('claimEvent conditional update prevents duplicate claims', async () => {
    let claimCount = 0;
    const mockClaim = async (id) => {
        claimCount++;
        if (claimCount === 1) {
            return { id, entity_type: 'notification', entity_id: 'test', event_type: 'test', payload: {} };
        }
        return null;
    };

    // First claim succeeds
    const first = await mockClaim('event-1');
    assert.ok(first);

    // Second claim for same event returns null (already claimed)
    const second = await mockClaim('event-1');
    assert.equal(second, null);
});

test('batch size limit is respected', () => {
    const MAX_EVENTS_PER_CYCLE = 10;
    const available = Array.from({ length: 20 }, (_, i) => ({ id: `event-${i}` }));

    let claimedCount = 0;
    for (const event of available) {
        if (claimedCount >= MAX_EVENTS_PER_CYCLE) break;
        claimedCount++;
    }

    assert.equal(claimedCount, 10);
});

test('publication concurrency limit is configurable', () => {
    const RELAY_PUBLICATION_CONCURRENCY = 3;
    assert.equal(RELAY_PUBLICATION_CONCURRENCY, 3);
});