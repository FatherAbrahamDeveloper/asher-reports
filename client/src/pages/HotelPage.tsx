import { useCallback, useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Badge, Button, Card, Field, Input, Spinner } from '../components/ui';
import { MoneyInput, toNumber } from '../components/MoneyInput';
import { SectionHeader } from '../components/SectionHeader';
import { DutyCalendar } from '../components/DutyCalendar';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { dateTime, longDate, naira } from '../lib/format';
import { newKey, readLocal, writeLocal } from '../lib/local';
import { hotelReportText, STAY_LABEL, type HotelBooking, type Stay } from '../lib/reportText';

type Room = { id: string; number: string; type: 'STANDARD' | 'SUITE' };
type Rate = { roomType: 'STANDARD' | 'SUITE'; stay: Stay; price: number };
type Day = { date: string; bookings: HotelBooking[]; total: number; count: number; report: { total: number; bookingCount: number; submittedAt: string; submittedByName: string | null } | null };
type Today = { businessDate: string; yesterday: string; today: Day; yesterdayData: Day };
type PendingBooking = { businessDate: string; roomId: string; stay: Stay | null; amount: number; note: string | null; idempotencyKey: string; label: string };

const STAYS: Stay[] = ['H2', 'H3', 'H6', 'NIGHT'];
const PENDING = (uid: string) => `pending.hotel.${uid}`;

export function HotelPage() {
  const { can } = useAuth();
  const overseer = can('analytics.read');
  return (
    <div data-theme="hotel" className="space-y-5">
      <DaySection />
      {overseer && <NegotiatedPrices />}
      {can('settings.manage') && <RatesCard />}
      <DutyCalendar business="HOTEL" />
      <HotelHistory />
    </div>
  );
}

function useRooms() {
  return useQuery({ queryKey: ['hotel', 'rooms'], queryFn: () => api<{ rooms: Room[]; rates: Rate[] }>('/hotel/rooms'), staleTime: 300_000 });
}

