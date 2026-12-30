import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Badge, Button, Card, Field, Input, Select, Spinner } from '../components/ui';
import { MoneyInput, toNumber } from '../components/MoneyInput';
import { printWhenReady } from '../lib/print';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { dateTime, longDate, naira, timeOfDay } from '../lib/format';
import { expenditureText } from '../lib/reportText';

type Entry = {
  id: string; entryDate: string; type: 'OPENING' | 'RECEIVED' | 'EXPENSE'; description: string; categoryName: string | null;
  expenseFor: 'STORE' | 'HOTEL' | 'GENERAL' | null; amount: number; receiptNo: string; paymentMethod: string | null; notes: string | null;
  recordedByName: string | null; cancelledAt: string | null; cancelReason: string | null; createdAt: string; balance: number; source: 'APP' | 'IMPORT';
};
type List = { from: string; to: string; openingBalance: number; entries: Entry[]; currentBalance: number; hasOpening: boolean };
const FOR_LABEL = { STORE: 'Store', HOTEL: 'Hotel', GENERAL: 'Renamy/General' } as const;
const lagosToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });

export function ImprestPage() {
  const [range, setRange] = useState<{ from?: string; to?: string }>({});
  const qs = new URLSearchParams(Object.entries(range).filter(([, v]) => v) as [string, string][]).toString();
  const { data, isLoading } = useQuery({ queryKey: ['imprest', 'list', qs], queryFn: () => api<List>(`/imprest/entries${qs ? `?${qs}` : ''}`) });

  return (
    <div data-theme="renamy" className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[1.75rem] font-semibold leading-tight sm:text-3xl">Imprest book</h1>
          <p className="text-sm text-ink/60">Money received and spent. The balance is worked out from the entries.</p>
        </div>
        {data && (
          <div className="brand-glow w-full rounded-[1.25rem] border border-line bg-surface px-5 py-4 sm:w-auto sm:min-w-64">
            <div className="text-sm text-ink/60">Current balance</div>
            <div className={`tabular mt-1 font-display text-4xl font-semibold ${data.currentBalance < 0 ? 'text-red-700' : 'text-brand'}`}>{naira(data.currentBalance)}</div>
            {data.currentBalance < 0 && <div className="mt-1 text-xs text-red-700">In debt: {naira(-data.currentBalance)} more has been spent than received.</div>}
          </div>
        )}
      </div>
      {data && <AddEntry hasOpening={data.hasOpening} />}
      <ExpenditureMessage />
      <Card className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="font-semibold">Entries</h2>
          <div className="grid w-full grid-cols-2 gap-2 text-sm sm:w-auto">
            <Field label="From"><Input type="date" value={range.from ?? data?.from ?? ''} onChange={(e) => setRange({ ...range, from: e.target.value })} className="min-w-0 py-1.5" /></Field>
            <Field label="To"><Input type="date" value={range.to ?? data?.to ?? ''} onChange={(e) => setRange({ ...range, to: e.target.value })} className="min-w-0 py-1.5" /></Field>
          </div>
        </div>
        {isLoading || !data ? <Spinner /> : !data.entries.length ? <p className="text-sm text-ink/60">No entries in this period.</p> : (
          <div className="divide-y divide-ink/10">{data.entries.map((e) => <EntryRow key={e.id} e={e} />)}</div>
        )}
        {data && <div className="text-right text-xs text-ink/55">Balance before {longDate(data.from)}: {naira(data.openingBalance)}</div>}
      </Card>
      <ReceiptCounter />
    </div>
  );
}

