import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge, Button, Card, Field, Input, Select, Spinner } from '../components/ui';
import { api } from '../lib/api';
import { ROLE_LABEL, type Role } from '../lib/auth';
import { naira } from '../lib/format';

type Row = {
  id: number; action: string; entity: string; entityId: string | null; createdAt: string; ip: string | null;
  before: Record<string, unknown> | null; after: Record<string, unknown> | null;
  actorId: string | null; actorName: string | null; actorRole: Role | null; sensitive: boolean;
};

const LABEL: Record<string, string> = {
  'auth.login': 'Signed in', 'auth.login_failed': 'Failed sign-in attempt', 'auth.logout': 'Signed out',
  'auth.password_changed': 'Changed their password', 'auth.refresh_reuse': 'Suspicious sign-in reuse (all sessions ended)',
  'export.downloaded': 'Downloaded an Excel export',
  'hotel.booking_added': 'Added a hotel booking', 'hotel.booking_cancelled': 'Cancelled a hotel booking',
  'hotel.booking_changed': 'Changed a hotel booking', 'hotel.day_submitted': "Submitted the hotel day's report",
  'hotel.rate_changed': 'Changed hotel room prices',
  'imprest.counter_set': 'Changed the receipt number', 'imprest.entry_added': 'Added an imprest entry',
  'imprest.entry_cancelled': 'Cancelled an imprest entry', 'imprest.entry_tagged': 'Changed which business an expense was for',
  'renamy.attendance_adjusted': 'Fixed a clock-out time', 'renamy.clock_code_replaced': 'Replaced the office QR code',
  'renamy.clock_in': 'Clocked in', 'renamy.clock_out': 'Clocked out', 'renamy.report_saved': 'Saved a daily work report',
  'rota.pattern': 'Set a duty pattern', 'rota.set': 'Changed the duty calendar',
  'store.correction_requested': 'Asked to correct a store report', 'store.report_corrected': 'Edited a store report',
  'store.report_deleted': 'Deleted a store report', 'store.report_submitted': 'Submitted a store report',
  'user.activated': 'Reactivated an account', 'user.approved': 'Approved an account', 'user.deactivated': 'Deactivated an account',
  'user.password_reset': "Reset someone's password", 'user.photo_deleted': 'Removed a profile photo',
  'user.rejected': 'Rejected an account', 'user.role_changed': "Changed someone's role", 'user.signup': 'Created an account',
};

const MONEY = new Set(['pos', 'cash', 'system', 'margin', 'expenses', 'amount', 'price', 'shortage', 'excess', 'referencePrice', 'balance']);
const SKIP = new Set(['id', 'companyId', 'createdAt', 'updatedAt', 'submittedAt', 'submittedById', 'recordedById', 'version', 'idempotencyKey', 'source', 'importRef', 'externalId', 'tokenVersion']);
const NAMES: Record<string, string> = {
  pos: 'POS', system: 'System', transactions: 'Transactions', snooker: 'Snooker', businessDate: 'Date', stay: 'Stay', note: 'Note',
  discrepancyReason: 'Reason for difference', expenseFor: 'Business', role: 'Role', status: 'Status', clockOutAt: 'Clock-out',
};
const label = (k: string) => NAMES[k] ?? k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
const show = (k: string, v: unknown) =>
  v === null || v === undefined || v === '' ? '—' : MONEY.has(k) && typeof v === 'number' ? naira(v) : typeof v === 'object' ? '…' : String(v);

/** Fields whose value changed, plus key facts for one-sided entries. */
function details(r: Row): { k: string; from?: string; to: string }[] {
  const b = r.before && typeof r.before === 'object' && !('report' in r.before) ? r.before : null;
  const a = r.after && typeof r.after === 'object' ? r.after : null;
  const out: { k: string; from?: string; to: string }[] = [];
  if (b && a) {
    for (const k of Object.keys(a)) {
      if (SKIP.has(k) || ['reason', 'changeReason'].includes(k) || typeof a[k] === 'object' && a[k] !== null) continue;
      if (k in b && String(b[k] ?? '') !== String(a[k] ?? '')) out.push({ k, from: show(k, b[k]), to: show(k, a[k]) });
    }
    if (!out.length && r.action.endsWith('cancelled')) {
      for (const k of ['businessDate', 'amount', 'stay', 'description']) if (b[k] != null) out.push({ k, to: show(k, b[k]) });
    }
  } else if (a) {
    for (const [k, v] of Object.entries(a)) if (!SKIP.has(k) && !['reason', 'changeReason'].includes(k) && (typeof v !== 'object' || v === null)) out.push({ k, to: show(k, v) });
  }
  return out.slice(0, 8);
}

const reasonOf = (r: Row) => (r.after?.reason ?? r.after?.changeReason) as string | undefined;
const lagos = (iso: string) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Africa/Lagos', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const isoDay = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });

