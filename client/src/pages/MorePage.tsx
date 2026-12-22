import { Link } from 'react-router';
import { Card } from '../components/ui';
import { useAuth } from '../lib/auth';

/** On phones, menu items that don't fit in the bottom bar live here. */
export function MorePage() {
  const { can, logout } = useAuth();
  const links = [
    { to: '/renamy', label: 'Renamy', icon: '🌿', show: can('renamy.read') },
    { to: '/store', label: 'Asher Superstores', icon: '🛒', show: can('store.read') },
    { to: '/hotel', label: 'Asher Hotel and Suites', icon: '🛏', show: can('hotel.read') },
    { to: '/imprest', label: 'Imprest book', icon: '₦', show: can('imprest.read') },
    { to: '/notes', label: 'My notes', icon: '📝', show: can('notes.use') },
    { to: '/accounts', label: 'Staff accounts', icon: '👥', show: can('users.read') },
    { to: '/profile', label: 'Profile and password', icon: '◎', show: true },
  ].filter((l) => l.show);
  return (
    <div className="space-y-3">
      <h1 className="text-xl font-semibold">More</h1>
      <Card className="divide-y divide-ink/10 p-0 sm:p-0">
        {links.map((l) => (
          <Link key={l.to} to={l.to} className="flex items-center gap-3 px-4 py-3.5 font-medium hover:bg-brand-soft">
            <span className="w-6 text-center" aria-hidden>{l.icon}</span>{l.label}
          </Link>
        ))}
      </Card>
      <button onClick={logout} className="w-full rounded-xl border border-ink/15 bg-white py-3 font-medium">Sign out</button>
    </div>
  );
}