function AddEntry({ hasOpening }: { hasOpening: boolean }) {
  const qc = useQueryClient();
  const { data: cats } = useQuery({ queryKey: ['imprest', 'cats'], queryFn: () => api<{ id: string; name: string }[]>('/imprest/categories') });
  const [type, setType] = useState<'EXPENSE' | 'RECEIVED' | 'OPENING'>(hasOpening ? 'EXPENSE' : 'OPENING');
  const [f, setF] = useState({ entryDate: lagosToday(), description: '', categoryId: '', expenseFor: '', amount: '', paymentMethod: '', notes: '' });
  const [newCat, setNewCat] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const set = (k: keyof typeof f, v: string) => setF((p) => ({ ...p, [k]: v }));

  const addCat = useMutation({
    mutationFn: () => api<{ id: string }>('/imprest/categories', { method: 'POST', json: { name: newCat } }),
    onSuccess: (c) => { setNewCat(''); set('categoryId', c.id); void qc.invalidateQueries({ queryKey: ['imprest', 'cats'] }); },
  });
  const save = useMutation({
    mutationFn: () => api<{ currentBalance: number }>('/imprest/entries', {
      method: 'POST',
      json: {
        type, entryDate: f.entryDate, description: type === 'OPENING' && !f.description ? 'Starting balance' : f.description,
        amount: toNumber(f.amount), categoryId: f.categoryId || null, expenseFor: f.expenseFor || null,
        paymentMethod: f.paymentMethod || null, notes: f.notes || null,
      },
    }),
    onSuccess: (r) => {
      setMsg({ tone: 'success', text: `Saved. Current balance: ${naira(r.currentBalance)}` });
      setF((p) => ({ ...p, description: '', amount: '', notes: '', paymentMethod: '' })); setErrors({});
      if (type === 'OPENING') setType('EXPENSE');
      void qc.invalidateQueries({ queryKey: ['imprest'] });
    },
    onError: (e: ApiError) => { setMsg({ tone: 'error', text: e.message }); setErrors(e.fieldErrors()); },
  });

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {((hasOpening ? ['EXPENSE', 'RECEIVED'] : ['EXPENSE', 'RECEIVED', 'OPENING']) as ('EXPENSE' | 'RECEIVED' | 'OPENING')[]).map((t) => (
          <button key={t} onClick={() => setType(t)} className={`rounded-xl px-3.5 py-2 text-sm font-medium ${type === t ? 'bg-brand text-on-brand' : 'border border-ink/15 bg-surface'}`}>
            {t === 'EXPENSE' ? 'Expenditure' : t === 'RECEIVED' ? 'Imprest received' : 'Starting balance'}
          </button>
        ))}
      </div>
      {type === 'OPENING' && <Alert tone="info">Enter the balance on the day you start using the app (for example ₦136,740). This is done once.</Alert>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Date"><Input type="date" value={f.entryDate} max={lagosToday()} onChange={(e) => set('entryDate', e.target.value)} /></Field>
        <Field label="Amount" error={errors.amount}><MoneyInput value={f.amount} onChange={(v) => set('amount', v)} /></Field>
        {type !== 'OPENING' && (
          <div className="sm:col-span-2">
            <Field label={type === 'EXPENSE' ? 'What was it for?' : 'Received from / description'} error={errors.description}>
              <Input value={f.description} onChange={(e) => set('description', e.target.value)} maxLength={300} placeholder={type === 'EXPENSE' ? 'e.g. Electricity' : 'e.g. Imprest from Renamy'} />
            </Field>
          </div>
        )}
        {type === 'EXPENSE' && (
          <>
            <Field label="Category" error={errors.categoryId}>
              <Select value={f.categoryId} onChange={(e) => set('categoryId', e.target.value)}>
                <option value="">Choose…</option>
                {cats?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </Field>
            <Field label="Which business was it for?" error={errors.expenseFor}>
              <Select value={f.expenseFor} onChange={(e) => set('expenseFor', e.target.value)}>
                <option value="">Choose…</option><option value="STORE">Asher Superstores</option><option value="HOTEL">Asher Hotel and Suites</option><option value="GENERAL">Renamy / General</option>
              </Select>
            </Field>
            <div className="flex items-end gap-2 sm:col-span-2">
              <Field label="New category (optional)"><Input value={newCat} onChange={(e) => setNewCat(e.target.value)} maxLength={60} /></Field>
              <Button variant="secondary" disabled={newCat.trim().length < 2} loading={addCat.isPending} onClick={() => addCat.mutate()}>Add</Button>
            </div>
          </>
        )}
        {type !== 'OPENING' && <Field label="Payment method (optional)"><Input value={f.paymentMethod} onChange={(e) => set('paymentMethod', e.target.value)} placeholder="Cash, transfer…" /></Field>}
        <Field label="Note (optional)"><Input value={f.notes} onChange={(e) => set('notes', e.target.value)} maxLength={1000} /></Field>
      </div>
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      <Button className="w-full" loading={save.isPending} onClick={() => save.mutate()}>Save entry</Button>
    </Card>
  );
}

function EntryRow({ e }: { e: Entry }) {
  const qc = useQueryClient();
  const [mode, setMode] = useState<null | 'cancel' | 'receipt' | 'tag'>(null);
  const [tagFor, setTagFor] = useState(e.expenseFor ?? '');
  const [tagCat, setTagCat] = useState('');
  const { data: cats } = useQuery({ queryKey: ['imprest', 'cats'], queryFn: () => api<{ id: string; name: string }[]>('/imprest/categories'), enabled: mode === 'tag' });
  const tag = useMutation({
    mutationFn: () => api(`/imprest/entries/${e.id}/tag`, { method: 'PATCH', json: { expenseFor: tagFor || null, ...(tagCat ? { categoryId: tagCat } : {}) } }),
    onSuccess: () => { setMode(null); void qc.invalidateQueries({ queryKey: ['imprest'] }); },
  });
  const [reason, setReason] = useState('');
  const cancel = useMutation({
    mutationFn: () => api(`/imprest/entries/${e.id}/cancel`, { method: 'POST', json: { reason } }),
    onSuccess: () => { setMode(null); void qc.invalidateQueries({ queryKey: ['imprest'] }); },
  });
  const out = e.type === 'EXPENSE';
  return (
    <div className={`py-3 ${e.cancelledAt ? 'opacity-55' : ''}`}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1 text-sm">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium">{e.description}</span>
            {e.categoryName && <Badge>{e.categoryName}</Badge>}
            {e.expenseFor && <Badge tone={e.expenseFor === 'STORE' ? 'store' : e.expenseFor === 'HOTEL' ? 'hotel' : 'renamy'}>{FOR_LABEL[e.expenseFor]}</Badge>}
            {e.type === 'EXPENSE' && !e.expenseFor && <Badge tone="warn">Business not tagged</Badge>}
            {e.type === 'OPENING' && <Badge tone="renamy">Starting balance</Badge>}
            {e.cancelledAt && <Badge tone="bad">Cancelled</Badge>}
          </div>
          <div className="text-xs text-ink/55">{e.receiptNo} · {when(e)} · {e.recordedByName ?? 'Imported'}</div>
          {e.cancelReason && <div className="text-xs text-red-700">Cancelled: {e.cancelReason}</div>}
        </div>
        <div className="text-right tabular-nums">
          <div className={`font-semibold ${out ? 'text-red-700' : 'text-brand'} ${e.cancelledAt ? 'line-through' : ''}`}>{out ? '−' : '+'}{naira(e.amount)}</div>
          <div className={`text-xs ${e.balance < 0 ? 'font-medium text-red-700' : 'text-ink/55'}`}>bal {naira(e.balance)}</div>
        </div>
      </div>
      {!mode && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Button variant="secondary" className="!min-h-8 whitespace-nowrap !rounded-full !px-3 !py-1 text-sm" onClick={() => setMode('receipt')}>Receipt</Button>
          {out && !e.cancelledAt && <Button variant="secondary" className="!min-h-8 whitespace-nowrap !rounded-full !px-3 !py-1 text-sm" onClick={() => setMode('tag')}>{e.expenseFor ? 'Change tag' : 'Tag business'}</Button>}
          {!e.cancelledAt && <Button variant="secondary" className="!min-h-8 whitespace-nowrap !rounded-full !px-3 !py-1 text-sm" onClick={() => setMode('cancel')}>Cancel entry</Button>}
        </div>
      )}
      {mode === 'tag' && (
        <div className="mt-2 grid gap-2 rounded-xl bg-ink/[0.03] p-3 sm:grid-cols-2">
          <Field label="Which business was it for?">
            <Select value={tagFor} onChange={(ev) => setTagFor(ev.target.value)}>
              <option value="">Not tagged</option><option value="STORE">Asher Superstores</option><option value="HOTEL">Asher Hotel and Suites</option><option value="GENERAL">Renamy / General</option>
            </Select>
          </Field>
          <Field label="Category">
            <Select value={tagCat} onChange={(ev) => setTagCat(ev.target.value)}>
              <option value="">Keep {e.categoryName ?? 'as is'}</option>
              {cats?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
          <div className="flex gap-2 sm:col-span-2"><Button loading={tag.isPending} onClick={() => tag.mutate()}>Save</Button><Button variant="ghost" onClick={() => setMode(null)}>Close</Button></div>
        </div>
      )}
      {mode === 'cancel' && (
        <div className="mt-2 space-y-2 rounded-xl bg-ink/[0.03] p-3">
          <Field label="Why cancel this entry?"><Input value={reason} onChange={(ev) => setReason(ev.target.value)} maxLength={300} /></Field>
          <div className="flex gap-2"><Button variant="danger" disabled={reason.trim().length < 3} loading={cancel.isPending} onClick={() => cancel.mutate()}>Cancel entry</Button><Button variant="ghost" onClick={() => setMode(null)}>Close</Button></div>
        </div>
      )}
      {mode === 'receipt' && <Receipt e={e} onClose={() => setMode(null)} />}
    </div>
  );
}

/** Imported entries came from the paper book, which has dates but no times. */
const recordedAt = (e: Entry) => (e.source === 'IMPORT' ? 'time not recorded (paper book)' : dateTime(e.createdAt));
/** Date of the expense, with the time it was entered; notes when it was entered on a later day. */
function when(e: Entry) {
  if (e.source === 'IMPORT') return longDate(e.entryDate);
  const enteredOn = new Date(e.createdAt).toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
  return enteredOn === e.entryDate ? `${longDate(e.entryDate)}, ${timeOfDay(e.createdAt)}` : `${longDate(e.entryDate)} (entered ${dateTime(e.createdAt)})`;
}

function Receipt({ e, onClose }: { e: Entry; onClose: () => void }) {
  const html = `<!doctype html><title>${e.receiptNo}</title><body style="font-family:system-ui;max-width:520px;margin:40px auto;color:#1d2617">
    <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:3px solid #4a6b0c;padding-bottom:12px">
      <img src="${location.origin}/brand/renamy.png" style="height:56px"><div style="text-align:right"><b style="font-size:20px">${e.type === 'EXPENSE' ? 'EXPENDITURE' : 'RECEIPT'}</b><br>${e.receiptNo}</div></div>
    <table style="width:100%;margin-top:20px;font-size:15px;border-collapse:collapse">
      ${[['Date', longDate(e.entryDate)], ['Description', e.description], ['Category', e.categoryName ?? '—'], ['For', e.expenseFor ? FOR_LABEL[e.expenseFor] : '—'],
        ['Payment method', e.paymentMethod ?? '—'], ['Note', e.notes ?? '—'], ['Recorded by', e.recordedByName ?? 'Imported from the paper book'], ['Recorded at', recordedAt(e)]]
        .map(([k, v]) => `<tr><td style="padding:8px 0;color:#666;width:40%">${k}</td><td style="padding:8px 0">${String(v).replace(/</g, '&lt;')}</td></tr>`).join('')}
      <tr><td style="padding:14px 0;border-top:2px solid #ddd;font-weight:600">Amount</td><td style="padding:14px 0;border-top:2px solid #ddd;font-size:22px;font-weight:700">₦${e.amount.toLocaleString('en-NG')}</td></tr>
    </table>
    ${e.cancelledAt ? `<p style="color:#b91c1c;font-weight:600">CANCELLED: ${String(e.cancelReason).replace(/</g, '&lt;')}</p>` : ''}
    <p style="margin-top:48px">Authorised by: ______________________</p>
    <p style="font-size:12px;color:#888">Renamy Global Resources · Renamy House, 20 Agbe Road, Abule Egba, Lagos</p>
    </body>`;
  function printIt() {
    const w = window.open('', '_blank');
    if (!w) return;
    w.document.write(html); w.document.close();
    printWhenReady(w);
  }
  return (
    <div className="mt-2 space-y-2 rounded-xl bg-ink/[0.03] p-3 text-sm">
      <div><b>{e.receiptNo}</b> · {naira(e.amount)}</div>
      <div className="text-ink/65">{longDate(e.entryDate)} · recorded {recordedAt(e)}</div>
      <div className="flex gap-2"><Button onClick={printIt}>Print / save as PDF</Button><Button variant="ghost" onClick={onClose}>Close</Button></div>
    </div>
  );
}

function ExpenditureMessage() {
  const [from, setFrom] = useState(lagosToday());
  const [to, setTo] = useState(lagosToday());
  const [copied, setCopied] = useState(false);
  const { data } = useQuery({
    queryKey: ['imprest', 'summary', from, to],
    queryFn: () => api<{ expenses: { description: string; amount: number }[]; total: number; currentBalance: number }>(`/imprest/summary?from=${from}&to=${to}`),
    enabled: !!from && !!to && from <= to,
  });
  const text = data ? expenditureText(from, to, data.expenses, data.total, data.currentBalance) : '';
  return (
    <Card className="space-y-3">
      <h2 className="font-semibold">Expenditure message</h2>
      <div className="grid grid-cols-2 gap-2 text-sm">
        <Field label="From"><Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="min-w-0 py-1.5" /></Field>
        <Field label="To"><Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="min-w-0 py-1.5" /></Field>
      </div>
      {data && <pre className="whitespace-pre-wrap rounded-xl bg-brand-soft p-4 font-mono text-sm leading-relaxed">{text}</pre>}
      <Button variant="secondary" disabled={!text} onClick={async () => { await navigator.clipboard.writeText(text).catch(() => undefined); setCopied(true); setTimeout(() => setCopied(false), 2000); }}>{copied ? 'Copied ✓' : 'Copy for WhatsApp'}</Button>
    </Card>
  );
}

function ReceiptCounter() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['imprest', 'counter'], queryFn: () => api<{ prefix: string; next: string }>('/imprest/counter') });
  const [last, setLast] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api<{ next: string }>('/imprest/counter', { method: 'PUT', json: { prefix: data!.prefix, last: toNumber(last) } }),
    onSuccess: (r) => { setMsg(`Next receipt will be ${r.next}.`); setLast(''); void qc.invalidateQueries({ queryKey: ['imprest', 'counter'] }); },
    onError: (e: ApiError) => setMsg(e.message),
  });
  if (!data) return null;
  return (
    <Card className="space-y-2 text-sm">
      <div>Next receipt number: <b>{data.next}</b></div>
      {can('settings.manage') && (
        <>
          <p className="text-ink/60">To continue from the paper book, enter the last receipt number already used this year (e.g. 93 for {data.prefix}-0093).</p>
          <div className="flex items-end gap-2">
            <Field label="Last number used"><MoneyInput value={last} onChange={setLast} naira={false} /></Field>
            <Button variant="secondary" disabled={!last} loading={save.isPending} onClick={() => save.mutate()}>Set</Button>
          </div>
          {msg && <Alert tone="info">{msg}</Alert>}
        </>
      )}
    </Card>
  );
}