export function ActivityPage() {
  const now = new Date();
  const [f, setF] = useState({ from: isoDay(new Date(now.getTime() - 30 * 864e5)), to: isoDay(now), actorId: '', area: '', view: 'changes' });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  const { data: people } = useQuery({ queryKey: ['audit', 'people'], queryFn: () => api<{ id: string; fullName: string; role: Role | null }[]>('/audit/people') });
  const q = useInfiniteQuery({
    queryKey: ['audit', f],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ from: f.from, to: f.to });
      if (f.actorId) p.set('actorId', f.actorId);
      if (f.area) p.set('area', f.area);
      if (f.view === 'sensitive') p.set('sensitive', '1');
      if (f.view === 'all') p.set('routine', '1');
      if (pageParam) p.set('before', String(pageParam));
      return api<{ rows: Row[]; next: number | null }>(`/audit?${p}`);
    },
    getNextPageParam: (last) => last.next ?? undefined,
  });
  const rows = q.data?.pages.flatMap((p) => p.rows) ?? [];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[1.75rem] font-semibold leading-tight sm:text-3xl">Activity log</h1>
        <p className="mt-1 text-sm text-ink/60">Every change made in the app: who did it, when, and what it was before. Entries can't be edited or deleted.</p>
      </div>

      <Card className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Field label="From"><Input type="date" value={f.from} max={f.to} onChange={set('from')} /></Field>
        <Field label="To"><Input type="date" value={f.to} min={f.from} onChange={set('to')} /></Field>
        <div className="col-span-2 lg:col-span-1"><Field label="Who">
          <Select value={f.actorId} onChange={set('actorId')}>
            <option value="">Everyone</option>
            {people?.map((p) => <option key={p.id} value={p.id}>{p.fullName}{p.role ? ` (${ROLE_LABEL[p.role]})` : ''}</option>)}
          </Select>
        </Field></div>
        <div className="col-span-2 lg:col-span-1"><Field label="Area">
          <Select value={f.area} onChange={set('area')}>
            <option value="">All areas</option>
            <option value="store">Store</option><option value="hotel">Hotel</option><option value="renamy">Renamy</option>
            <option value="imprest">Imprest book</option><option value="rota">Duty calendar</option>
            <option value="user">Staff accounts</option><option value="auth">Sign-ins</option><option value="export">Exports</option>
          </Select>
        </Field></div>
        <div className="col-span-2 lg:col-span-1"><Field label="Show">
          <Select value={f.view} onChange={set('view')}>
            <option value="changes">Changes</option>
            <option value="sensitive">Needs a look only</option>
            <option value="all">Everything, with sign-ins and clock-ins</option>
          </Select>
        </Field></div>
      </Card>

      {q.isLoading ? <div className="flex justify-center py-8 text-ink/60"><Spinner /></div> : !rows.length ? (
        <Card><p className="text-ink/60">Nothing recorded for these filters. Try a wider date range or "Everything".</p></Card>
      ) : (
        <Card className="divide-y divide-[var(--line)] p-0 sm:p-0">
          {rows.map((r) => {
            const d = details(r);
            const reason = reasonOf(r);
            return (
              <div key={r.id} className={`px-4 py-3.5 sm:px-5 ${r.sensitive ? 'border-l-2 border-l-amber-300' : ''}`}>
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <div className="font-medium">{LABEL[r.action] ?? r.action}</div>
                  <div className="tabular text-xs text-ink/55">{lagos(r.createdAt)}</div>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-ink/70">
                  <span>{r.actorName ?? 'System or unknown'}</span>
                  {r.actorRole && <Badge tone={r.actorRole === 'SUPER_ADMIN' || r.actorRole === 'MANAGEMENT' ? 'mgmt' : 'neutral'}>{ROLE_LABEL[r.actorRole]}</Badge>}
                  {r.sensitive && <Badge tone="warn">Needs a look</Badge>}
                </div>
                {reason && <p className="mt-2 text-sm"><span className="text-ink/55">Reason: </span>{reason}</p>}
                {d.length > 0 && (
                  <dl className="mt-2 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
                    {d.map((x) => (
                      <div key={x.k} className="flex gap-2">
                        <dt className="shrink-0 text-ink/55">{label(x.k)}</dt>
                        <dd className="tabular min-w-0 break-words">{x.from !== undefined ? <><span className="text-ink/50 line-through">{x.from}</span> <span aria-hidden>›</span> {x.to}</> : x.to}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </div>
            );
          })}
        </Card>
      )}
      {q.hasNextPage && <Button variant="secondary" loading={q.isFetchingNextPage} onClick={() => q.fetchNextPage()} className="w-full">Show older activity</Button>}
    </div>
  );
}
