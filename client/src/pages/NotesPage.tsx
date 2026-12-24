import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Spinner } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { dateTime } from '../lib/format';

type Note = { id: string; body: string; pinned: boolean; createdAt: string; updatedAt: string };
const area = 'w-full rounded-xl border border-ink/15 bg-surface px-3.5 py-2.5 outline-none focus:border-brand focus:ring-2 focus:ring-brand/25';

/** Private notes for Management and Super Admin. Nobody else can see them. */
export function NotesPage() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['notes'], queryFn: () => api<Note[]>('/notes') });
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['notes'] });
  const add = useMutation({
    mutationFn: () => api('/notes', { method: 'POST', json: { body: draft } }),
    onSuccess: () => { setDraft(''); setError(null); void refresh(); },
    onError: (e: ApiError) => setError(e.message),
  });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-[1.75rem] font-semibold leading-tight sm:text-3xl">My notes</h1>
        <p className="text-sm text-ink/60">Quick reminders for yourself. Only you can see these.</p>
      </div>
      <Card className="space-y-3">
        <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={3} maxLength={5000} placeholder="e.g. Follow up with LAWMA on the November bill" className={area} />
        {error && <Alert>{error}</Alert>}
        <Button disabled={!draft.trim()} loading={add.isPending} onClick={() => add.mutate()}>Save note</Button>
      </Card>
      {isLoading ? <Spinner /> : !data?.length ? <p className="text-sm text-ink/60">No notes yet.</p> : (
        <div className="grid gap-3 sm:grid-cols-2">{data.map((n) => <NoteCard key={n.id} note={n} onChanged={refresh} />)}</div>
      )}
    </div>
  );
}

function NoteCard({ note, onChanged }: { note: Note; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState(note.body);
  const [confirm, setConfirm] = useState(false);
  const save = useMutation({
    mutationFn: (patch: Partial<Pick<Note, 'body' | 'pinned'>>) => api(`/notes/${note.id}`, { method: 'PATCH', json: patch }),
    onSuccess: () => { setEditing(false); onChanged(); },
  });
  const del = useMutation({ mutationFn: () => api(`/notes/${note.id}`, { method: 'DELETE' }), onSuccess: onChanged });

  return (
    <Card className={`space-y-2 ${note.pinned ? 'border-brand/40 bg-brand-soft' : ''}`}>
      {editing ? (
        <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={4} maxLength={5000} className={area} autoFocus />
      ) : (
        <button className="block w-full whitespace-pre-wrap text-left" onClick={() => setEditing(true)} title="Tap to edit">{note.body}</button>
      )}
      <div className="text-xs text-ink/50">{note.pinned && '📌 Pinned · '}Updated {dateTime(note.updatedAt)}</div>
      <div className="flex flex-wrap gap-1">
        {editing ? (
          <>
            <Button loading={save.isPending} disabled={!body.trim()} onClick={() => save.mutate({ body })}>Save</Button>
            <Button variant="ghost" onClick={() => { setBody(note.body); setEditing(false); }}>Cancel</Button>
          </>
        ) : confirm ? (
          <>
            <Button variant="danger" loading={del.isPending} onClick={() => del.mutate()}>Delete note</Button>
            <Button variant="ghost" onClick={() => setConfirm(false)}>Keep</Button>
          </>
        ) : (
          <>
            <Button variant="ghost" onClick={() => setEditing(true)}>Edit</Button>
            <Button variant="ghost" onClick={() => save.mutate({ pinned: !note.pinned })}>{note.pinned ? 'Unpin' : 'Pin'}</Button>
            <Button variant="ghost" onClick={() => setConfirm(true)}>Delete</Button>
          </>
        )}
      </div>
    </Card>
  );
}
