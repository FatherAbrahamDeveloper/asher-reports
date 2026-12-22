import type { ReactNode } from 'react';
import type { Business } from '../lib/auth';
import { BRAND } from '../lib/brand';

/** Top of each business section: its logo and name, in its own colours. */
export function SectionHeader({ business, subtitle, children }: { business: Business; subtitle?: ReactNode; children?: ReactNode }) {
  const b = BRAND[business];
  return (
    <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-ink/10 bg-white p-4 shadow-sm">
      <img src={b.logo} alt={b.name} className="h-14 w-auto max-w-36 object-contain" />
      <div className="min-w-0 flex-1">
        <h1 className="text-lg font-semibold text-brand">{b.name}</h1>
        {subtitle && <div className="text-sm text-ink/60">{subtitle}</div>}
      </div>
      {children}
    </div>
  );
}
