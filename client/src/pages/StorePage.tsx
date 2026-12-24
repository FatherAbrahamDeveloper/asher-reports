import { useCallback, useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Badge, Button, Card, Field, Input, Spinner } from '../components/ui';
import { MoneyInput, toNumber } from '../components/MoneyInput';
import { SectionHeader } from '../components/SectionHeader';
import { DutyCalendar } from '../components/DutyCalendar';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { dateTime, longDate, naira } from '../lib/format';
import { newKey, readLocal, removeLocal, writeLocal } from '../lib/local';
import { storeReportText, type StoreReport } from '../lib/reportText';

type Correction = { id: string; status: 'PENDING' | 'ALLOWED'; reason: string; requestedById: string } | null;
type Today = { businessDate: string; yesterday: string; report: StoreReport | null; correction: Correction; canSelfEdit: boolean };
type Payload = {
  businessDate?: string; pos: number; cash: number; system: number; margin: number; transactions: number;
  snooker: number | null; expenses: number | null; notes: string | null; discrepancyReason: string | null; idempotencyKey?: string;
};

const PENDING_KEY = (uid: string) => `pending.store.${uid}`;
const DRAFT_KEY = (uid: string, date: string) => `draft.store.${uid}.${date}`;

export function StorePage() {
  const { can } = useAuth();
  return (
    <div data-theme="store" className="space-y-5">
      <TodaySection />
      {can('corrections.decide') && <CorrectionRequests />}
      <DutyCalendar business="STORE" />
      <History />
    </div>
  );
}

