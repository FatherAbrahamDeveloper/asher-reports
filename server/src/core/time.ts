// All business dates are worked out in Lagos time on the server, never on the phone.
export const TZ = 'Africa/Lagos';

/** Calendar date (YYYY-MM-DD) in Lagos for the given instant. */
export function lagosDate(at: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** "SUNDAY DEC 20TH 2026" (store style) or "SUNDAY DECEMBER 20TH 2026" (hotel style). */
export function reportDateLabel(isoDate: string, monthStyle: 'short' | 'long'): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  const weekday = d.toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' });
  const month = d.toLocaleDateString('en-GB', { month: monthStyle, timeZone: 'UTC' });
  const day = d.getUTCDate();
  const suffix = day % 10 === 1 && day !== 11 ? 'ST' : day % 10 === 2 && day !== 12 ? 'ND' : day % 10 === 3 && day !== 13 ? 'RD' : 'TH';
  return `${weekday} ${month} ${day}${suffix} ${d.getUTCFullYear()}`.toUpperCase();
}
