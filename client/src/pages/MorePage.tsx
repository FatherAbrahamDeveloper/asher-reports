import { Link } from 'react-router';
import { Card, ModeToggle } from '../components/ui';
import { Icon, type IconName } from '../components/icons';
import { useAuth } from '../lib/auth';
import { useMode } from '../lib/theme';

/** On phones, menu items that don't fit in the bottom bar live here. */
export function MorePage() {
  const { can, logout } = useAuth();
  const { mode } = useMode();
  const links: { to: string; label: string; icon: IconName; show: boolean }[] = [
    { to: '/renamy', label: 'Renamy', icon: 'renamy' as const, show: can('renamy.read') },
    { to: '/store', label: 'Asher Superstores', icon: 'store' as const, show: can('store.read') },
    { to: '/hotel', label: 'Asher Hotel and Suites', icon: 'hotel' as const, show: can('hotel.read') },
    { to: '/imprest', label: 'Imprest book', icon: 'imprest' as const, show: can('imprest.read') },
    { to: '/notes', label: 'My notes', icon: 'notes' as const, show: can('notes.use') },
    { to: '/accounts', label: 'Staff accounts', icon: 'accounts' as const, show: can('users.read') },
    { to: '/activity', label: 'Activity log', icon: 'activity' as const, show: can('audit.read') },
    { to: '/profile', label: 'Profile and password', icon: 'profile' as const, show: true },
  ].filter((l) => l.show);
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">More</h1>
      <Card className="divide-y divide-[var(--line)] p-0 sm:p-0">
        {links.map((l) => (
          <Link key={l.to} to={l.to} className="flex items-center gap-3.5 px-4 py-3.5 font-medium hover:bg-ink/5">
            <span className="flex size-9 items-center justify-center rounded-xl bg-brand-soft text-brand"><Icon name={l.icon} className="size-[18px]" /></span>
            {l.label}
          </Link>
        ))}
        <div className="flex items-center gap-3.5 px-4 py-3">
          <span className="flex-1 font-medium">{mode === 'dark' ? 'Night mode' : 'Day mode'}</span>
          <ModeToggle />
        </div>
      </Card>
      <button onClick={logout} className="w-full rounded-xl border border-line bg-surface py-3 font-medium text-ink/80">Sign out</button>
    </div>
  );
}
