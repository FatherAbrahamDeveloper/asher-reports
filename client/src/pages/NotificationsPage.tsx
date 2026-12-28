import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { Button, Card, Spinner } from '../components/ui';
import { api } from '../lib/api';
import { usePush, type Notice } from '../lib/notifications';

const DOT: Record<Notice['kind'], string> = {
  success: 'bg-emerald-700',
  alert: 'bg-amber-800',
  reminder: 'bg-brand',
  info: 'bg-ink/40',
};

function when(iso: string) {
  const d = new Date(iso);
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} min ago`;
  const opts: Intl.DateTimeFormatOptions = { timeZone: 'Africa/Lagos', hour: '2-digit', minute: '2-digit' };
  const sameDay = d.toLocaleDateString('en-GB', { timeZone: 'Africa/Lagos' }) === new Date().toLocaleDateString('en-GB', { timeZone: 'Africa/Lagos' });
  return sameDay ? d.toLocaleTimeString('en-GB', opts) : d.toLocaleString('en-GB', { ...opts, weekday: 'short', day: 'numeric', month: 'short' });
}

export function NotificationsPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const q = useInfiniteQuery({
    queryKey: ['notifications', 'list'],
    initialPageParam: '',
    queryFn: ({ pageParam }) => api<{ items: Notice[]; next: string | null }>(`/notifications${pageParam ? `?before=${encodeURIComponent(pageParam)}` : ''}`),
    getNextPageParam: (last) => last.next ?? undefined,
    refetchInterval: 60_000,
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const unread = items.some((n) => !n.readAt);
  const refresh = () => qc.invalidateQueries({ queryKey: ['notifications'] });
  const readAll = useMutation({ mutationFn: () => api('/notifications/read-all', { method: 'POST' }), onSuccess: refresh });

  async function open(n: Notice) {
    if (!n.readAt) await api(`/notifications/${n.id}/read`, { method: 'POST' }).catch(() => undefined);
    refresh();
    if (n.link && n.link !== '/notifications') navigate(n.link);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-[1.75rem] font-semibold leading-tight sm:text-3xl">Notifications</h1>
        {unread && <Button variant="secondary" className="!min-h-9 !py-1.5 text-sm" loading={readAll.isPending} onClick={() => readAll.mutate()}>Mark all as read</Button>}
      </div>

      <PhoneAlerts />

      {q.isLoading ? <div className="flex justify-center py-8 text-ink/60"><Spinner /></div> : !items.length ? (
        <Card><p className="text-ink/60">Nothing yet. Your confirmations, reminders and updates will appear here.</p></Card>
      ) : (
        <Card className="divide-y divide-[var(--line)] p-0 sm:p-0">
          {items.map((n) => (
            <button key={n.id} onClick={() => open(n)} className={`flex w-full gap-3 px-4 py-3.5 text-left transition hover:bg-ink/5 sm:px-5 ${n.readAt ? '' : 'bg-brand-soft/40'}`}>
              <span className={`mt-2 size-2 shrink-0 rounded-full ${n.readAt ? 'bg-transparent' : DOT[n.kind]}`} aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className={`font-medium ${n.readAt ? 'text-ink/75' : ''}`}>{n.title}</span>
                  <span className="text-xs text-ink/50">{when(n.createdAt)}</span>
                </span>
                {n.body && <span className="mt-0.5 block text-sm text-ink/65">{n.body}</span>}
              </span>
              <span className="sr-only">{n.readAt ? 'Read' : 'Unread'}</span>
            </button>
          ))}
        </Card>
      )}
      {q.hasNextPage && <Button variant="secondary" className="w-full" loading={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>Show older</Button>}
    </div>
  );
}

/** Turn lock-screen alerts on or off for this phone. */
export function PhoneAlerts({ compact }: { compact?: boolean }) {
  const { state, busy, turnOn, turnOff } = usePush();
  if (state === 'loading' || state === 'server-off' || state === 'unsupported') return null;
  if (compact && state !== 'off') return null;

  const text: Record<string, { title: string; body: string }> = {
    off: { title: 'Get alerts on this phone', body: 'See confirmations and reminders on your lock screen, even when the app is closed.' },
    on: { title: 'Alerts are on for this phone', body: 'You can turn them off here at any time.' },
    denied: { title: 'Alerts are blocked on this phone', body: 'Allow notifications for Asher Reports in your phone settings, then come back here.' },
    'needs-install': { title: 'Install the app to get alerts', body: 'On iPhone, alerts only work from the Home Screen app. Tap Install at the top, then open the app from its icon.' },
  };
  const t = text[state];
  return (
    <Card className="brand-glow flex flex-wrap items-center gap-3">
      <div className="min-w-0 flex-1">
        <div className="font-medium">{t.title}</div>
        <div className="text-sm text-ink/60">{t.body}</div>
      </div>
      {state === 'off' && <Button loading={busy} onClick={turnOn}>Turn on alerts</Button>}
      {state === 'on' && !compact && <Button variant="secondary" loading={busy} onClick={turnOff}>Turn off</Button>}
    </Card>
  );
}
