import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Spinner } from './ui';
import { api, ApiError } from '../lib/api';
import type { Business } from '../lib/auth';

type Shift = 'FULL' | 'MORNING' | 'AFTERNOON';
type Rota = { business: Business; month: string; days: string[]; staff: { id: string; fullName: string }[]; entries: { userId: string; date: string; shift: Shift }[]; canEdit: boolean };

const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const weekday = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();
const shiftMark = (s: Shift) => (s === 'MORNING' ? 'AM' : s === 'AFTERNOON' ? 'PM' : '✓');
const monthLabel = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
function shiftMonth(m: string, by: number) {
  const [y, mo] = m.split('-').map(Number);
  const d = new Date(Date.UTC(y, mo - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Monthly duty calendar. Management edits it; staff see who is on duty (Renamy staff see only their own days). */
export function DutyCalendar({ business }: { business: Business }) {
  const [month, setMonth] = useState<string | null>(null);
  const { data, isLoading } = useQuery({
    queryKey: ['rota', business, month],
    queryFn: () => api<Rota>(`/rota?business=${business}${month ? `&month=${month}` : ''}`),
  });
  const m = month ?? data?.month;

  return (
    <Card className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">Duty calendar</h2>
        {m && (
          <div className="flex items-center gap-1 text-sm">
            <Button variant="ghost" className="min-h-9 px-2" onClick={() => setMonth(shiftMonth(m, -1))} aria-label="Previous month">‹</Button>
            <span className="min-w-32 text-center font-medium">{monthLabel(m)}</span>
            <Button variant="ghost" className="min-h-9 px-2" onClick={() => setMonth(shiftMonth(m, 1))} aria-label="Next month">›</Button>
          </div>
        )}
      </div>
      {isLoading || !data ? <Spinner /> : data.canEdit ? <RotaEditor rota={data} /> : <RotaView rota={data} />}
    </Card>
  );
}

function RotaView({ rota }: { rota: Rota }) {
  const names = new Map(rota.staff.map((s) => [s.id, s.fullName.split(' ')[0]]));
  const single = rota.staff.length === 1 && rota.business === 'RENAMY';
  const lead = weekday(rota.days[0]);
  return (
    <div>
      <div className="grid grid-cols-7 gap-1 text-center text-xs font-medium text-ink/55">{WD.map((d) => <div key={d}>{d}</div>)}</div>
      <div className="mt-1 grid grid-cols-7 gap-1">
        {Array.from({ length: lead }, (_, i) => <div key={`x${i}`} />)}
        {rota.days.map((d) => {
          const on = rota.entries.filter((e) => e.date === d);
          return (
            <div key={d} className={`min-h-14 rounded-lg border p-1 text-left text-[11px] leading-tight ${on.length ? 'border-brand/40 bg-brand-soft' : 'border-ink/10 bg-surface'}`}>
              <div className="font-semibold text-ink/70">{Number(d.slice(8))}</div>
              {single ? (on.length ? <div className="text-brand">On duty</div> : null) : on.map((e) => (
                <div key={e.userId} className="truncate">{names.get(e.userId)}{e.shift !== 'FULL' && ` (${shiftMark(e.shift)})`}</div>
              ))}
            </div>
          );
        })}
      </div>
      {single && <p className="mt-2 text-xs text-ink/55">Highlighted days are your working days.</p>}
    </div>
  );
}

function RotaEditor({ rota }: { rota: Rota }) {
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [patternFor, setPatternFor] = useState<string | null>(null);
  const [weekdays, setWeekdays] = useState<number[]>([]);
  const refresh = () => qc.invalidateQueries({ queryKey: ['rota', rota.business] });
  const set = useMutation({
    mutationFn: (b: { userId: string; date: string; shift: Shift | null }) => api('/rota/set', { method: 'POST', json: { business: rota.business, ...b } }),
    onSuccess: refresh, onError: (e: ApiError) => setError(e.message),
  });
  const pattern = useMutation({
    mutationFn: (userId: string) => api('/rota/pattern', { method: 'POST', json: { business: rota.business, userId, month: rota.month, weekdays } }),
    onSuccess: () => { setPatternFor(null); void refresh(); }, onError: (e: ApiError) => setError(e.message),
  });
  const entry = (userId: string, date: string) => rota.entries.find((e) => e.userId === userId && e.date === date);

  function next(current: Shift | undefined, date: string): Shift | null {
    const splitDay = rota.business === 'STORE' && weekday(date) === 0;
    if (!splitDay) return current ? null : 'FULL';
    const order: (Shift | undefined)[] = [undefined, 'FULL', 'MORNING', 'AFTERNOON'];
    return order[(order.indexOf(current) + 1) % order.length] ?? null;
  }

  if (!rota.staff.length) return <p className="text-sm text-ink/60">No approved staff in this business yet.</p>;
  return (
    <div className="space-y-3">
      {error && <Alert>{error}</Alert>}
      <p className="text-xs text-ink/55">
        Tap a day to put someone on duty or take them off.{rota.business === 'STORE' && ' Store Sundays cycle through full day, AM and PM shifts.'} Use "Pattern" to fill a whole month by weekday.
      </p>
      <div className="overflow-x-auto">
        <table className="border-separate border-spacing-0.5 text-xs">
          <thead>
            <tr>
              <th className="sticky left-0 z-10 bg-surface" />
              {rota.days.map((d) => (
                <th key={d} className={`w-8 font-medium ${weekday(d) === 0 ? 'text-brand' : 'text-ink/55'}`}>
                  <div>{WD[weekday(d)][0]}</div><div>{Number(d.slice(8))}</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rota.staff.map((s) => (
              <tr key={s.id}>
                <td className="sticky left-0 z-10 bg-surface pr-2">
                  <div className="max-w-28 truncate font-medium">{s.fullName}</div>
                  <button className="text-brand underline" onClick={() => { setPatternFor(s.id); setWeekdays([]); }}>Pattern</button>
                </td>
                {rota.days.map((d) => {
                  const e = entry(s.id, d);
                  return (
                    <td key={d}>
                      <button
                        onClick={() => set.mutate({ userId: s.id, date: d, shift: next(e?.shift, d) })}
                        className={`size-8 rounded-md border text-[11px] font-semibold ${e ? 'border-brand bg-brand text-on-brand' : 'border-ink/10 bg-surface text-ink/30 hover:bg-brand-soft'}`}
                        aria-label={`${s.fullName} ${d} ${e ? e.shift : 'off'}`}
                      >{e ? shiftMark(e.shift) : ''}</button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {patternFor && (
        <div className="space-y-2 rounded-xl bg-ink/[0.03] p-3">
          <div className="text-sm font-medium">Working days for {rota.staff.find((s) => s.id === patternFor)?.fullName} in {monthLabel(rota.month)}</div>
          <div className="flex flex-wrap gap-1.5">
            {WD.map((d, i) => (
              <button key={d} onClick={() => setWeekdays((w) => (w.includes(i) ? w.filter((x) => x !== i) : [...w, i]))}
                className={`rounded-lg border px-3 py-1.5 text-sm ${weekdays.includes(i) ? 'border-brand bg-brand text-on-brand' : 'border-ink/15 bg-surface'}`}>{d}</button>
            ))}
          </div>
          <p className="text-xs text-ink/55">This replaces their days for this month. You can still change single days afterwards.</p>
          <div className="flex gap-2">
            <Button loading={pattern.isPending} onClick={() => pattern.mutate(patternFor)}>Apply</Button>
            <Button variant="ghost" onClick={() => setPatternFor(null)}>Cancel</Button>
          </div>
        </div>
      )}
    </div>
  );
}
