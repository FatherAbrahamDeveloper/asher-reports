import { useMemo, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Alert, Badge, Button, Card, Field, Input, Spinner } from '../components/ui';
import { api, apiDownload } from '../lib/api';
import { useAuth } from '../lib/auth';
import { longDate, naira } from '../lib/format';

type Summary = {
  from: string; to: string; days: number; grain: 'day' | 'week' | 'month'; previous: { from: string; to: string };
  store: { days: number; system: number; pos: number; cash: number; margin: number; transactions: number; snooker: number; tillExpenses: number; shortageDays: number; excessDays: number; shortage: number; excess: number; avgDaily: number; avgTransactions: number; avgBasket: number; marginPct: number; bestDay: { date: string; system: number } | null; worstDay: { date: string; system: number } | null };
  hotel: { revenue: number; bookings: number; daysWithBookings: number; negotiated: number; reportedDays: number; nilDays: number; avgPerBooking: number; byRoom: { room: string; revenue: number; bookings: number }[] };
  expenses: { total: number; byCategory: { category: string; amount: number }[]; byBusiness: { business: string; amount: number }[] };
  attendance: { clockIns: number; late: number; missedClockOut: number; leftEarly: number; workReports: number };
  hotelNet: { revenue: number; expenses: number; balance: number };
  compare: { storeSystem: number; storeMargin: number; storeTransactions: number; hotelRevenue: number; hotelBookings: number; expenses: number };
  series: { period: string; storeSystem: number; storeMargin: number; storeTransactions: number; storeDays: number; hotelRevenue: number; hotelBookings: number; expenses: number; hotelExpenses: number }[];
};
type Today = {
  date: string;
  store: { submitted: boolean; system: number | null; margin: number | null; missingDays: string[] };
  hotel: { total: number; bookings: number; submitted: boolean; missingDays: string[] };
  renamy: { onDuty: number; clockedIn: number; late: number; reports: number };
  pendingCorrections: number; imprestBalance: number;
};

// Brand colours stand for the business, never for rank. Each chart shows one business only.
const COLOR = { store: 'var(--store)', hotel: 'var(--hotel)', renamy: 'var(--renamy)', ink: 'var(--chart-axis)' };
const BUSINESS_LABEL: Record<string, string> = { STORE: 'Asher Superstores', HOTEL: 'Asher Hotel and Suites', GENERAL: 'Renamy / General', UNTAGGED: 'Not tagged' };

const lagosToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
const iso = (d: Date) => d.toISOString().slice(0, 10);
function presets(today: string) {
  const [y, m] = today.split('-').map(Number);
  const first = (yy: number, mm: number) => iso(new Date(Date.UTC(yy, mm - 1, 1)));
  const last = (yy: number, mm: number) => iso(new Date(Date.UTC(yy, mm, 0)));
  return [
    { label: 'Last 30 days', from: iso(new Date(Date.parse(today) - 29 * 86_400_000)), to: today },
    { label: 'This month', from: first(y, m), to: today },
    { label: 'Last month', from: first(y, m - 1), to: last(y, m - 1) },
    { label: 'Last 3 months', from: first(y, m - 2), to: today },
    { label: 'This year', from: `${y}-01-01`, to: today },
    { label: 'Last year', from: `${y - 1}-01-01`, to: `${y - 1}-12-31` },
    { label: 'All time', from: '2023-09-01', to: today },
  ];
}

const compact = (v: number) => (Math.abs(v) >= 1_000_000 ? `₦${(v / 1_000_000).toFixed(1)}m` : Math.abs(v) >= 1000 ? `₦${Math.round(v / 1000)}k` : `₦${v}`);
function periodLabel(p: string, grain: Summary['grain'], long = false) {
  const d = new Date(`${p}T12:00:00Z`);
  if (grain === 'month') return d.toLocaleDateString('en-GB', { month: long ? 'long' : 'short', year: 'numeric', timeZone: 'UTC' });
  const s = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return grain === 'week' ? (long ? `Week of ${s}` : s) : long ? longDate(p) : s;
}

