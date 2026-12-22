import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Badge, Card } from '../components/ui';
import { SectionHeader } from '../components/SectionHeader';
import { api } from '../lib/api';
import { useAuth, type Business } from '../lib/auth';
import { BRAND } from '../lib/brand';
import { longDate } from '../lib/format';

type Company = { code: Business; name: string; businessDate: string };

const SUBTITLE: Record<Business, string> = {
  STORE: "Today's store report",
  HOTEL: "Today's bookings and report",
  RENAMY: 'Duty calendar and daily work reports',
};

export function HomePage() {
  const { me, can } = useAuth();
  const { data: companies } = useQuery({ queryKey: ['companies'], queryFn: () => api<Company[]>('/companies') });
  const { data: storeToday } = useQuery({
    queryKey: ['store', 'today'],
    queryFn: () => api<{ report: unknown | null }>('/store/reports/today'),
    enabled: can('store.read'),
  });
  const first = me!.user.fullName.split(' ')[0];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold">Hello, {first}</h1>
        {companies?.[0] && <p className="text-sm text-ink/60">{longDate(companies[0].businessDate)}</p>}
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {companies?.map((c) => (
          <Link key={c.code} to={BRAND[c.code].path} data-theme={BRAND[c.code].theme}>
            <Card className="flex h-full items-center gap-4 border-l-4 border-l-brand transition hover:shadow-md">
              <img src={BRAND[c.code].logo} alt="" className="h-12 w-20 shrink-0 object-contain" />
              <div className="min-w-0">
                <div className="font-semibold text-brand">{c.code === 'RENAMY' ? 'Renamy' : c.name}</div>
                <div className="text-sm text-ink/65">{SUBTITLE[c.code]}</div>
                {c.code === 'STORE' && storeToday && (
                  <div className="mt-1">{storeToday.report ? <Badge tone="good">Today's report submitted</Badge> : <Badge tone="warn">Not submitted yet</Badge>}</div>
                )}
              </div>
            </Card>
          </Link>
        ))}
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
