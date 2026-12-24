import type { ReactNode } from 'react';
import type { Business } from '../lib/auth';
import { BRAND } from '../lib/brand';

/** Top of each business section: its logo and name, in its own colours. */
export function SectionHeader({ business, subtitle, children }: { business: Business; subtitle?: ReactNode; children?: ReactNode }) {
  const b = BRAND[business];
  return (
    <div className="brand-glow flex flex-wrap items-center gap-4 rounded-[1.25rem] border border-line bg-surface p-4 sm:p-5">
      <img src={b.logo} alt={b.name} className="logo-plate h-12 w-auto max-w-32 object-contain sm:h-14" />
      <div className="min-w-0 flex-1">
        <h1 className="text-xl font-semibold sm:text-2xl">{b.name}</h1>
        {subtitle && <div className="mt-0.5 text-sm text-ink/60">{subtitle}</div>}
      </div>
      {children}
    </div>
  );
}