export function AnalyticsPage() {
  const { can } = useAuth();
  const today = lagosToday();
  const options = useMemo(() => presets(today), [today]);
  const [range, setRange] = useState({ from: options[0].from, to: options[0].to, label: options[0].label });
  const { data, isLoading, error } = useQuery({
    queryKey: ['analytics', range.from, range.to],
    queryFn: () => api<Summary>(`/analytics/summary?from=${range.from}&to=${range.to}`),
  });

  return (
    <div data-theme="renamy" className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[1.75rem] font-semibold leading-tight sm:text-3xl">Analytics</h1>
          <p className="text-sm text-ink/60">{longDate(range.from)} to {longDate(range.to)}{data && ` · compared with the ${data.days} days before`}</p>
        </div>
        <Button variant="secondary" className="no-print" onClick={() => window.print()}>Print / save as PDF</Button>
      </div>

      <TodayStrip />

      {/* Filters: one row above the charts */}
      <Card className="no-print space-y-3">
        <div className="flex flex-wrap gap-2">
          {options.map((o) => (
            <button key={o.label} onClick={() => setRange(o)}
              className={`rounded-full px-3.5 py-1.5 text-sm font-medium ${range.label === o.label ? 'bg-brand text-on-brand' : 'border border-ink/15 bg-surface text-ink/75'}`}>{o.label}</button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:max-w-md">
          <Field label="From"><Input type="date" value={range.from} max={range.to} onChange={(e) => e.target.value && setRange({ ...range, from: e.target.value, label: 'Custom' })} className="min-w-0 py-1.5" /></Field>
          <Field label="To"><Input type="date" value={range.to} max={today} onChange={(e) => e.target.value && setRange({ ...range, to: e.target.value, label: 'Custom' })} className="min-w-0 py-1.5" /></Field>
        </div>
      </Card>

      {error && <Alert>{(error as Error).message}</Alert>}
      {isLoading || !data ? <Card><Spinner /></Card> : (
        <>
          <StoreSection d={data} />
          <HotelSection d={data} />
          <ExpenseSection d={data} />
          <RenamySection d={data} />
          {can('reports.export') && <Exports from={range.from} to={range.to} />}
        </>
      )}
    </div>
  );
}

// ---------------- Today ----------------
function TodayStrip() {
  const { data } = useQuery({ queryKey: ['analytics', 'today'], queryFn: () => api<Today>('/analytics/today'), refetchInterval: 120_000 });
  if (!data) return null;
  const missingText = (days: string[]) => days.map((d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })).join(', ');
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Link to="/store" data-theme="store"><Card className="h-full border-l-4 border-l-brand">
        <div className="text-xs font-medium text-ink/55">Store today</div>
        <div className="text-lg font-semibold">{data.store.submitted ? naira(data.store.system) : 'Not submitted yet'}</div>
        {data.store.missingDays.length > 0 && <div className="mt-1 text-xs text-red-700">No report for {missingText(data.store.missingDays)}</div>}
      </Card></Link>
      <Link to="/hotel" data-theme="hotel"><Card className="h-full border-l-4 border-l-brand">
        <div className="text-xs font-medium text-ink/55">Hotel today</div>
        <div className="text-lg font-semibold">{naira(data.hotel.total)} <span className="text-sm font-normal text-ink/60">· {data.hotel.bookings} booking(s)</span></div>
        {data.hotel.missingDays.length > 0 && <div className="mt-1 text-xs text-red-700">Day not submitted: {missingText(data.hotel.missingDays)}</div>}
      </Card></Link>
      <Link to="/renamy"><Card className="h-full border-l-4 border-l-brand">
        <div className="text-xs font-medium text-ink/55">Renamy staff today</div>
        <div className="text-lg font-semibold">{data.renamy.clockedIn} clocked in <span className="text-sm font-normal text-ink/60">of {data.renamy.onDuty} on duty</span></div>
        <div className="mt-1 text-xs text-ink/60">{data.renamy.late} late · {data.renamy.reports} work report(s)</div>
      </Card></Link>
      <Link to="/imprest"><Card className="h-full border-l-4 border-l-brand">
        <div className="text-xs font-medium text-ink/55">Imprest balance</div>
        <div className="text-lg font-semibold">{naira(data.imprestBalance)}</div>
        {data.pendingCorrections > 0 && <div className="mt-1 text-xs text-amber-800">{data.pendingCorrections} correction request(s) waiting</div>}
      </Card></Link>
    </div>
  );
}

// ---------------- Building blocks ----------------
function Change({ now, before }: { now: number; before: number }) {
  if (!before) return <span className="text-xs text-ink/45">no earlier figures</span>;
  const pct = Math.round(((now - before) / before) * 1000) / 10;
  const up = pct >= 0;
  return <span className={`text-xs font-medium ${up ? 'text-emerald-700' : 'text-red-700'}`}>{up ? '▲' : '▼'} {Math.abs(pct)}% vs before</span>;
}

function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="rounded-xl border border-ink/10 bg-surface p-3">
      <div className="text-xs font-medium text-ink/55">{label}</div>
      <div className="text-xl font-semibold tabular-nums">{value}</div>
      {sub && <div className="mt-0.5">{sub}</div>}
    </div>
  );
}

