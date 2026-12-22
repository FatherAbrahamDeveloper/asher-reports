import { Input } from './ui';

/** Whole-number entry for naira amounts and counts. Shows thousands separators, keeps the raw number. */
export function MoneyInput({ value, onChange, allowNegative, naira = true, ...rest }: {
  value: string; onChange: (v: string) => void; allowNegative?: boolean; naira?: boolean;
  id?: string; placeholder?: string; disabled?: boolean; 'aria-invalid'?: boolean;
}) {
  const display = value === '' || value === '-' ? value : Number(value).toLocaleString('en-NG');
  return (
    <div className="relative">
      {naira && <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink/45">₦</span>}
      <Input
        {...rest}
        inputMode={allowNegative ? 'text' : 'numeric'}
        className={`text-right font-medium tabular-nums ${naira ? 'pl-8' : ''}`}
        value={display}
        onChange={(e) => {
          let raw = e.target.value.replace(/[^\d-]/g, '');
          raw = allowNegative ? raw.replace(/(?!^)-/g, '') : raw.replace(/-/g, '');
          raw = raw.replace(/^(-?)0+(\d)/, '$1$2');
          if (raw.replace('-', '').length > 10) return;
          onChange(raw);
        }}
      />
    </div>
  );
}

export const toNumber = (v: string) => (v === '' || v === '-' ? null : Number(v));
