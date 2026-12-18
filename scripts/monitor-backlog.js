
import { prisma } from '../src/config/prisma.client.js';

const INTERVAL_MS = 10_000;

async function monitor() {
    try {
        const counts = await prisma.notification.groupBy({
            by: ['status'],
            _count: {
                _all: true,
            },
        });

        const snapshot = Object.fromEntries(
            counts.map((item) => [
                item.status,
                item._count._all,
            ])
        );

        const statuses = [
            'PENDING',
            'PROCESSING',
            'SENT',
            'FAILED',
            'DELIVERY_UNKNOWN',
        ];

        const timestamp = new Date().toLocaleTimeString();

        console.log(
            `[${timestamp}]`,
            Object.fromEntries(
                statuses.map((status) => [
                    status,
                    snapshot[status] ?? 0,
                ])
            )
        );
    } catch (error) {
        console.error('Monitoring error:', error.message);
    }
}

console.log('NotifyX backlog monitor started...');
await monitor();

const interval = setInterval(monitor, INTERVAL_MS);

process.on('SIGINT', async () => {
    clearInterval(interval);
    await prisma.$disconnect();
    console.log('\nMonitor stopped.');
    process.exit(0);
});
