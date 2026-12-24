import { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { Alert, Badge, Button, Card, Field, Input, Select, Spinner } from '../components/ui';
import { SectionHeader } from '../components/SectionHeader';
import { DutyCalendar } from '../components/DutyCalendar';
import { QrScanner, extractClockCode } from '../components/QrScanner';
import { printWhenReady } from '../lib/print';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { longDate } from '../lib/format';

type TaskStatus = 'DONE' | 'IN_PROGRESS' | 'NOT_STARTED';
type Task = { title: string; status: TaskStatus; note: string | null };
type Report = { id: string; workDate: string; summary: string; submittedAt: string; updatedAt: string; tasks: (Task & { id: string })[] };
type Att = { clockInAt: string; clockOutAt: string | null; late: boolean; lateMinutes: number; leftEarly: boolean };
type MeToday = { date: string; report: Report | null; attendance: Att | null; missedClockOuts: { id: string; workDate: string }[] };

const STATUS_LABEL: Record<TaskStatus, string> = { DONE: 'Done', IN_PROGRESS: 'In progress', NOT_STARTED: 'Not started' };
const STATUS_TONE: Record<TaskStatus, 'good' | 'warn' | 'neutral'> = { DONE: 'good', IN_PROGRESS: 'warn', NOT_STARTED: 'neutral' };
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Africa/Lagos', hour: '2-digit', minute: '2-digit' });

export function RenamyPage() {
  const { me } = useAuth();
  return (
    <div data-theme="renamy" className="space-y-5">
      <SectionHeader business="RENAMY" subtitle={longDate(new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }))} />
      {me!.user.role === 'RENAMY_STAFF' ? <StaffView /> : <ManagementView />}
    </div>
  );
}

// =============== Staff ===============
function StaffView() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['renamy', 'me'], queryFn: () => api<MeToday>('/renamy/me/today') });
  const refresh = useCallback(() => qc.invalidateQueries({ queryKey: ['renamy'] }), [qc]);
  const seen = useMutation({ mutationFn: () => api('/renamy/me/missed/seen', { method: 'POST' }), onSuccess: refresh });
  if (isLoading || !data) return <Card><Spinner /></Card>;
  return (
    <>
      {data.missedClockOuts.length > 0 && (
        <Card className="space-y-2 border-red-300 bg-red-50">
          <div className="font-semibold text-red-800">You did not clock out</div>
          <p className="text-sm text-red-800">
            You did not clock out on {data.missedClockOuts.map((m) => longDate(m.workDate)).join(', ')}. Management may apply a penalty.
          </p>
          <Button variant="secondary" loading={seen.isPending} onClick={() => seen.mutate()}>I understand</Button>
        </Card>
      )}
      <ClockCard data={data} onChanged={refresh} />
      <WorkReportForm date={data.date} report={data.report} onSaved={refresh} />
      <DutyCalendar business="RENAMY" />
      <MyPastReports />
    </>
  );
}