// ---------------- Today / chosen day ----------------
function DaySection() {
  const { me, can } = useAuth();
  const qc = useQueryClient();
  const uid = me!.user.id;
  const manager = can('records.override');
  const overseer = can('analytics.read');
  const [chosen, setChosen] = useState<string | null>(null);
  const today = useQuery({ queryKey: ['hotel', 'today'], queryFn: () => api<Today>('/hotel/today') });
  const isPreset = !chosen || chosen === today.data?.businessDate || chosen === today.data?.yesterday;
  const other = useQuery({ queryKey: ['hotel', 'day', chosen], queryFn: () => api<Day>(`/hotel/days/${chosen}`), enabled: !!chosen && !isPreset });
  const refresh = useCallback(() => qc.invalidateQueries({ queryKey: ['hotel'] }), [qc]);

  // Bookings saved on the phone while offline are sent when the connection returns.
  const [pending, setPending] = useState<PendingBooking[]>(() => readLocal<PendingBooking[]>(PENDING(uid)) ?? []);
  const flush = useCallback(async () => {
    let list = readLocal<PendingBooking[]>(PENDING(uid)) ?? [];
    for (const p of [...list]) {
      try {
        const { label: _l, ...body } = p;
        await api('/hotel/bookings', { method: 'POST', json: body });
        list = list.filter((x) => x.idempotencyKey !== p.idempotencyKey);
      } catch (e) {
        if ((e as ApiError).code === 'OFFLINE') break;
        list = list.filter((x) => x.idempotencyKey !== p.idempotencyKey);
      }
    }
    writeLocal(PENDING(uid), list);
    setPending(list);
    void refresh();
  }, [uid, refresh]);
  useEffect(() => {
    void flush();
    window.addEventListener('online', flush);
    return () => window.removeEventListener('online', flush);
  }, [flush]);

  if (today.isLoading || !today.data) return <Card><Spinner /></Card>;
  const t = today.data;
  const date = chosen ?? t.businessDate;
  const day = date === t.businessDate ? t.today : date === t.yesterday ? t.yesterdayData : other.data;

  return (
    <div className="space-y-4">
      <SectionHeader business="HOTEL" subtitle={longDate(t.businessDate)} />
      {pending.length > 0 && (
        <Card className="space-y-2 border-amber-300 bg-amber-50">
          <div className="flex items-center gap-2"><Badge tone="warn">Not sent yet</Badge><span className="text-sm">{pending.length} booking(s) saved on this phone</span></div>
          <ul className="text-sm text-ink/75">{pending.map((p) => <li key={p.idempotencyKey}>{p.label}</li>)}</ul>
          <Button variant="secondary" onClick={flush}>Try sending now</Button>
        </Card>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-xl border border-ink/15 bg-surface p-0.5 text-sm">
          {[t.businessDate, t.yesterday].map((d, i) => (
            <button key={d} onClick={() => setChosen(d)} className={`rounded-lg px-3 py-1.5 ${date === d ? 'bg-brand text-on-brand' : 'text-ink/70'}`}>{i === 0 ? 'Today' : 'Yesterday'}</button>
          ))}
        </div>
        {(manager || overseer) && <Input type="date" value={date} max={t.businessDate} onChange={(e) => setChosen(e.target.value || null)} className="w-auto py-1.5" />}
        {date === t.yesterday && <span className="text-xs text-ink/55">Use Yesterday for guests who came after midnight but belong to the previous day.</span>}
      </div>
      {!day ? <Card><Spinner /></Card> : (
        <>
          {(manager || date >= t.yesterday) && can('hotel.write') && (
            <AddBooking date={date} onSaved={refresh} onQueued={(p) => { const list = [...pending, p]; writeLocal(PENDING(uid), list); setPending(list); }} />
          )}
          <DayCard day={day} canSubmit={can('hotel.write') && (manager || date >= t.yesterday)} onChanged={refresh} />
        </>
      )}
    </div>
  );
}

function AddBooking({ date, onSaved, onQueued }: { date: string; onSaved: () => void; onQueued: (p: PendingBooking) => void }) {
  const rooms = useRooms();
  const [roomId, setRoomId] = useState<string | null>(null);
  const [stay, setStay] = useState<Stay | null>(null);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const room = rooms.data?.rooms.find((r) => r.id === roomId);
  const ref = room && stay ? rooms.data?.rates.find((r) => r.roomType === room.type && r.stay === stay)?.price ?? null : null;
  const amt = toNumber(amount);
  const below = ref !== null && amt !== null && amt < ref;

  function pick(s: Stay) {
    setStay(s);
    const r = room && rooms.data?.rates.find((x) => x.roomType === room.type && x.stay === s);
    if (r) setAmount(String(r.price));
  }
  function pickRoom(id: string) {
    setRoomId(id);
    const rm = rooms.data?.rooms.find((r) => r.id === id);
    const r = rm && stay && rooms.data?.rates.find((x) => x.roomType === rm.type && x.stay === stay);
    if (r) setAmount(String(r.price));
  }

  async function save() {
    if (!roomId) return setError('Choose a room');
    if (amt === null) return setError('Enter the amount paid');
    setBusy(true); setError(null); setSaved(null);
    const body = { businessDate: date, roomId, stay, amount: amt, note: note.trim() || null, idempotencyKey: newKey() };
    const label = `Room ${room?.number}: ${naira(amt)}`;
    try {
      await api('/hotel/bookings', { method: 'POST', json: body });
      setSaved(`${label} saved.`);
      setRoomId(null); setStay(null); setAmount(''); setNote('');
      onSaved();
    } catch (e) {
      const err = e as ApiError;
      if (err.code === 'OFFLINE') { onQueued({ ...body, label }); setSaved(`${label} saved on this phone; it will send when you're online.`); setRoomId(null); setStay(null); setAmount(''); setNote(''); }
      else setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (!rooms.data) return <Card><Spinner /></Card>;
  return (
    <Card className="space-y-4">
      <h2 className="font-semibold">Add a booking</h2>
      {saved && <Alert tone="success">{saved}</Alert>}
      <Field label="Room">
        <div className="grid grid-cols-5 gap-2">
          {rooms.data.rooms.map((r) => (
            <button key={r.id} type="button" onClick={() => pickRoom(r.id)}
              className={`min-h-12 rounded-xl border-2 font-semibold ${roomId === r.id ? 'border-brand bg-brand text-on-brand' : 'border-ink/10 bg-surface'}`}>
              {r.number}{r.type === 'SUITE' && <div className="text-[10px] font-normal">suite</div>}
            </button>
          ))}
        </div>
      </Field>
      <Field label="Stay">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {STAYS.map((s) => {
            const price = room ? rooms.data.rates.find((r) => r.roomType === room.type && r.stay === s)?.price : undefined;
            return (
              <button key={s} type="button" onClick={() => pick(s)}
                className={`rounded-xl border-2 px-2 py-2 text-sm ${stay === s ? 'border-brand bg-brand-soft font-semibold' : 'border-ink/10 bg-surface'}`}>
                {STAY_LABEL[s]}{price !== undefined && <div className="text-xs text-ink/55">{naira(price)}</div>}
              </button>
            );
          })}
        </div>
      </Field>
      <Field label="Amount paid" hint={ref !== null ? `Standard price ${naira(ref)}. Type the actual amount if negotiated.` : undefined}>
        <MoneyInput value={amount} onChange={setAmount} />
      </Field>
      {below && <Alert tone="info">Negotiated: {naira(ref! - amt!)} below the standard price. Add a short reason below.</Alert>}
      <Field label={below ? 'Reason for the lower price' : 'Note (optional)'}>
        <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder={below ? 'e.g. regular guest, long stay discount' : ''} />
      </Field>
      {error && <Alert>{error}</Alert>}
      <Button className="w-full" loading={busy} onClick={save}>Save booking</Button>
    </Card>
  );
}

function DayCard({ day, canSubmit, onChanged }: { day: Day; canSubmit: boolean; onChanged: () => void }) {
  const { can } = useAuth();
  const manager = can('records.override');
  const [copied, setCopied] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const text = hotelReportText(day.date, day.bookings);
  const submit = useMutation({
    mutationFn: () => api(`/hotel/days/${day.date}/submit`, { method: 'POST' }),
    onSuccess: () => { setConfirm(false); onChanged(); },
    onError: (e: ApiError) => setError(e.message),
  });

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto font-semibold">{longDate(day.date)}</h2>
        {day.report ? <Badge tone="good">Report submitted</Badge> : <Badge tone="warn">Report not submitted</Badge>}
      </div>
      {day.bookings.length === 0 ? <p className="text-sm text-ink/60">No bookings yet for this day.</p> : (
        <div className="divide-y divide-ink/10">
          {day.bookings.map((b) => <BookingRow key={b.id} b={b} manager={manager} onChanged={onChanged} />)}
        </div>
      )}
      <div className="flex items-center justify-between rounded-xl bg-brand-soft px-4 py-3">
        <span className="font-medium">Total</span><span className="text-lg font-semibold tabular-nums">{naira(day.total)}</span>
      </div>
      <pre className="whitespace-pre-wrap rounded-xl border border-ink/10 bg-surface p-4 font-mono text-sm leading-relaxed">{text}</pre>
      {day.report && <div className="text-xs text-ink/55">Submitted by {day.report.submittedByName ?? '—'} · {dateTime(day.report.submittedAt)}</div>}
      {error && <Alert>{error}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={async () => { await navigator.clipboard.writeText(text).catch(() => undefined); setCopied(true); setTimeout(() => setCopied(false), 2000); }}>{copied ? 'Copied ✓' : 'Copy for WhatsApp'}</Button>
        {!day.report && canSubmit && !confirm && <Button onClick={() => setConfirm(true)}>Submit day's report</Button>}
      </div>
      {confirm && (
        <div className="space-y-2 rounded-xl bg-ink/[0.03] p-3">
          <p className="text-sm">Submit the report for {longDate(day.date)}: <b>{day.count} booking(s), total {naira(day.total)}</b>{day.count === 0 && ' (nil day)'}? Bookings added later still count and are marked as late entries.</p>
          <div className="flex gap-2">
            <Button loading={submit.isPending} onClick={() => submit.mutate()}>Yes, submit</Button>
            <Button variant="ghost" onClick={() => setConfirm(false)}>Not yet</Button>
          </div>
        </div>
      )}
    </Card>
  );
}

function BookingRow({ b, manager, onChanged }: { b: HotelBooking; manager: boolean; onChanged: () => void }) {
  const rooms = useRooms();
  const [mode, setMode] = useState<null | 'edit' | 'cancel'>(null);
  const [amount, setAmount] = useState(String(b.amount));
  const [roomId, setRoomId] = useState(b.roomId);
  const [stay, setStay] = useState<Stay | null>(b.stay);
  const [note, setNote] = useState(b.note ?? '');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const canChange = b.status === 'ACTIVE' && (manager || b.canSelfEdit);
  const act = useMutation({
    mutationFn: () => mode === 'cancel'
      ? api(`/hotel/bookings/${b.id}/cancel`, { method: 'POST', json: { reason } })
      : api(`/hotel/bookings/${b.id}`, { method: 'PUT', json: { roomId, stay, amount: toNumber(amount) ?? 0, note: note || null, reason } }),
    onSuccess: () => { setMode(null); setReason(''); onChanged(); },
    onError: (e: ApiError) => setError(e.message),
  });
  const negotiated = b.referencePrice !== null && b.amount < b.referencePrice;

  return (
    <div className={`py-3 ${b.status === 'CANCELLED' ? 'opacity-60' : ''}`}>
      <div className="flex items-start gap-3">
        <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-brand-soft font-semibold text-brand">{b.roomNumber}</div>
        <div className="min-w-0 flex-1 text-sm">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium">{b.stay ? STAY_LABEL[b.stay] : b.source === 'IMPORT' ? 'Booking' : 'Other'}</span>
            {negotiated && <Badge tone="warn">Negotiated (std {naira(b.referencePrice)})</Badge>}
            {b.status === 'CANCELLED' && <Badge tone="bad">Cancelled</Badge>}
            {b.addedAfterSubmit && <Badge tone="neutral">Added after report</Badge>}
          </div>
          <div className="text-xs text-ink/55">{b.source === 'IMPORT' ? 'Imported from spreadsheet' : `${b.recordedByName ?? '—'} · ${dateTime(b.createdAt)}`}</div>
          {b.note && <div className="text-xs text-ink/70">"{b.note}"</div>}
          {b.cancelReason && <div className="text-xs text-red-700">Cancelled: {b.cancelReason}</div>}
        </div>
        <div className={`font-semibold tabular-nums ${b.status === 'CANCELLED' ? 'line-through' : ''}`}>{naira(b.amount)}</div>
      </div>
      {canChange && !mode && (
        <div className="mt-1 flex gap-1 pl-14">
          <Button variant="secondary" className="!min-h-8 whitespace-nowrap !rounded-full !px-3 !py-1 text-sm" onClick={() => setMode('edit')}>Edit</Button>
          <Button variant="secondary" className="!min-h-8 whitespace-nowrap !rounded-full !px-3 !py-1 text-sm" onClick={() => setMode('cancel')}>Cancel booking</Button>
        </div>
      )}
      {mode && (
        <div className="mt-2 space-y-2 rounded-xl bg-ink/[0.03] p-3">
          {mode === 'edit' && rooms.data && (
            <div className="grid gap-2 sm:grid-cols-3">
              <Field label="Room">
                <select value={roomId} onChange={(e) => setRoomId(e.target.value)} className="w-full rounded-xl border border-ink/15 bg-surface px-3 py-2.5">
                  {rooms.data.rooms.map((r) => <option key={r.id} value={r.id}>{r.number}</option>)}
                </select>
              </Field>
              <Field label="Stay">
                <select value={stay ?? ''} onChange={(e) => setStay((e.target.value || null) as Stay | null)} className="w-full rounded-xl border border-ink/15 bg-surface px-3 py-2.5">
                  {STAYS.map((s) => <option key={s} value={s}>{STAY_LABEL[s]}</option>)}<option value="">Other</option>
                </select>
              </Field>
              <Field label="Amount paid"><MoneyInput value={amount} onChange={setAmount} /></Field>
              <div className="sm:col-span-3"><Field label="Note"><Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></Field></div>
            </div>
          )}
          <Field label={mode === 'cancel' ? 'Why cancel this booking?' : 'What did you change, and why?'}><Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} /></Field>
          {error && <Alert>{error}</Alert>}
          <div className="flex gap-2">
            <Button variant={mode === 'cancel' ? 'danger' : 'primary'} disabled={reason.trim().length < 3} loading={act.isPending} onClick={() => act.mutate()}>{mode === 'cancel' ? 'Cancel booking' : 'Save'}</Button>
            <Button variant="ghost" onClick={() => setMode(null)}>Close</Button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------- Management ----------------
function NegotiatedPrices() {
  const { data } = useQuery({ queryKey: ['hotel', 'negotiated'], queryFn: () => api<{ bookings: HotelBooking[] }>('/hotel/negotiated') });
  if (!data?.bookings.length) return null;
  return (
    <Card className="space-y-2">
      <h2 className="font-semibold">Negotiated prices (last 30 days)</h2>
      {data.bookings.map((b) => (
        <div key={b.id} className="flex items-center gap-3 border-t border-ink/10 pt-2 text-sm first:border-0 first:pt-0">
          <div className="min-w-0 flex-1">
            <div>{longDate(b.businessDate)} · Room {b.roomNumber} · {b.stay ? STAY_LABEL[b.stay] : 'Other'}</div>
            <div className="text-xs text-ink/55">{b.recordedByName}{b.note ? ` · "${b.note}"` : ' · no reason given'}</div>
          </div>
          <div className="text-right tabular-nums"><div className="font-semibold">{naira(b.amount)}</div><div className="text-xs text-ink/55">std {naira(b.referencePrice)}</div></div>
        </div>
      ))}
    </Card>
  );
}

function RatesCard() {
  const rooms = useRooms();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: async () => {
      for (const [k, v] of Object.entries(edits)) {
        const [roomType, stay] = k.split('|');
        await api('/hotel/rates', { method: 'POST', json: { roomType, stay, price: toNumber(v) ?? 0 } });
      }
    },
    onSuccess: () => { setEdits({}); setMsg('Prices updated. Past bookings keep their old standard price.'); void qc.invalidateQueries({ queryKey: ['hotel'] }); },
    onError: (e: ApiError) => setMsg(e.message),
  });
  if (!rooms.data) return null;
  const price = (t: string, s: Stay) => rooms.data.rates.find((r) => r.roomType === t && r.stay === s)?.price;
  return (
    <Card className="space-y-3">
      <button className="flex w-full items-center justify-between font-semibold" onClick={() => setOpen(!open)}>Standard prices <span className="text-ink/50">{open ? '−' : '+'}</span></button>
      {open && (
        <>
          <table className="w-full text-sm">
            <thead><tr className="text-left text-ink/55"><th className="py-1">Stay</th><th>Rooms 301–304</th><th>Room 306 (suite)</th></tr></thead>
            <tbody>
              {STAYS.map((s) => (
                <tr key={s}>
                  <td className="py-1 pr-2">{STAY_LABEL[s]}</td>
                  {(['STANDARD', 'SUITE'] as const).map((t) => (
                    <td key={t} className="py-1 pr-2"><MoneyInput value={edits[`${t}|${s}`] ?? String(price(t, s) ?? '')} onChange={(v) => setEdits({ ...edits, [`${t}|${s}`]: v })} /></td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {msg && <Alert tone="info">{msg}</Alert>}
          <Button disabled={!Object.keys(edits).length} loading={save.isPending} onClick={() => save.mutate()}>Save prices</Button>
        </>
      )}
    </Card>
  );
}

// ---------------- History ----------------
function HotelHistory() {
  const [open, setOpen] = useState<string | null>(null);
  const { data, isLoading } = useQuery({
    queryKey: ['hotel', 'days'],
    queryFn: () => api<{ days: { date: string; total: number; count: number; submitted: boolean; submittedByName: string | null }[] }>('/hotel/days'),
  });
  return (
    <Card className="space-y-2">
      <h2 className="font-semibold">Past days (last 30)</h2>
      {isLoading ? <Spinner /> : !data?.days.length ? <p className="text-sm text-ink/60">Nothing yet.</p> : (
        <div className="divide-y divide-ink/10">
          {data.days.map((d) => (
            <div key={d.date}>
              <button className="flex w-full items-center gap-3 py-3 text-left" onClick={() => setOpen(open === d.date ? null : d.date)}>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">{longDate(d.date)}</div>
                  <div className="text-xs text-ink/55">{d.count} booking(s){d.submittedByName ? ` · submitted by ${d.submittedByName}` : ''}</div>
                </div>
                {!d.submitted && <Badge tone="warn">Not submitted</Badge>}
                <div className="font-semibold tabular-nums">{naira(d.total)}</div>
              </button>
              {open === d.date && <PastDay date={d.date} />}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
function PastDay({ date }: { date: string }) {
  const { data } = useQuery({ queryKey: ['hotel', 'day', date], queryFn: () => api<Day>(`/hotel/days/${date}`) });
  if (!data) return <Spinner small />;
  return <pre className="mb-3 whitespace-pre-wrap rounded-xl bg-brand-soft p-3 font-mono text-sm">{hotelReportText(date, data.bookings)}</pre>;
}
