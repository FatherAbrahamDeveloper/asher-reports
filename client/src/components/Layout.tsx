import { Link, NavLink, Outlet } from 'react-router';
import { Badge, Logo } from './ui';
import { InstallButton } from './InstallButton';
import { BRAND, RENAMY_LOGO, themeFor } from '../lib/brand';
import { ROLE_LABEL, useAuth } from '../lib/auth';

type Item = { to: string; label: string; icon: string; show: boolean; tone?: string };

export function Layout() {
  const { me, can, logout } = useAuth();
  if (!me) return null;
  const business = me.user.business;
  const logo = business ? BRAND[business].logo : RENAMY_LOGO;
  const compactLogo = business ? BRAND[business].mark : RENAMY_LOGO;
  const tone = business === 'STORE' ? 'store' : business === 'HOTEL' ? 'hotel' : 'renamy';
  const items: Item[] = [
    { to: '/', label: 'Home', icon: '⌂', show: true },
    { to: '/analytics', label: 'Analytics', icon: '📊', show: can('analytics.read') },
    { to: '/store', label: 'Store', icon: '🛒', show: can('store.read'), tone: 'text-store' },
    { to: '/hotel', label: 'Hotel', icon: '🛏', show: can('hotel.read'), tone: 'text-hotel' },
    { to: '/renamy', label: 'Renamy', icon: '🌿', show: can('renamy.read'), tone: 'text-renamy' },
    { to: '/imprest', label: 'Imprest', icon: '₦', show: can('imprest.read'), tone: 'text-mgmt' },
    { to: '/notes', label: 'Notes', icon: '📝', show: can('notes.use') },
    { to: '/accounts', label: 'Accounts', icon: '👥', show: can('users.read') },
    { to: '/profile', label: 'Profile', icon: '◎', show: true },
  ].filter((i) => i.show);

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium ${isActive ? 'bg-brand text-white' : 'text-ink/75 hover:bg-brand-soft'}`;

  return (
    <div className="flex min-h-full" data-theme={themeFor(business)}>
      <aside className="no-print hidden w-60 shrink-0 flex-col border-r border-ink/10 bg-white p-4 md:flex">
        <Logo src={logo} className="mb-6" />
        <nav className="flex-1 space-y-1">
          {items.map((i) => (
            <NavLink key={i.to} to={i.to} end={i.to === '/'} className={linkClass}>
              <span className="w-5 text-center" aria-hidden>{i.icon}</span>{i.label}
            </NavLink>
          ))}
        </nav>
        <button onClick={logout} className="mt-4 rounded-xl px-3 py-2 text-left text-sm text-ink/60 hover:bg-ink/5">Sign out</button>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-10 flex items-center justify-between border-b border-ink/10 bg-white/95 px-4 py-3 backdrop-blur" style={{ paddingTop: 'max(0.75rem, env(safe-area-inset-top))' }}>
          <Logo src={compactLogo} compact className="md:hidden" />
          <InstallButton className="ml-auto mr-3" />
          <Link to="/profile" className="ml-auto flex items-center gap-2 text-right" aria-label="Your profile">
            <div className="hidden text-sm font-medium sm:block">{me.user.fullName}</div>
            <span className="hidden sm:inline-flex"><Badge tone={tone}>{ROLE_LABEL[me.user.role]}</Badge></span>
            <span className="flex size-8 items-center justify-center rounded-full bg-brand text-sm font-semibold text-white">{me.user.fullName[0]}</span>
          </Link>
        </header>
        <main className="mx-auto w-full max-w-5xl flex-1 px-4 pb-28 pt-5 md:pb-10">
          <Outlet />
        </main>
      </div>

      <nav className="no-print fixed inset-x-0 bottom-0 z-20 flex border-t border-ink/10 bg-white md:hidden" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
        {mobileItems(items).map((i) => (
          <NavLink key={i.to} to={i.to} end={i.to === '/'}
            className={({ isActive }) => `flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] font-medium ${isActive ? 'text-brand' : 'text-ink/50'}`}>
            <span className="text-lg leading-none" aria-hidden>{i.icon}</span>{i.label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

/** Phones show at most 5 tabs; anything beyond goes under "More". */
function mobileItems(items: Item[]): Item[] {
  if (items.length <= 5) return items;
  const order = ['/', '/analytics', '/store', '/hotel', '/renamy'];
  const main = order.map((to) => items.find((i) => i.to === to)).filter((i): i is Item => !!i).slice(0, 4);
  return [...main, { to: '/more', label: 'More', icon: '☰', show: true }];
}