export function ClockCard({ data, onChanged, initialCode }: { data: MeToday; onChanged: () => void; initialCode?: string }) {
  const [scanning, setScanning] = useState(false);
  const [code, setCode] = useState<string | null>(initialCode ?? null);
  const [confirm, setConfirm] = useState<{ early: boolean } | null>(null);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const a = data.attendance;
  const changed = useRef(onChanged);
  changed.current = onChanged;
  const started = useRef(false);

  const send = useCallback(async (c: string, confirmOut?: boolean) => {
    setBusy(true); setMsg(null);
    try {
      const r = await api<{ action: string; at?: string; late?: boolean; lateMinutes?: number; leftEarly?: boolean; earlyIfNow?: boolean }>('/renamy/clock', { method: 'POST', json: { code: c, confirmOut } });
      if (r.action === 'CONFIRM_OUT') { setConfirm({ early: !!r.earlyIfNow }); return; }
      setConfirm(null);
      if (r.action === 'CLOCKED_IN') setMsg({ tone: r.late ? 'error' : 'success', text: `Clocked in at ${time(r.at!)}${r.late ? `. You are ${r.lateMinutes} minute(s) late.` : '. You are on time.'}` });
      if (r.action === 'CLOCKED_OUT') setMsg({ tone: r.leftEarly ? 'error' : 'success', text: `Clocked out at ${time(r.at!)}${r.leftEarly ? ' (before 5:00pm).' : '. Have a good evening.'}` });
      changed.current();
    } catch (e) {
      const err = e as ApiError;
      setMsg({ tone: 'error', text: err.code === 'REPORT_REQUIRED' ? 'Submit today\'s work report below first, then scan again to clock out.' : err.message });
    } finally {
      setBusy(false);
    }
  }, []);

  // A code from a scanned link is sent once, never repeatedly.
  useEffect(() => { if (initialCode && !started.current) { started.current = true; void send(initialCode); } }, [initialCode, send]);
  const onScan = useCallback((text: string) => { setScanning(false); const c = extractClockCode(text); setCode(c); void send(c); }, [send]);

  return (
    <Card className="space-y-3">
      <h2 className="font-semibold">Resumption and closing</h2>
      <div className="grid grid-cols-2 gap-3 text-sm">
        <div className="rounded-xl bg-brand-soft p-3">
          <div className="text-ink/60">Clock in</div>
          <div className="text-lg font-semibold">{a ? time(a.clockInAt) : '—'}</div>
          {a?.late && <Badge tone="bad">Late {a.lateMinutes} min</Badge>}
        </div>
        <div className="rounded-xl bg-brand-soft p-3">
          <div className="text-ink/60">Clock out</div>
          <div className="text-lg font-semibold">{a?.clockOutAt ? time(a.clockOutAt) : '—'}</div>
          {a?.leftEarly && <Badge tone="bad">Before 5:00pm</Badge>}
        </div>
      </div>
      <p className="text-xs text-ink/55">Resumption is 9:00am (9:01 is late). Closing is 5:00pm. Submit your work report before clocking out.</p>
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      {confirm && code && (
        <div className="space-y-2 rounded-xl bg-ink/[0.03] p-3">
          <p className="text-sm font-medium">Clock out now?{confirm.early && ' It is before 5:00pm, so this will be marked as leaving early.'}</p>
          <div className="flex gap-2">
            <Button loading={busy} onClick={() => send(code, true)}>Yes, clock out</Button>
            <Button variant="ghost" onClick={() => setConfirm(null)}>Not yet</Button>
          </div>
        </div>
      )}
      {scanning ? <QrScanner onResult={onScan} onClose={() => setScanning(false)} /> : !a?.clockOutAt && (
        <Button className="w-full" loading={busy} onClick={() => { setMsg(null); setScanning(true); }}>{a ? 'Scan office QR to clock out' : 'Scan office QR to clock in'}</Button>
      )}
    </Card>
  );
}