// ---------------- Today ----------------
function TodaySection() {
  const { me, can } = useAuth();
  const qc = useQueryClient();
  const uid = me!.user.id;
  const { data, isLoading, error } = useQuery({ queryKey: ['store', 'today'], queryFn: () => api<Today>('/store/reports/today') });
  const [pending, setPending] = useState<Payload | null>(() => readLocal<Payload>(PENDING_KEY(uid)));
  const [sendError, setSendError] = useState<string | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const isManager = can('records.override');

  const refresh = useCallback(() => qc.invalidateQueries({ queryKey: ['store'] }), [qc]);

  // An unsent report on this phone is retried when the connection comes back.
  const retry = useCallback(async () => {
    const p = readLocal<Payload>(PENDING_KEY(uid));
    if (!p) return;
    try {
      await api('/store/reports', { method: 'POST', json: p });
      removeLocal(PENDING_KEY(uid));
      if (p.businessDate) removeLocal(DRAFT_KEY(uid, p.businessDate));
      setPending(null); setSendError(null);
      void refresh();
    } catch (e) {
      const err = e as ApiError;
      if (err.code === 'OFFLINE') return;
      // Server refused it (e.g. someone else already submitted): stop retrying and show why.
      removeLocal(PENDING_KEY(uid)); setPending(null); setSendError(err.message);
      void refresh();
    }
  }, [uid, refresh]);
  useEffect(() => {
    void retry();
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [retry]);

  if (isLoading) return <Card><Spinner /></Card>;
  if (error || !data) return <Alert>{(error as Error)?.message ?? 'Could not load today\'s report'}</Alert>;

  const chosen = date ?? data.businessDate;
  return (
    <div className="space-y-4">
      <SectionHeader business="STORE" subtitle={longDate(data.businessDate)} />
      {sendError && <Alert>Your saved report was not accepted: {sendError}</Alert>}
      {pending ? (
        <Card className="space-y-3 border-amber-300 bg-amber-50">
          <div className="flex items-center gap-2"><Badge tone="warn">Not sent yet</Badge><span className="text-sm">Saved on this phone</span></div>
          <p className="text-sm text-ink/75">Your report for {longDate(pending.businessDate ?? data.businessDate)} is saved on this phone but has not reached the office. It will send automatically when you have internet.</p>
          <Button variant="secondary" onClick={retry}>Try sending now</Button>
        </Card>
      ) : data.report && chosen === data.businessDate ? (
        <ReportView report={data.report} correction={data.correction} canSelfEdit={data.canSelfEdit} onChanged={refresh} />
      ) : can('store.submit') ? (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">Submit store report</h2>
            {isManager ? (
              <Input type="date" value={chosen} max={data.businessDate} onChange={(e) => setDate(e.target.value || null)} className="w-auto" />
            ) : (
              <div className="flex rounded-xl border border-ink/15 p-0.5 text-sm">
                {[data.businessDate, data.yesterday].map((d, i) => (
                  <button key={d} type="button" onClick={() => setDate(d)}
                    className={`rounded-lg px-3 py-1.5 ${chosen === d ? 'bg-brand text-on-brand' : 'text-ink/70'}`}>{i === 0 ? 'Today' : 'Yesterday'}</button>
                ))}
              </div>
            )}
          </div>
          <ReportForm
            key={chosen}
            businessDate={chosen}
            onSubmitted={() => { setDate(null); void refresh(); }}
            onQueued={(p) => setPending(p)}
          />
        </Card>
      ) : (
        <Card><p className="text-ink/60">No report submitted for today yet.</p></Card>
      )}
    </div>
  );
}

// ---------------- Form ----------------
type FormState = { pos: string; cash: string; system: string; margin: string; transactions: string; noSnooker: boolean; snooker: string; expenses: string; notes: string; reason: string };
const blank: FormState = { pos: '', cash: '', system: '', margin: '', transactions: '', noSnooker: true, snooker: '', expenses: '', notes: '', reason: '' };
const fromReport = (r: StoreReport): FormState => ({
  pos: String(r.pos), cash: String(r.cash), system: String(r.system), margin: r.margin === null ? '' : String(r.margin),
  transactions: r.transactions === null ? '' : String(r.transactions), noSnooker: r.snooker === null, snooker: r.snooker === null ? '' : String(r.snooker),
  expenses: r.expenses ? String(r.expenses) : '', notes: r.notes ?? '', reason: r.discrepancyReason ?? '',
});

function ReportForm({ businessDate, existing, onSubmitted, onQueued, onCancel }: {
  businessDate: string; existing?: StoreReport; onSubmitted: () => void; onQueued?: (p: Payload) => void; onCancel?: () => void;
}) {
  const { me } = useAuth();
  const uid = me!.user.id;
  const draftKey = DRAFT_KEY(uid, businessDate);
  const [f, setF] = useState<FormState>(() => (existing ? fromReport(existing) : readLocal<FormState>(draftKey) ?? blank));
  const [changeReason, setChangeReason] = useState('');
  const [showExtras, setShowExtras] = useState(!!existing?.notes);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [review, setReview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [key] = useState(newKey); // one key per report attempt, so retries never create duplicates

  useEffect(() => { if (!existing) writeLocal(draftKey, f); }, [f, draftKey, existing]);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((p) => ({ ...p, [k]: v }));

  const pos = toNumber(f.pos), cash = toNumber(f.cash), system = toNumber(f.system), tillExp = toNumber(f.expenses) ?? 0;
  const total = (pos ?? 0) + (cash ?? 0) + tillExp;
  const diff = pos !== null && cash !== null && system !== null ? total - system : null;

  const payload = useMemo<Payload>(() => ({
    businessDate, pos: pos ?? 0, cash: cash ?? 0, system: system ?? 0, margin: toNumber(f.margin) ?? 0, transactions: toNumber(f.transactions) ?? 0,
    snooker: f.noSnooker ? null : toNumber(f.snooker) ?? 0, expenses: toNumber(f.expenses), notes: f.notes.trim() || null,
    discrepancyReason: diff ? f.reason.trim() || null : null, idempotencyKey: key,
  }), [businessDate, pos, cash, system, f, diff, key]);

  function validate() {
    const e: Record<string, string> = {};
    if (f.pos === '') e.pos = 'Enter POS (0 if none)';
    if (f.cash === '') e.cash = 'Enter cash (0 if none)';
    if (f.system === '') e.system = 'Enter the System figure from QuickBooks';
    if (f.margin === '' || f.margin === '-') e.margin = 'Enter the margin from QuickBooks';
    if (f.transactions === '') e.transactions = 'Enter number of transactions';
    if (!f.noSnooker && f.snooker === '') e.snooker = 'Enter snooker amount, or tick "No snooker today"';
    if (diff && f.reason.trim().length < 3) e.reason = 'Explain why POS + Cash + Expenses does not match System';
    if (existing && changeReason.trim().length < 3) e.changeReason = 'Say what you changed and why';
    setErrors(e);
    return !Object.keys(e).length;
  }

  async function submit() {
    setBusy(true); setError(null);
    try {
      if (existing) {
        const { businessDate: _d, idempotencyKey: _k, ...rest } = payload;
        await api(`/store/reports/${existing.id}`, { method: 'PUT', json: { ...rest, changeReason } });
      } else {
        await api('/store/reports', { method: 'POST', json: payload });
        removeLocal(draftKey);
      }
      onSubmitted();
    } catch (e) {
      const err = e as ApiError;
      if (err.code === 'OFFLINE' && !existing) {
        writeLocal(PENDING_KEY(uid), payload);
        onQueued?.(payload);
        return;
      }
      setError(err.message);
      setErrors(err.fieldErrors());
      setReview(false);
    } finally {
      setBusy(false);
    }
  }

  if (review) {
    const preview: StoreReport = {
      id: '', businessDate, pos: payload.pos, cash: payload.cash, system: payload.system, margin: payload.margin, transactions: payload.transactions,
      snooker: payload.snooker, expenses: payload.expenses, shortage: diff && diff < 0 ? -diff : null, excess: diff && diff > 0 ? diff : null,
      notes: payload.notes, discrepancyReason: payload.discrepancyReason, status: 'SUBMITTED', version: 1, submittedAt: '', updatedAt: '',
      source: 'APP', submittedById: null, submittedByName: null,
    };
    return (
      <div className="space-y-4">
        <p className="text-sm text-ink/70">Check the report before sending. Once sent, it is locked.</p>
        <pre className="whitespace-pre-wrap rounded-xl bg-brand-soft p-4 font-mono text-sm leading-relaxed">{storeReportText(preview)}</pre>
        {error && <Alert>{error}</Alert>}
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => setReview(false)}>Edit</Button>
          <Button className="flex-1" loading={busy} onClick={submit}>{existing ? 'Save correction' : 'Submit report'}</Button>
        </div>
      </div>
    );
  }

  return (
    <form className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); if (validate()) setReview(true); }}>
      {error && <Alert>{error}</Alert>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="POS" error={errors.pos}><MoneyInput value={f.pos} onChange={(v) => set('pos', v)} /></Field>
        <Field label="Cash" error={errors.cash}><MoneyInput value={f.cash} onChange={(v) => set('cash', v)} /></Field>
        <Field label="System (from QuickBooks)" error={errors.system}><MoneyInput value={f.system} onChange={(v) => set('system', v)} /></Field>
        <Field label="Margin (from QuickBooks)" error={errors.margin}><MoneyInput value={f.margin} onChange={(v) => set('margin', v)} allowNegative /></Field>
        <Field label="No of transactions" error={errors.transactions}><MoneyInput value={f.transactions} onChange={(v) => set('transactions', v)} naira={false} /></Field>
        <Field label="Expenses paid from the till" hint="Leave empty if nothing was paid out of the till today">
          <MoneyInput value={f.expenses} onChange={(v) => set('expenses', v)} />
        </Field>
        <Field label="Snooker" error={errors.snooker}>
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={f.noSnooker} onChange={(e) => set('noSnooker', e.target.checked)} /> No snooker today (--)</label>
            {!f.noSnooker && <MoneyInput value={f.snooker} onChange={(v) => set('snooker', v)} />}
          </div>
        </Field>
      </div>

      {diff !== null && (
        diff === 0 ? (
          <Alert tone="success">POS + Cash{tillExp ? ' + Expenses' : ''} ({naira(total)}) matches System.</Alert>
        ) : (
          <div className="space-y-3 rounded-xl border border-red-200 bg-red-50 p-3">
            <div className="text-sm text-red-800">
              POS + Cash{tillExp ? ' + Expenses' : ''} is <b>{naira(total)}</b> but System is <b>{naira(system)}</b>: <b>{diff > 0 ? `Excess of ${naira(diff)}` : `Shortage of ${naira(-diff)}`}</b>.
            </div>
            <Field label="Reason for the difference" error={errors.reason}>
              <textarea value={f.reason} onChange={(e) => set('reason', e.target.value)} rows={2} maxLength={1000}
                className="w-full rounded-xl border border-ink/15 bg-surface px-3.5 py-2.5 outline-none focus:border-brand focus:ring-2 focus:ring-brand/25" />
            </Field>
          </div>
        )
      )}

      {showExtras ? (
        <div className="rounded-xl bg-ink/[0.03] p-3">
          <Field label="Note (optional)" hint="e.g. what the till expense was for, or anything unusual today">
            <textarea value={f.notes} onChange={(e) => set('notes', e.target.value)} rows={2} maxLength={1000}
              className="w-full rounded-xl border border-ink/15 bg-surface px-3.5 py-2.5 outline-none focus:border-brand focus:ring-2 focus:ring-brand/25" />
          </Field>
        </div>
      ) : (
        <button type="button" onClick={() => setShowExtras(true)} className="text-sm font-medium text-brand underline">+ Add a note</button>
      )}

      {existing && (
        <Field label="What did you change, and why?" error={errors.changeReason}>
          <Input value={changeReason} onChange={(e) => setChangeReason(e.target.value)} maxLength={500} />
        </Field>
      )}

      <div className="flex gap-2">
        {onCancel && <Button type="button" variant="secondary" onClick={onCancel}>Cancel</Button>}
        <Button type="submit" className="flex-1">Review report</Button>
      </div>
      {!existing && <p className="text-center text-xs text-ink/50">Your entries are kept on this phone until you submit.</p>}
    </form>
  );
}

