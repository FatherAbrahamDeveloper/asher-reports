import type { Request } from 'express';
import { db, type Tx } from '../db/client.js';
import { auditLogs } from '../db/schema.js';
import { dispatch, NOTIFY_ON_ERROR } from '../modules/notifications/rules.js';
import { logger } from './logger.js';

const SECRET_KEYS = new Set(['password', 'passwordHash', 'photo', 'tokenHash', 'refreshToken']);
function scrub(v: unknown): unknown {
  if (v === null || v === undefined) return v ?? null;
  if (Buffer.isBuffer(v)) return '[binary]';
  if (Array.isArray(v)) return v.map(scrub);
  if (typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>).filter(([k]) => !SECRET_KEYS.has(k)).map(([k, val]) => [k, scrub(val)]),
    );
  }
  return v;
}

export async function audit(
  req: Request | null,
  entry: { action: string; entity: string; entityId?: string | null; before?: unknown; after?: unknown; actorId?: string | null },
  tx?: Tx,
) {
  await (tx ?? db).insert(auditLogs).values({
    actorId: entry.actorId ?? req?.user?.id ?? null,
    action: entry.action,
    entity: entry.entity,
    entityId: entry.entityId ?? null,
    before: scrub(entry.before) as object | null,
    after: scrub(entry.after) as object | null,
    ip: req?.ip ?? null,
    userAgent: req?.get('user-agent') ?? null,
  });

  // Notifications go out once the response is sent, so a change that was rolled back never notifies anyone.
  const res = req?.res;
  if (!res) return;
  const actorId = entry.actorId ?? req.user?.id ?? null;
  const send = () => dispatch({ action: entry.action, entityId: entry.entityId, before: scrub(entry.before), after: scrub(entry.after), actorId })
    .catch((err) => logger.error({ err, action: entry.action }, 'notify dispatch failed'));
  res.once('finish', () => { if (res.statusCode < 400 || NOTIFY_ON_ERROR.has(entry.action)) void send(); });
}
