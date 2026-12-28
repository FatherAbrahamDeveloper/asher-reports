import { Link, NavLink, Outlet } from 'react-router';
import { Logo, ModeToggle } from './ui';
import { InstallButton } from './InstallButton';
import { Icon, type IconName } from './icons';
import { BRAND, RENAMY_LOGO, themeFor } from '../lib/brand';
import { ROLE_LABEL, useAuth } from '../lib/auth';
import { useUnread } from '../lib/notifications';

type Item = { to: string; label: string; icon: IconName; show: boolean };

export function Layout() {
  const { me, can, logout } = useAuth();
  const { data: unread } = useUnread(!!me);
  if (!me) return null;
  const business = me.user.business;
  const logo = business ? BRAND[business].logo : RENAMY_LOGO;
  const compactLogo = business ? BRAND[business].mark : RENAMY_LOGO;
  const items: Item[] = [
    { to: '/', label: 'Home', icon: 'home' as const, show: true },
    { to: '/analytics', label: 'Analytics', icon: 'analytics' as const, show: can('analytics.read') },
    { to: '/store', label: 'Store', icon: 'store' as const, show: can('store.read') },
    { to: '/hotel', label: 'Hotel', icon: 'hotel' as const, show: can('hotel.read') },
    { to: '/renamy', label: 'Renamy', icon: 'renamy' as const, show: can('renamy.read') },
    { to: '/imprest', label: 'Imprest', icon: 'imprest' as const, show: can('imprest.read') },
    { to: '/notes', label: 'Notes', icon: 'notes' as const, show: can('notes.use') },
    { to: '/accounts', label: 'Accounts', icon: 'accounts' as const, show: can('users.read') },
    { to: '/activity', label: 'Activity log', icon: 'activity' as const, show: can('audit.read') },
    { to: '/profile', label: 'Profile', icon: 'profile' as const, show: true },
  ].filter((i) => i.show);

  const linkClass = ({ isActive }: { isActive: boolean }) =>
    `group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${isActive ? 'bg-brand-soft text-brand' : 'text-ink/65 hover:bg-ink/5 hover:text-ink'}`;

  return (
    <div className="flex min-h-full" data-theme={themeFor(business)}>
      <aside className="no-print sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-line bg-surface/60 p-4 md:flex">
        <Logo src={logo} className="mb-8 px-1 pt-2" />
        <nav className="flex-1 space-y-0.5">
          {items.map((i) => (
            <NavLink key={i.to} to={i.to} end={i.to === '/'} className={linkClass}>
              <Icon name={i.icon} className="size-[19px] shrink-0" />{i.label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-4 flex items-center gap-2 border-t border-line pt-4">
          <button onClick={logout} className="flex flex-1 items-center gap-3 rounded-xl px-3 py-2 text-left text-sm text-ink/60 hover:bg-ink/5 hover:text-ink">
            <Icon name="logout" className="size-[18px]" />Sign out
          </button>
          <ModeToggle />
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-10 flex items-center gap-2 border-b border-line bg-paper/80 px-4 py-3 backdrop-blur-xl" style={{ paddingTop: 'max(0.75rem, env(safe-area-inset-top))' }}>
          <Logo src={compactLogo} compact className="min-w-0 md:hidden" />
          <div className="ml-auto flex items-center gap-2">
            <InstallButton />
            <NavLink to="/notifications" aria-label={unread?.unread ? `Notifications, ${unread.unread} unread` : 'Notifications'}
              className={({ isActive }) => `relative flex size-9 items-center justify-center rounded-full border border-line transition ${isActive ? 'bg-brand-soft text-brand' : 'bg-raised text-ink/80 hover:text-ink'}`}>
              <Icon name="bell" className="size-[18px]" />
              {!!unread?.unread && (
                <span className="absolute -right-1 -top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-brand px-1 text-[10px] font-bold text-on-brand ring-2 ring-paper">
                  {unread.unread > 99 ? '99+' : unread.unread}
                </span>
              )}
            </NavLink>
            <ModeToggle className="md:hidden" />
            <Link to="/profile" className="flex items-center gap-2.5 rounded-full py-0.5 pl-0.5 pr-0.5 text-right sm:pr-3 sm:hover:bg-ink/5" aria-label="Your profile">
              <span className="flex size-9 items-center justify-center rounded-full bg-brand font-display text-sm font-bold text-on-brand">{me.user.fullName[0]}</span>
              <span className="hidden leading-tight sm:block">
                <span className="block text-sm font-semibold">{me.user.fullName}</span>
                <span className="block text-xs text-ink/55">{ROLE_LABEL[me.user.role]}</span>
              </span>
            </Link>
          </div>
        </header>
        <main className="mx-auto w-full max-w-5xl flex-1 px-4 pb-32 pt-6 md:px-8 md:pb-12">
          <Outlet />
        </main>
      </div>

      <nav className="no-print fixed inset-x-3 z-20 flex rounded-2xl border border-line bg-surface/85 p-1 shadow-[0_16px_40px_-12px_rgb(0_0_0/0.5)] backdrop-blur-xl md:hidden"
        style={{ bottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
        {mobileItems(items).map((i) => (
          <NavLink key={i.to} to={i.to} end={i.to === '/'}
            className={({ isActive }) => `flex flex-1 flex-col items-center gap-1 rounded-xl py-2 text-[11px] font-semibold transition ${isActive ? 'bg-brand-soft text-brand' : 'text-ink/50'}`}>
            <Icon name={i.icon} className="size-[21px]" />{i.label}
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
  return [...main, { to: '/more', label: 'More', icon: 'more', show: true }];
}
