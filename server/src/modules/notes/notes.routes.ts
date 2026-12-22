import { Router } from 'express';
import { z } from 'zod';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { notes } from '../../db/schema.js';
import { authenticate, requirePermission } from '../../core/auth.js';
import { notFound } from '../../core/errors.js';
import { ok } from '../../core/http.js';

// Personal notes for Management and Super Admin. Each person only ever sees their own.
export const notesRouter = Router();
notesRouter.use(authenticate, requirePermission('notes.use'));

const mine = (id: string, ownerId: string) => and(eq(notes.id, id), eq(notes.ownerId, ownerId));
const cols = { id: notes.id, body: notes.body, pinned: notes.pinned, createdAt: notes.createdAt, updatedAt: notes.updatedAt };

notesRouter.get('/', async (req, res) => {
  ok(res, await db.select(cols).from(notes).where(eq(notes.ownerId, req.user!.id)).orderBy(desc(notes.pinned), desc(notes.updatedAt)));
});

notesRouter.post('/', async (req, res) => {
  const { body } = z.object({ body: z.string().trim().min(1, 'Write something first').max(5000) }).parse(req.body);
  const [n] = await db.insert(notes).values({ ownerId: req.user!.id, body }).returning(cols);
  ok(res, n, 201);
});

notesRouter.patch('/:id', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const input = z.object({ body: z.string().trim().min(1).max(5000).optional(), pinned: z.boolean().optional() }).parse(req.body);
  const [n] = await db.update(notes).set(input).where(mine(id, req.user!.id)).returning(cols);
  if (!n) throw notFound('Note not found');
  ok(res, n);
});

notesRouter.delete('/:id', async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const [n] = await db.delete(notes).where(mine(id, req.user!.id)).returning({ id: notes.id });
  if (!n) throw notFound('Note not found');
  ok(res, { deleted: true });
});
