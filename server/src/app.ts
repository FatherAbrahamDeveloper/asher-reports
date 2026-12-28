import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pinoHttp } from 'pino-http';
import { sql } from 'drizzle-orm';
import { corsOrigins } from './config/env.js';
import { db } from './db/client.js';
import { logger } from './core/logger.js';
import { errorHandler, notFoundHandler } from './core/errors.js';
import { apiLimiter, ok } from './core/http.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { usersRouter } from './modules/users/users.routes.js';
import { companiesRouter } from './modules/companies/companies.routes.js';
import { storeRouter } from './modules/store/store.routes.js';
import { notesRouter } from './modules/notes/notes.routes.js';
import { hotelRouter } from './modules/hotel/hotel.routes.js';
import { rotaRouter } from './modules/rota/rota.routes.js';
import { renamyRouter } from './modules/renamy/renamy.routes.js';
import { imprestRouter } from './modules/imprest/imprest.routes.js';
import { analyticsRouter } from './modules/analytics/analytics.routes.js';
import { exportsRouter } from './modules/analytics/exports.routes.js';
import { auditRouter } from './modules/audit/audit.routes.js';
import { notificationsRouter } from './modules/notifications/notifications.routes.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1); // Render and Vercel sit in front of the app
  app.disable('x-powered-by');

  app.use(pinoHttp({
    logger,
    genReqId: () => crypto.randomUUID(),
    autoLogging: process.env.NODE_ENV !== 'test',
    serializers: {
      req: (r: { id: string; method: string; url: string }) => ({ id: r.id, method: r.method, url: r.url }),
      res: (r: { statusCode: number }) => ({ statusCode: r.statusCode }),
    },
  }));
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        // wasm-unsafe-eval: the on-phone face check (MediaPipe) runs as WebAssembly
        scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        // the face-check model file comes from Google's public model storage; no photo is ever sent there
        connectSrc: ["'self'", 'https://storage.googleapis.com'],
        workerSrc: ["'self'", 'blob:'],
        mediaSrc: ["'self'", 'blob:'],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  }));
  app.use(cors({ origin: corsOrigins, credentials: true }));
  app.use(express.json({ limit: '1mb' })); // profile photos are ~50 KB, capped at 400 KB
  app.use(cookieParser());

  app.get('/api/health', (_req, res) => ok(res, { status: 'ok' }));
  app.get('/api/health/ready', async (_req, res) => {
    await db.execute(sql`select 1`);
    ok(res, { status: 'ready' });
  });

  const v1 = express.Router();
  v1.use(apiLimiter);
  v1.use('/auth', authRouter);
  v1.use('/users', usersRouter);
  v1.use('/companies', companiesRouter);
  v1.use('/store', storeRouter);
  v1.use('/notes', notesRouter);
  v1.use('/hotel', hotelRouter);
  v1.use('/rota', rotaRouter);
  v1.use('/renamy', renamyRouter);
  v1.use('/audit', auditRouter);
  v1.use('/notifications', notificationsRouter);
  v1.use('/imprest', imprestRouter);
  v1.use('/analytics', analyticsRouter);
  v1.use('/exports', exportsRouter);
  app.use('/api/v1', v1);

  // In production the same service also serves the app itself (client/dist), so app and API share one address.
  const clientDist = path.resolve(process.cwd(), process.env.CLIENT_DIST ?? '../client/dist');
  if (fs.existsSync(path.join(clientDist, 'index.html'))) {
    app.use(express.static(clientDist, {
      index: false,
      setHeaders: (res, file) => {
        if (file.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        else res.setHeader('Cache-Control', 'no-cache'); // index.html, sw.js, manifest: always check for a new version
      },
    }));
    app.get(/^\/(?!api\/).*/, (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
