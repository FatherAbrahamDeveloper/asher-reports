import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import type { ReactNode } from 'react';
import { Badge, Card } from '../components/ui';
import { SectionHeader } from '../components/SectionHeader';
import { Icon } from '../components/icons';
import { PhoneAlerts } from './NotificationsPage';
import { api } from '../lib/api';
import { useAuth, type Business } from '../lib/auth';
import { BRAND } from '../lib/brand';
import { naira } from '../lib/format';

type Company = { code: Business; name: string; businessDate: string };
type Today = {
  store: { submitted: boolean; system: number | null; transactions: number | null; missingDays: string[] };
  hotel: { total: number; bookings: number; submitted: boolean; missingDays: string[] };
  renamy: { onDuty: number; clockedIn: number; late: number; reports: number };
};

const SUBTITLE: Record<Business, string> = {
  STORE: "Today's store report",
  HOTEL: "Today's bookings and report",
  RENAMY: 'Duty calendar and daily work reports',
};

function greeting() {
  const h = Number(new Date().toLocaleString('en-GB', { hour: 'numeric', hour12: false, timeZone: 'Africa/Lagos' }));
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

export function HomePage() {
  const { me, can } = useAuth();
  const { data: companies } = useQuery({ queryKey: ['companies'], queryFn: () => api<Company[]>('/companies') });
  const { data: storeToday } = useQuery({
    queryKey: ['store', 'today'],
    queryFn: () => api<{ report: unknown | null }>('/store/reports/today'),
    enabled: can('store.read') && !can('analytics.read'),
  });
  const { data: today } = useQuery({
    queryKey: ['analytics', 'today'],
    queryFn: () => api<Today>('/analytics/today'),
    enabled: can('analytics.read'),
  });
  const monthStart = companies?.[0] ? `${companies[0].businessDate.slice(0, 8)}01` : '';
  const { data: imprest } = useQuery({
    queryKey: ['imprest', 'home', monthStart],
    queryFn: () => api<{ total: number; currentBalance: number }>(`/imprest/summary?from=${monthStart}&to=${companies![0].businessDate}`),
    enabled: can('imprest.read') && !!monthStart,
  });
  const first = me!.user.fullName.split(' ')[0];
  const date = companies?.[0] ? new Date(`${companies[0].businessDate}T12:00:00Z`) : null;
  const fmt = (o: Intl.DateTimeFormatOptions) => date?.toLocaleDateString('en-GB', { ...o, timeZone: 'UTC' });

  function detail(code: Business): { status?: ReactNode; figure?: string; note?: string } {
    if (code === 'STORE') {
      const submitted = today ? today.store.submitted : storeToday ? !!storeToday.report : undefined;
      return {
        status: submitted === undefined ? undefined : submitted ? <Badge tone="good">Submitted</Badge> : <Badge tone="warn">Not submitted yet</Badge>,
        figure: today?.store.system != null ? naira(today.store.system) : undefined,
        note: today?.store.transactions != null ? `${today.store.transactions} transactions` : undefined,
      };
    }
    if (code === 'HOTEL' && today) {
      return {
        status: today.hotel.submitted ? <Badge tone="good">Day closed</Badge> : <Badge tone="neutral">Day open</Badge>,
        figure: naira(today.hotel.total),
        note: `${today.hotel.bookings} booking${today.hotel.bookings === 1 ? '' : 's'}`,
      };
    }
    if (code === 'RENAMY' && today) {
      return {
        status: today.renamy.late > 0 ? <Badge tone="warn">{today.renamy.late} late</Badge> : undefined,
        figure: today.renamy.onDuty ? `${today.renamy.clockedIn} of ${today.renamy.onDuty}` : String(today.renamy.clockedIn),
        note: today.renamy.onDuty
          ? `On duty and clocked in · ${today.renamy.reports} work report${today.renamy.reports === 1 ? '' : 's'}`
          : `Clocked in · no one on the duty calendar today`,
      };
    }
    return {};
  }

  return (
    <div className="space-y-8">
      <header>
        {date && (
          <p className="font-display text-[2.6rem] font-semibold leading-none tracking-tight sm:text-6xl">
            <span className="block text-base font-medium tracking-normal text-ink/50 sm:text-lg">{fmt({ weekday: 'long' })}</span>
            {fmt({ day: 'numeric', month: 'long' })}
          </p>
        )}
        <h1 className="mt-3 font-sans text-lg font-medium text-ink/75">{greeting()}, {first}</h1>
      </header>

      <PhoneAlerts compact />

      <div className="space-y-3">
        {companies?.map((c) => {
          const d = detail(c.code);
          return (
            <Link key={c.code} to={BRAND[c.code].path} data-theme={BRAND[c.code].theme} className="group block">
              <Card className="brand-glow relative flex items-center gap-4 overflow-hidden transition group-hover:border-brand/40">
                <span className="absolute inset-y-4 left-0 w-1 rounded-r-full bg-brand" aria-hidden />
                <img src={BRAND[c.code].logo} alt="" className="logo-plate ml-1 h-11 w-16 shrink-0 object-contain sm:w-20" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-display text-[1.05rem] font-semibold">{c.code === 'RENAMY' ? 'Renamy' : c.name}</span>
                    {d.status}
                  </div>
                  <div className="mt-0.5 text-sm text-ink/55">{d.note ?? SUBTITLE[c.code]}</div>
                </div>
                {d.figure && <div className="tabular shrink-0 text-right font-display text-xl font-semibold text-brand sm:text-2xl">{d.figure}</div>}
                <svg viewBox="0 0 24 24" className="size-5 shrink-0 text-ink/30 transition group-hover:translate-x-0.5 group-hover:text-brand" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><path d="m9 6 6 6-6 6" /></svg>
              </Card>
            </Link>
          );
        })}

        {imprest && (
          <Link to="/imprest" data-theme="renamy" className="group block">
            <Card className="brand-glow relative flex items-center gap-4 overflow-hidden transition group-hover:border-brand/40">
              <span className={`absolute inset-y-4 left-0 w-1 rounded-r-full ${imprest.currentBalance < 0 ? 'bg-red-700' : 'bg-brand'}`} aria-hidden />
              <span className="ml-1 flex h-11 w-16 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand sm:w-20"><Icon name="imprest" className="size-6" /></span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-display text-[1.05rem] font-semibold">Imprest book</span>
                  {imprest.currentBalance < 0 && <Badge tone="bad">In debt</Badge>}
                </div>
                <div className="mt-0.5 text-sm text-ink/55">{naira(imprest.total)} spent this month</div>
              </div>
              <div className="shrink-0 text-right">
                <div className={`tabular font-display text-xl font-semibold sm:text-2xl ${imprest.currentBalance < 0 ? 'text-red-700' : 'text-brand'}`}>{naira(imprest.currentBalance)}</div>
                <div className="text-xs text-ink/50">{imprest.currentBalance < 0 ? 'owed' : 'balance'}</div>
              </div>
              <svg viewBox="0 0 24 24" className="size-5 shrink-0 text-ink/30 transition group-hover:translate-x-0.5 group-hover:text-brand" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><path d="m9 6 6 6-6 6" /></svg>
            </Card>
          </Link>
        )}
      </div>
    </div>
  );
}

export function ComingSoon({ business, children }: { business: Business; children: React.ReactNode }) {
  return (
    <div data-theme={BRAND[business].theme} className="space-y-4">
      <SectionHeader business={business} />
      <Card><p className="text-ink/70">{children}</p></Card>
    </div>
  );
}
