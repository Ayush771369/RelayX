import {prisma} from "./config/prisma.client.js";
import { ensureRedisConnected } from "./config/redis.js";

import dotenv from "dotenv";
dotenv.config();

import app from "./app.js";
import { logger } from "./utils/logger.js";

const PORT = process.env.PORT || 3000;

app.get('/health', (req, res) => {
  res.status(200).json({ status: 'OK', message: 'Server is healthy' });
});

app.get("/", (req, res) => {
    res.send("Notification backend is running 🚀");
});

app.get("/test-db", async (req, res) => {
    try {
        await prisma.$connect();

        res.json({
            success: true,
            message: "Database connected successfully 🚀"
        });

    } catch (error) {
        console.log(error);

        res.status(500).json({
            success: false,
            error: error.message
        });
    }
});

async function startServer() {
  await prisma.$connect();
  // Eagerly connect Redis at startup so the first request doesn't pay a
  // cold-start connection penalty on the rate-limit path.
  await ensureRedisConnected();
  const server = app.listen(PORT, () => {
    logger.info(`Server is running on port ${PORT}`);
  });

  server.on('error', (error) => {
    console.error('API server error:', error.message);
    process.exit(1);
  });

  const shutdown = async (signal) => {
    console.log(`API shutting down (${signal})`);
    server.close(async () => {
      await prisma.$disconnect();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

startServer().catch((error) => {
  console.error('API failed to start:', error.message);
  process.exit(1);
});