function WorkReportForm({ date, report, onSaved }: { date: string; report: Report | null; onSaved: () => void }) {
  const [summary, setSummary] = useState(report?.summary ?? '');
  const [tasks, setTasks] = useState<Task[]>(report?.tasks.map(({ title, status, note }) => ({ title, status, note })) ?? [{ title: '', status: 'DONE', note: '' }]);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const save = useMutation({
    mutationFn: () => api(`/renamy/me/reports/${date}`, {
      method: 'PUT', json: { summary, tasks: tasks.filter((t) => t.title.trim()).map((t) => ({ ...t, note: t.note?.trim() || null })) },
    }),
    onSuccess: () => { setMsg({ tone: 'success', text: report ? 'Report updated.' : 'Report submitted. You can still change it until midnight.' }); onSaved(); },
    onError: (e: ApiError) => setMsg({ tone: 'error', text: e.message }),
  });
  const setTask = (i: number, patch: Partial<Task>) => setTasks((ts) => ts.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  const area = 'w-full rounded-xl border border-ink/15 bg-surface px-3.5 py-2.5 outline-none focus:border-brand focus:ring-2 focus:ring-brand/25';

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto font-semibold">Today's work report</h2>
        {report ? <Badge tone="good">Submitted</Badge> : <Badge tone="warn">Not submitted</Badge>}
      </div>
      <p className="text-xs text-ink/55">Only you and management can see this report.</p>
      <Field label="What did you do today?">
        <textarea value={summary} onChange={(e) => setSummary(e.target.value)} rows={4} maxLength={5000} className={area} />
      </Field>
      <div className="space-y-2">
        <div className="text-sm font-medium text-ink/80">Tasks</div>
        {tasks.map((t, i) => (
          <div key={i} className="space-y-2 rounded-xl border border-ink/10 p-3">
            <Input value={t.title} onChange={(e) => setTask(i, { title: e.target.value })} placeholder="Task" maxLength={300} />
            <Select value={t.status} onChange={(e) => setTask(i, { status: e.target.value as TaskStatus })}>
              {(Object.keys(STATUS_LABEL) as TaskStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </Select>
            <Input value={t.note ?? ''} onChange={(e) => setTask(i, { note: e.target.value })} placeholder="Progress note (optional)" maxLength={1000} />
            {tasks.length > 1 && <button className="text-xs text-red-700 underline" onClick={() => setTasks((ts) => ts.filter((_, j) => j !== i))}>Remove task</button>}
          </div>
        ))}
        <button className="text-sm font-medium text-brand underline" onClick={() => setTasks((ts) => [...ts, { title: '', status: 'IN_PROGRESS', note: '' }])}>+ Add task</button>
      </div>
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      <Button className="w-full" disabled={summary.trim().length < 3} loading={save.isPending} onClick={() => save.mutate()}>{report ? 'Update report' : 'Submit report'}</Button>
    </Card>
  );
}

function ReportBlock({ r }: { r: Report }) {
  return (
    <div className="space-y-2">
      <p className="whitespace-pre-wrap text-sm">{r.summary}</p>
      {r.tasks.length > 0 && (
        <ul className="space-y-1">
          {r.tasks.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center gap-2 text-sm">
              <Badge tone={STATUS_TONE[t.status]}>{STATUS_LABEL[t.status]}</Badge>{t.title}
              {t.note && <span className="text-xs text-ink/55">— {t.note}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function MyPastReports() {
  const { data } = useQuery({ queryKey: ['renamy', 'mine'], queryFn: () => api<{ reports: Report[] }>('/renamy/me/reports') });
  if (!data?.reports.length) return null;
  return (
    <Card className="space-y-3">
      <h2 className="font-semibold">My reports this month</h2>
      {data.reports.map((r) => (
        <div key={r.id} className="border-t border-ink/10 pt-3 first:border-0 first:pt-0">
          <div className="mb-1 text-sm font-medium">{longDate(r.workDate)}</div>
          <ReportBlock r={r} />
        </div>
      ))}
    </Card>
  );
}

// =============== Management ===============
function ManagementView() {
  return (
    <>
      <StaffReports />
      <AttendanceTable />
      <DutyCalendar business="RENAMY" />
      <OfficeQr />
    </>
  );
}

function StaffReports() {
  const [date, setDate] = useState(() => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' }));
  const { data, isLoading } = useQuery({
    queryKey: ['renamy', 'staff-reports', date],
    queryFn: () => api<{ reports: { userId: string; fullName: string; report: Report }[] }>(`/renamy/staff-reports?date=${date}`),
  });
  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Staff work reports</h2>
        <Input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} className="w-auto py-1.5" />
      </div>
      {isLoading ? <Spinner /> : !data?.reports.length ? <p className="text-sm text-ink/60">No reports for {longDate(date)}.</p> : (
        data.reports.map((r) => (
          <div key={r.userId} className="border-t border-ink/10 pt-3 first:border-0 first:pt-0">
            <div className="mb-1 font-medium">{r.fullName}</div>
            <ReportBlock r={r.report} />
          </div>
        ))
      )}
    </Card>
  );
}

type AttRow = Att & { id: string; userId: string; fullName: string; workDate: string; missedClockOut: boolean; reportSubmitted: boolean; adjustmentNote: string | null };
function AttendanceTable() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['renamy', 'attendance'], queryFn: () => api<{ month: string; rows: AttRow[] }>('/renamy/attendance') });
  const [fixing, setFixing] = useState<string | null>(null);
  const [out, setOut] = useState('17:00');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const fix = useMutation({
    mutationFn: (id: string) => api(`/renamy/attendance/${id}`, { method: 'PATCH', json: { clockOutTime: out, note } }),
    onSuccess: () => { setFixing(null); setNote(''); void qc.invalidateQueries({ queryKey: ['renamy', 'attendance'] }); },
    onError: (e: ApiError) => setError(e.message),
  });
  return (
    <Card className="space-y-3">
      <h2 className="font-semibold">Attendance this month</h2>
      {isLoading ? <Spinner /> : !data?.rows.length ? <p className="text-sm text-ink/60">No clock-ins yet this month.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-sm">
            <thead><tr className="text-left text-ink/55"><th className="py-1">Date</th><th>Staff</th><th>In</th><th>Out</th><th>Report</th><th /></tr></thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.id} className="border-t border-ink/10 align-top">
                  <td className="py-2 pr-2">{new Date(`${r.workDate}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}</td>
                  <td className="pr-2">{r.fullName}</td>
                  <td className="pr-2">{time(r.clockInAt)} {r.late && <Badge tone="bad">Late {r.lateMinutes}m</Badge>}</td>
                  <td className="pr-2">
                    {r.clockOutAt ? time(r.clockOutAt) : r.missedClockOut ? <Badge tone="bad">Missed</Badge> : '—'} {r.leftEarly && <Badge tone="warn">Early</Badge>}
                    {r.adjustmentNote && <div className="text-xs text-ink/55">Fixed: {r.adjustmentNote}</div>}
                  </td>
                  <td className="pr-2">{r.reportSubmitted ? <Badge tone="good">Yes</Badge> : <Badge tone="warn">No</Badge>}</td>
                  <td>{can('records.override') && !r.clockOutAt && r.missedClockOut && <button className="text-brand underline" onClick={() => { setFixing(r.id); setError(null); }}>Fix</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {fixing && (
        <div className="space-y-2 rounded-xl bg-ink/[0.03] p-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <Field label="Clock-out time"><Input type="time" value={out} onChange={(e) => setOut(e.target.value)} /></Field>
            <Field label="Note"><Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. confirmed with supervisor" /></Field>
          </div>
          {error && <Alert>{error}</Alert>}
          <div className="flex gap-2"><Button disabled={note.trim().length < 3} loading={fix.isPending} onClick={() => fix.mutate(fixing)}>Save</Button><Button variant="ghost" onClick={() => setFixing(null)}>Cancel</Button></div>
        </div>
      )}
    </Card>
  );
}

function OfficeQr() {
  const { me } = useAuth();
  const qc = useQueryClient();
  const [img, setImg] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const { data } = useQuery({ queryKey: ['renamy', 'clock-code'], queryFn: () => api<{ code: string }>('/renamy/clock-code') });
  const url = data ? `${window.location.origin}/clock?code=${encodeURIComponent(data.code)}` : null;
  useEffect(() => { if (url) void QRCode.toDataURL(url, { width: 640, margin: 2, errorCorrectionLevel: 'M' }).then(setImg); }, [url]);
  const regen = useMutation({
    mutationFn: () => api('/renamy/clock-code/regenerate', { method: 'POST' }),
    onSuccess: () => { setConfirm(false); void qc.invalidateQueries({ queryKey: ['renamy', 'clock-code'] }); },
  });

  function print() {
    if (!img) return;
    const w = window.open('', '_blank');
    if (!w) return;
    w.document.write(`<!doctype html><title>Renamy clock-in QR</title><body style="font-family:system-ui;text-align:center;padding:40px">
      <img src="/brand/renamy.png" style="height:70px"><h1 style="margin:16px 0 4px">Staff clock-in and clock-out</h1>
      <p style="margin:0 0 20px;font-size:18px">Open Asher Reports → Renamy → Scan office QR</p>
      <img src="${img}" style="width:420px;height:420px"><p style="font-size:16px">Resumption 9:00am · Closing 5:00pm<br>Submit your work report before clocking out.</p>
      </body>`);
    w.document.close();
    printWhenReady(w);
  }

  return (
    <Card className="space-y-3">
      <h2 className="font-semibold">Office QR code</h2>
      <p className="text-sm text-ink/65">Print this and put it on the wall at Renamy House. Staff scan it from the app to clock in and out.</p>
      {img ? <img src={img} alt="Office clock-in QR code" className="mx-auto w-48 rounded-lg border border-ink/10" /> : <Spinner />}
      <div className="flex flex-wrap gap-2">
        <Button onClick={print} disabled={!img}>Print QR code</Button>
        {me!.user.role === 'SUPER_ADMIN' && !confirm && <Button variant="ghost" onClick={() => setConfirm(true)}>Replace code</Button>}
      </div>
      {confirm && (
        <div className="space-y-2 rounded-xl border border-red-200 bg-red-50 p-3">
          <p className="text-sm text-red-800">The printed code on the wall will stop working immediately. Print and put up the new one straight away.</p>
          <div className="flex gap-2"><Button variant="danger" loading={regen.isPending} onClick={() => regen.mutate()}>Replace code</Button><Button variant="ghost" onClick={() => setConfirm(false)}>Cancel</Button></div>
        </div>
      )}
    </Card>
  );
}

/** Opened when someone scans the printed code with their normal camera app instead of the in-app scanner. */
export function ClockLinkPage() {
  const { me } = useAuth();
  const qc = useQueryClient();
  const code = new URLSearchParams(window.location.search).get('code') ?? undefined;
  const { data } = useQuery({ queryKey: ['renamy', 'me'], queryFn: () => api<MeToday>('/renamy/me/today'), enabled: me?.user.role === 'RENAMY_STAFF' });
  if (me?.user.role !== 'RENAMY_STAFF') return <Card><p className="text-ink/70">Only Renamy staff clock in with this code.</p></Card>;
  if (!data) return <Card><Spinner /></Card>;
  return <div data-theme="renamy"><ClockCard data={data} initialCode={code} onChanged={() => qc.invalidateQueries({ queryKey: ['renamy'] })} /></div>;
}