function Section({ title, logo, theme, children }: { title: string; logo?: string; theme: string; children: ReactNode }) {
  return (
    <section data-theme={theme} className="break-inside-avoid space-y-3">
      <div className="flex items-center gap-3">
        {logo && <img src={logo} alt="" className="h-9 w-auto max-w-24 object-contain" />}
        <h2 className="text-lg font-semibold text-brand">{title}</h2>
      </div>
      {children}
    </section>
  );
}

function ChartTip({ active, payload, label, grain, money = true }: { active?: boolean; payload?: { value: number; name: string }[]; label?: string; grain: Summary['grain']; money?: boolean }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-ink/10 bg-surface px-3 py-2 text-sm shadow-md">
      <div className="mb-0.5 font-medium">{periodLabel(String(label), grain, true)}</div>
      {payload.map((p) => <div key={p.name} className="tabular-nums text-ink/75">{p.name}: <b className="text-ink">{money ? naira(p.value) : p.value.toLocaleString('en-NG')}</b></div>)}
    </div>
  );
}

/** One measure over time, one business, one axis. A table view sits under every chart. */
function TimeChart({ d, dataKey, name, color, kind = 'bar', money = true }: { d: Summary; dataKey: keyof Summary['series'][number]; name: string; color: string; kind?: 'bar' | 'line'; money?: boolean }) {
  const [table, setTable] = useState(false);
  const rows = d.series;
  const axis = { tick: { fontSize: 11, fill: 'var(--chart-axis)' }, tickLine: false, axisLine: false };
  return (
    <Card className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">{name} by {d.grain}</h3>
        <button className="no-print text-xs text-brand underline" onClick={() => setTable(!table)}>{table ? 'Show chart' : 'Show table'}</button>
      </div>
      {table ? (
        <div className="max-h-72 overflow-auto text-sm">
          <table className="w-full">
            <tbody>{rows.map((r) => <tr key={r.period} className="border-t border-ink/10"><td className="py-1">{periodLabel(r.period, d.grain, true)}</td><td className="text-right tabular-nums">{money ? naira(r[dataKey] as number) : (r[dataKey] as number).toLocaleString('en-NG')}</td></tr>)}</tbody>
          </table>
        </div>
      ) : (
        <div className="h-56">
          <ResponsiveContainer width="100%" height="100%">
            {kind === 'bar' ? (
              <BarChart data={rows} margin={{ top: 8, right: 4, left: 0, bottom: 0 }} barCategoryGap="18%">
                <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
                <XAxis dataKey="period" tickFormatter={(p) => periodLabel(p, d.grain)} {...axis} minTickGap={16} />
                <YAxis tickFormatter={money ? compact : undefined} width={48} {...axis} />
                <Tooltip content={<ChartTip grain={d.grain} money={money} />} cursor={{ fill: 'color-mix(in oklab, var(--ink) 6%, transparent)' }} />
                <Bar dataKey={dataKey} name={name} fill={color} radius={[4, 4, 0, 0]} maxBarSize={28} />
              </BarChart>
            ) : (
              <LineChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
                <XAxis dataKey="period" tickFormatter={(p) => periodLabel(p, d.grain)} {...axis} minTickGap={16} />
                <YAxis tickFormatter={money ? compact : undefined} width={48} {...axis} />
                <Tooltip content={<ChartTip grain={d.grain} money={money} />} />
                <Line dataKey={dataKey} name={name} stroke={color} strokeWidth={2} dot={rows.length <= 31 ? { r: 3 } : false} activeDot={{ r: 5 }} />
              </LineChart>
            )}
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}

/** Ranked amounts as horizontal bars with the value written beside each, so no colour or hover is needed to read it. */
function RankBars({ title, items, color }: { title: string; items: { label: string; value: number; sub?: string }[]; color: string }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <Card className="space-y-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      {items.length === 0 ? <p className="text-sm text-ink/55">Nothing in this period.</p> : items.map((i) => (
        <div key={i.label} className="grid grid-cols-[7.5rem_1fr_auto] items-center gap-2 text-sm" title={`${i.label}: ${naira(i.value)}${i.sub ? ` (${i.sub})` : ''}`}>
          <span className="truncate text-ink/75">{i.label}</span>
          <div className="h-3 rounded-r bg-ink/5"><div className="h-3 rounded-r" style={{ width: `${(i.value / max) * 100}%`, background: color }} /></div>
          <span className="tabular-nums">{naira(i.value)}{i.sub && <span className="text-xs text-ink/50"> · {i.sub}</span>}</span>
        </div>
      ))}
    </Card>
  );
}

