import type { Business } from './auth';

export type Theme = 'renamy' | 'store' | 'hotel';
export const BRAND: Record<Business, { name: string; short: string; logo: string; mark: string; theme: Theme; path: string }> = {
  STORE: { name: 'Asher Superstores', short: 'Store', logo: '/brand/asher-store.png', mark: '/brand/asher-store-mark.png', theme: 'store', path: '/store' },
  HOTEL: { name: 'Asher Hotel and Suites', short: 'Hotel', logo: '/brand/asher-hotel.png', mark: '/brand/asher-hotel.png', theme: 'hotel', path: '/hotel' },
  RENAMY: { name: 'Renamy Global Resources', short: 'Renamy', logo: '/brand/renamy.png', mark: '/brand/renamy.png', theme: 'renamy', path: '/renamy' },
};
export const RENAMY_LOGO = '/brand/renamy.png';
export const themeFor = (b: Business | null | undefined): Theme => (b ? BRAND[b].theme : 'renamy');
