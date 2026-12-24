import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react';
import { useMode } from '../lib/theme';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost';
export function Button({ variant = 'primary', loading, className, children, disabled, ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; loading?: boolean }) {
  const styles: Record<Variant, string> = {
    primary: 'bg-brand text-on-brand hover:bg-brand-dark shadow-[0_6px_20px_-8px_var(--brand)]',
    secondary: 'bg-raised text-ink border border-line hover:border-ink/25',
    danger: 'bg-red-700 text-white hover:bg-red-800 dark:bg-red-200 dark:text-red-800 dark:hover:bg-red-300',
    ghost: 'text-ink/70 hover:bg-ink/5',
  };
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={cx('inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 py-2.5 font-semibold transition active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100', styles[variant], className)}
    >
      {loading && <Spinner small />}
      {children}
    </button>
  );
}

export function Field({ label, error, hint, children }: { label: string; error?: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-ink/75">{label}</span>
      {children}
      {error ? <span className="mt-1 block text-sm text-red-700">{error}</span> : hint ? <span className="mt-1 block text-xs text-ink/55">{hint}</span> : null}
    </label>
  );
}

const fieldClass = 'w-full rounded-xl border border-line bg-raised px-3.5 py-2.5 text-ink placeholder:text-ink/35 outline-none transition focus:border-brand focus:bg-surface focus:ring-4 focus:ring-brand/15';
export const Input = (p: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx(fieldClass, p.className)} />;
export const Select = (p: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cx(fieldClass, p.className)} />;

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cx('rounded-[1.25rem] border border-line bg-surface p-4 shadow-[0_1px_0_0_rgb(255_255_255/0.04)_inset,0_12px_32px_-24px_rgb(0_0_0/0.45)] sm:p-5', className)}>
      {children}
    </div>
  );
}

export function Alert({ tone = 'error', children }: { tone?: 'error' | 'success' | 'info'; children: ReactNode }) {
  const t = { error: 'bg-red-50 text-red-800 border-red-200', success: 'bg-emerald-50 text-emerald-800 border-emerald-200', info: 'bg-brand-soft text-brand border-brand/25' }[tone];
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
    neutral: 'bg-ink/8 text-ink/70', store: 'bg-store-soft text-store', hotel: 'bg-hotel-soft text-hotel', renamy: 'bg-renamy-soft text-renamy', mgmt: 'bg-mgmt-soft text-mgmt',
    warn: 'bg-amber-100 text-amber-800', bad: 'bg-red-100 text-red-800', good: 'bg-emerald-100 text-emerald-800',
  }[tone];
  return <span className={cx('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold', t)}>{children}</span>;
}

/** App name with the right logo: Renamy by default, or the staff member's own business. */
export function Logo({ src = '/brand/renamy.png', className, compact }: { src?: string; className?: string; compact?: boolean }) {
  return (
    <div className={cx('flex items-center gap-3', className)}>
      <img src={src} alt="" className={cx('logo-plate w-auto object-contain', compact ? 'h-8 max-w-28' : 'h-11 max-w-40')} />
      <div className={cx('font-display font-semibold leading-tight text-ink/85', compact ? 'text-sm' : 'text-lg')}>Reports</div>
    </div>
  );
}

/** Night / day switch. */
export function ModeToggle({ className }: { className?: string }) {
  const { mode, toggle } = useMode();
  const dark = mode === 'dark';
  return (
    <button type="button" onClick={toggle} aria-label={dark ? 'Switch to day mode' : 'Switch to night mode'} title={dark ? 'Day mode' : 'Night mode'}
      className={cx('flex size-9 items-center justify-center rounded-full border border-line bg-raised text-ink/80 transition hover:text-ink', className)}>
      {dark ? (
        <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
          <circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />
        </svg>
      )}
    </button>
  );
}