// ---------------- View one report ----------------
function ReportView({ report, correction, canSelfEdit, onChanged, compact }: { report: StoreReport; correction: Correction; canSelfEdit?: boolean; onChanged: () => void; compact?: boolean }) {
  const { me, can } = useAuth();
  const [deleting, setDeleting] = useState(false);
  const [delReason, setDelReason] = useState('');
  const del = useMutation({
    mutationFn: () => api(`/store/reports/${report.id}`, { method: 'DELETE', json: { reason: delReason } }),
    onSuccess: () => { setDeleting(false); onChanged(); },
    onError: (e: ApiError) => setError(e.message),
  });
  const [editing, setEditing] = useState(false);
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const text = storeReportText(report);
  const isManager = can('records.override');
  const canMakeCorrection = report.status === 'CORRECTION_ALLOWED' && correction?.status === 'ALLOWED' && correction.requestedById === me!.user.id;

  const ask = useMutation({
    mutationFn: () => api(`/store/reports/${report.id}/correction-request`, { method: 'POST', json: { reason } }),
    onSuccess: () => { setAsking(false); setReason(''); onChanged(); },
    onError: (e: ApiError) => setError(e.message),
  });

  async function copy() {
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { setError('Could not copy. Select the text and copy it manually.'); }
  }
  async function share() {
    try { await navigator.share({ text }); } catch { /* cancelled */ }
  }

  if (editing) {
    return (
      <Card className="space-y-3">
        <h2 className="font-semibold">Correct report for {longDate(report.businessDate)}</h2>
        <ReportForm businessDate={report.businessDate} existing={report} onSubmitted={() => { setEditing(false); onChanged(); }} onCancel={() => setEditing(false)} />
      </Card>
    );
  }

  return (
    <Card className="space-y-3">
      {!compact && (
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="good">Submitted</Badge>
          {(report.shortage || report.excess) && <Badge tone="bad">{report.shortage ? `Shortage ${naira(report.shortage)}` : `Excess ${naira(report.excess)}`}</Badge>}
          {report.version > 1 && <Badge tone="neutral">Corrected</Badge>}
          {correction?.status === 'PENDING' && <Badge tone="warn">Correction requested</Badge>}
          {correction?.status === 'ALLOWED' && <Badge tone="warn">Correction allowed</Badge>}
          {report.source === 'IMPORT' && <Badge tone="neutral">Imported</Badge>}
        </div>
      )}
      <pre className="whitespace-pre-wrap rounded-xl bg-brand-soft p-4 font-mono text-sm leading-relaxed">{text}</pre>
      <div className="text-xs text-ink/55">
        {report.submittedByName ? `Submitted by ${report.submittedByName}` : 'Imported from spreadsheet'}{report.submittedAt && ` · ${dateTime(report.submittedAt)}`}
        {report.version > 1 && ` · last corrected ${dateTime(report.updatedAt)}`}
      </div>
      {error && <Alert>{error}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={copy}>{copied ? 'Copied ✓' : 'Copy for WhatsApp'}</Button>
        {typeof navigator !== 'undefined' && 'share' in navigator && <Button variant="secondary" onClick={share}>Share</Button>}
        {isManager && <Button variant="ghost" onClick={() => setEditing(true)}>Edit report</Button>}
        {!isManager && (canMakeCorrection || canSelfEdit) && <Button onClick={() => setEditing(true)}>{canSelfEdit ? 'Fix my report' : 'Make correction'}</Button>}
        {!isManager && can('corrections.request') && !canSelfEdit && !correction && !asking && <Button variant="ghost" onClick={() => setAsking(true)}>Request correction</Button>}
        {can('settings.manage') && !deleting && <Button variant="ghost" className="text-red-700" onClick={() => setDeleting(true)}>Delete</Button>}
      </div>
      {canSelfEdit && !isManager && <p className="text-xs text-ink/55">You can fix this report yourself until midnight. After that, use "Request correction".</p>}
      {deleting && (
        <div className="space-y-2 rounded-xl border border-red-200 bg-red-50 p-3">
          <Field label="Why delete this report?"><Input value={delReason} onChange={(e) => setDelReason(e.target.value)} maxLength={500} /></Field>
          <p className="text-xs text-red-800">The report disappears from the lists so the day can be submitted again. A full copy is kept in the audit log.</p>
          <div className="flex gap-2">
            <Button variant="danger" disabled={delReason.trim().length < 3} loading={del.isPending} onClick={() => del.mutate()}>Delete report</Button>
            <Button variant="ghost" onClick={() => setDeleting(false)}>Cancel</Button>
          </div>
        </div>
      )}
      {asking && (
        <div className="space-y-2 rounded-xl bg-ink/[0.03] p-3">
          <Field label="What is wrong with this report?"><Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} /></Field>
          <div className="flex gap-2">
            <Button loading={ask.isPending} disabled={reason.trim().length < 3} onClick={() => ask.mutate()}>Send request</Button>
            <Button variant="ghost" onClick={() => setAsking(false)}>Cancel</Button>
          </div>
          <p className="text-xs text-ink/55">A manager will allow the correction, then you can fix the report. The original is kept.</p>
        </div>
      )}
    </Card>
  );
}

