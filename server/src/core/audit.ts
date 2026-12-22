import type { Request } from 'express';
import { db, type Tx } from '../db/client.js';
import { auditLogs } from '../db/schema.js';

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
}
