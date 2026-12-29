// Generates a load-test API key, inserts it into Postgres (keyHash only),
// and prints the plaintext key for use with scripts/load-test.js
import crypto from 'crypto';
import { prisma } from '../src/config/prisma.client.js';

const PROJECT_ID = '7305768e-6259-4eff-8bf7-090edafe9172'; // Integration Test Project (ACTIVE)

const plaintext = 'sk_live_' + crypto.randomBytes(32).toString('hex');
const keyHash = crypto.createHash('sha256').update(plaintext).digest('hex');

await prisma.aPIKey.create({
  data: {
    Id: crypto.randomUUID(),
    key: null,
    keyHash,
    projectId: PROJECT_ID,
    status: 'ACTIVE',
  },
});

console.log('API_KEY=' + plaintext);
console.log('Project:', PROJECT_ID);

await prisma.$disconnect();