// ---------------- Management: correction requests ----------------
type CorrectionRow = { id: string; reportId: string; reason: string; createdAt: string; requestedByName: string | null; businessDate: string };
function CorrectionRequests() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['store', 'corrections'], queryFn: () => api<CorrectionRow[]>('/store/corrections') });
  const decide = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'ALLOW' | 'DECLINE' }) => api(`/store/corrections/${id}/decide`, { method: 'POST', json: { decision } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['store'] }),
  });
  if (!data?.length) return null;
  return (
    <Card className="space-y-3 border-amber-300">
      <h2 className="font-semibold">Correction requests ({data.length})</h2>
      {data.map((c) => (
        <div key={c.id} className="flex flex-wrap items-center gap-3 border-t border-ink/10 pt-3 first:border-0 first:pt-0">
          <div className="min-w-0 flex-1 text-sm">
            <div><b>{c.requestedByName}</b> · report for {longDate(c.businessDate)}</div>
            <div className="text-ink/65">"{c.reason}"</div>
          </div>
          <Button onClick={() => decide.mutate({ id: c.id, decision: 'ALLOW' })} loading={decide.isPending}>Allow</Button>
          <Button variant="ghost" onClick={() => decide.mutate({ id: c.id, decision: 'DECLINE' })}>Decline</Button>
        </div>
      ))}
    </Card>
  );
}

