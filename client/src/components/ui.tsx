import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost';
export function Button({ variant = 'primary', loading, className, children, disabled, ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; loading?: boolean }) {
  const styles: Record<Variant, string> = {
    primary: 'bg-brand text-white hover:bg-brand-dark',
    secondary: 'bg-white text-ink border border-ink/15 hover:bg-ink/5',
    danger: 'bg-red-700 text-white hover:bg-red-800',
    ghost: 'text-ink/70 hover:bg-ink/5',
  };
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={cx('inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2.5 font-medium transition disabled:opacity-50', styles[variant], className)}
    >
      {loading && <Spinner small />}
      {children}
    </button>
  );
}

export function Field({ label, error, hint, children }: { label: string; error?: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-ink/80">{label}</span>
      {children}
      {error ? <span className="mt-1 block text-sm text-red-700">{error}</span> : hint ? <span className="mt-1 block text-xs text-ink/55">{hint}</span> : null}
    </label>
  );
}

const fieldClass = 'w-full rounded-xl border border-ink/15 bg-white px-3.5 py-2.5 outline-none focus:border-brand focus:ring-2 focus:ring-brand/25';
export const Input = (p: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx(fieldClass, p.className)} />;
export const Select = (p: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cx(fieldClass, p.className)} />;

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx('rounded-2xl border border-ink/10 bg-white p-4 shadow-sm sm:p-5', className)}>{children}</div>;
}

export function Alert({ tone = 'error', children }: { tone?: 'error' | 'success' | 'info'; children: ReactNode }) {
  const t = { error: 'bg-red-50 text-red-800 border-red-200', success: 'bg-emerald-50 text-emerald-800 border-emerald-200', info: 'bg-mgmt-soft text-mgmt border-mgmt/20' }[tone];
  return <div role={tone === 'error' ? 'alert' : 'status'} className={cx('rounded-xl border px-3.5 py-2.5 text-sm', t)}>{children}</div>;
}

export function Spinner({ small }: { small?: boolean }) {
  return <span className={cx('inline-block animate-spin rounded-full border-2 border-current border-r-transparent', small ? 'size-4' : 'size-6')} aria-label="Loading" />;
}

export function FullPageSpinner() {
  return <div className="flex h-full items-center justify-center text-ink/60"><Spinner /></div>;
}

export type BadgeTone = 'neutral' | 'store' | 'hotel' | 'renamy' | 'mgmt' | 'warn' | 'bad' | 'good';
export function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: BadgeTone }) {
  const t = {
    neutral: 'bg-ink/5 text-ink/70', store: 'bg-store-soft text-store', hotel: 'bg-hotel-soft text-hotel', renamy: 'bg-renamy-soft text-renamy', mgmt: 'bg-mgmt-soft text-mgmt',
    warn: 'bg-amber-100 text-amber-800', bad: 'bg-red-100 text-red-800', good: 'bg-emerald-100 text-emerald-800',
  }[tone];
  return <span className={cx('inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium', t)}>{children}</span>;
}

/** App name with the right logo: Renamy by default, or the staff member's own business. */
export function Logo({ src = '/brand/renamy.png', className, compact }: { src?: string; className?: string; compact?: boolean }) {
  return (
    <div className={cx('flex items-center gap-3', className)}>
      <img src={src} alt="" className={cx('w-auto object-contain', compact ? 'h-8 max-w-28' : 'h-11 max-w-40')} />
      <div className={cx('border-l border-ink/15 pl-3 font-semibold leading-tight tracking-wide text-ink/80', compact ? 'text-sm' : '')}>Reports</div>
    </div>
  );
}