// ---------------- Sections ----------------
function StoreSection({ d }: { d: Summary }) {
  const s = d.store;
  return (
    <Section title="Asher Superstores" logo="/brand/asher-store.png" theme="store">
      {s.days === 0 ? <Card><p className="text-sm text-ink/60">No store reports in this period.</p></Card> : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Sales (System)" value={naira(s.system)} sub={<Change now={s.system} before={d.compare.storeSystem} />} />
            <Stat label="Margin" value={naira(s.margin)} sub={<span className="text-xs text-ink/60">{s.marginPct}% of sales · <Change now={s.margin} before={d.compare.storeMargin} /></span>} />
            <Stat label="Average per day" value={naira(s.avgDaily)} sub={<span className="text-xs text-ink/60">{s.days} days reported</span>} />
            <Stat label="Transactions" value={s.transactions.toLocaleString('en-NG')} sub={<span className="text-xs text-ink/60">{s.avgTransactions}/day · avg sale {naira(s.avgBasket)}</span>} />
            <Stat label="POS / Cash" value={<span className="text-base">{naira(s.pos)} / {naira(s.cash)}</span>} sub={<span className="text-xs text-ink/60">{s.system ? Math.round((s.pos / s.system) * 100) : 0}% paid by POS</span>} />
            <Stat label="Snooker" value={naira(s.snooker)} />
            <Stat label="Till expenses" value={naira(s.tillExpenses)} />
            <Stat label="Shortage / Excess" value={<span className="text-base">{naira(s.shortage)} / {naira(s.excess)}</span>}
              sub={<span className="text-xs text-ink/60">{s.shortageDays} short day(s) · {s.excessDays} excess day(s)</span>} />
          </div>
          {s.bestDay && s.worstDay && (
            <p className="text-sm text-ink/70">Best day: <b>{longDate(s.bestDay.date)}</b> ({naira(s.bestDay.system)}). Lowest: <b>{longDate(s.worstDay.date)}</b> ({naira(s.worstDay.system)}).</p>
          )}
          <div className="grid gap-3 lg:grid-cols-2">
            <TimeChart d={d} dataKey="storeSystem" name="Sales" color={COLOR.store} />
            <TimeChart d={d} dataKey="storeMargin" name="Margin" color={COLOR.store} kind="line" />
          </div>
        </>
      )}
    </Section>
  );
}