// ---------------- History ----------------
function History() {
  const [range, setRange] = useState<{ from?: string; to?: string }>({});
  const [open, setOpen] = useState<string | null>(null);
  const qs = new URLSearchParams(Object.entries(range).filter(([, v]) => v) as [string, string][]).toString();
  const { data, isLoading } = useQuery({
    queryKey: ['store', 'list', qs],
    queryFn: () => api<{ from: string; to: string; reports: StoreReport[] }>(`/store/reports${qs ? `?${qs}` : ''}`),
  });

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="font-semibold">Past reports</h2>
        <div className="grid w-full grid-cols-2 gap-2 text-sm sm:w-auto">
          <Field label="From"><Input type="date" value={range.from ?? data?.from ?? ''} onChange={(e) => setRange({ ...range, from: e.target.value })} className="min-w-0 py-1.5" /></Field>
          <Field label="To"><Input type="date" value={range.to ?? data?.to ?? ''} onChange={(e) => setRange({ ...range, to: e.target.value })} className="min-w-0 py-1.5" /></Field>
        </div>
      </div>
      {isLoading ? <Spinner /> : !data?.reports.length ? <p className="text-sm text-ink/60">No reports in this period.</p> : (
        <div className="divide-y divide-ink/10">
          {data.reports.map((r) => (
            <div key={r.id}>
              <button className="flex w-full items-center gap-3 py-3 text-left" onClick={() => setOpen(open === r.businessDate ? null : r.businessDate)}>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">{longDate(r.businessDate)}</div>
                  <div className="text-xs text-ink/55">{r.submittedByName ?? 'Imported'}</div>
                </div>
                {(r.shortage || r.excess) && <Badge tone="bad">{r.shortage ? 'Shortage' : 'Excess'}</Badge>}
                <div className="text-right text-sm tabular-nums">
                  <div className="font-semibold">{naira(r.system)}</div>
                  <div className="text-xs text-ink/55">margin {naira(r.margin)}</div>
                </div>
              </button>
              {open === r.businessDate && <ReportDetail date={r.businessDate} />}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

type Revision = { id: string; version: number; data: Partial<StoreReport>; reason: string | null; createdAt: string; changedByName: string | null };
function ReportDetail({ date }: { date: string }) {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ['store', 'detail', date],
    queryFn: () => api<{ report: StoreReport; revisions: Revision[]; correction: Correction; canSelfEdit: boolean }>(`/store/reports/by-date/${date}`),
  });
  if (!data) return <div className="pb-3"><Spinner small /></div>;
  return (
    <div className="space-y-3 pb-4">
      <ReportView report={data.report} correction={data.correction} canSelfEdit={data.canSelfEdit} onChanged={() => qc.invalidateQueries({ queryKey: ['store'] })} />
      {data.revisions.length > 0 && (
        <div className="rounded-xl bg-ink/[0.03] p-3 text-sm">
          <div className="mb-2 font-medium">Change history</div>
          {data.revisions.map((v) => (
            <div key={v.id} className="border-t border-ink/10 py-2 first:border-0">
              <div className="text-xs text-ink/55">Version {v.version} replaced by {v.changedByName ?? 'someone'} on {dateTime(v.createdAt)}: "{v.reason}"</div>
              <div className="text-xs tabular-nums text-ink/70">
                Before: POS {v.data.pos}, Cash {v.data.cash}, System {v.data.system}, Margin {v.data.margin ?? '--'}, Transactions {v.data.transactions ?? '--'}, Snooker {v.data.snooker ?? '--'}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
