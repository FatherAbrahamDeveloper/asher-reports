import { env } from './config/env.js';
import { createApp } from './app.js';
import { logger } from './core/logger.js';
import { pool } from './db/client.js';

const server = createApp().listen(env.PORT, () => logger.info(`Asher Reports API listening on ${env.PORT}`));

const shutdown = () => {
  server.close(() => pool.end().finally(() => process.exit(0)));
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