function HotelSection({ d }: { d: Summary }) {
  const h = d.hotel;
  return (
    <Section title="Asher Hotel and Suites" logo="/brand/asher-hotel.png" theme="hotel">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Revenue" value={naira(h.revenue)} sub={<Change now={h.revenue} before={d.compare.hotelRevenue} />} />
        <Stat label="Bookings" value={h.bookings.toLocaleString('en-NG')} sub={<span className="text-xs text-ink/60">avg {naira(h.avgPerBooking)} each</span>} />
        <Stat label="Days with bookings" value={`${h.daysWithBookings} / ${d.days}`} sub={<span className="text-xs text-ink/60">{h.nilDays} nil day(s) reported</span>} />
        <Stat label="Revenue less hotel expenses" value={naira(d.hotelNet.balance)} sub={<span className="text-xs text-ink/60">expenses {naira(d.hotelNet.expenses)}</span>} />
      </div>
      {h.negotiated > 0 && <p className="text-sm text-ink/70">{h.negotiated} booking(s) were paid below the standard price.</p>}
      <div className="grid gap-3 lg:grid-cols-2">
        <TimeChart d={d} dataKey="hotelRevenue" name="Revenue" color={COLOR.hotel} />
        <RankBars title="Revenue by room" color={COLOR.hotel} items={h.byRoom.map((r) => ({ label: r.room === 'Not recorded' ? 'Room not recorded' : `Room ${r.room}`, value: r.revenue, sub: `${r.bookings} bkg` }))} />
      </div>
    </Section>
  );
}

function ExpenseSection({ d }: { d: Summary }) {
  const e = d.expenses;
  return (
    <Section title="Expenses" theme="renamy">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Total spent" value={naira(e.total)} sub={<Change now={e.total} before={d.compare.expenses} />} />
        {e.byBusiness.map((b) => <Stat key={b.business} label={BUSINESS_LABEL[b.business] ?? b.business} value={naira(b.amount)} />)}
      </div>
      <p className="text-xs text-ink/55">Imprest book entries, plus the hotel's own expense sheets for January to September 2026.</p>
      <div className="grid gap-3 lg:grid-cols-2">
        <RankBars title="By category" color={COLOR.renamy} items={e.byCategory.map((c) => ({ label: c.category, value: c.amount }))} />
        <TimeChart d={d} dataKey="expenses" name="Spending" color={COLOR.renamy} />
      </div>
    </Section>
  );
}

function RenamySection({ d }: { d: Summary }) {
  const a = d.attendance;
  if (!a.clockIns && !a.workReports) return null;
  return (
    <Section title="Renamy staff" logo="/brand/renamy.png" theme="renamy">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Clock-ins" value={a.clockIns} />
        <Stat label="Late arrivals" value={a.late} sub={a.clockIns ? <span className="text-xs text-ink/60">{Math.round((a.late / a.clockIns) * 100)}% of clock-ins</span> : undefined} />
        <Stat label="Left before 5pm" value={a.leftEarly} />
        <Stat label="Missed clock-outs" value={a.missedClockOut} />
        <Stat label="Work reports" value={a.workReports} />
      </div>
    </Section>
  );
}

// ---------------- Exports ----------------
function Exports({ from, to }: { from: string; to: string }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const files = [
    { kind: 'monthly', label: 'Monthly summary (all businesses)' },
    { kind: 'store', label: 'Store daily reports' },
    { kind: 'hotel', label: 'Hotel bookings and daily totals' },
    { kind: 'imprest', label: 'Imprest book' },
    { kind: 'attendance', label: 'Renamy attendance' },
  ];
  async function get(kind: string) {
    setBusy(kind); setError(null);
    try { await apiDownload(`/exports/${kind}?from=${from}&to=${to}`); } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  }
  return (
    <Card className="no-print space-y-3">
      <div className="flex items-center gap-2"><h2 className="font-semibold">Download for Excel</h2><Badge tone="renamy">{longDate(from)} – {longDate(to)}</Badge></div>
      <div className="flex flex-wrap gap-2">
        {files.map((f) => <Button key={f.kind} variant="secondary" loading={busy === f.kind} onClick={() => get(f.kind)}>{f.label}</Button>)}
      </div>
      {error && <Alert>{error}</Alert>}
      <p className="text-xs text-ink/55">For a PDF, use "Print / save as PDF" at the top and choose "Save as PDF" as the printer.</p>
    </Card>
  );
}
