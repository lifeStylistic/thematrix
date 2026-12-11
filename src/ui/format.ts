import type { DataStatus, SurfaceCategory, WorkType } from '../engine/types';

const usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
export const money = (v: number | null | undefined): string => (v === null || v === undefined || Number.isNaN(v) ? '—' : usd0.format(Math.round(v)));
export const moneyShort = (v: number | null | undefined): string => {
  if (v === null || v === undefined) return '—';
  const a = Math.abs(v);
  if (a >= 1e6) return `${v < 0 ? '-' : ''}$${(a / 1e6).toFixed(a >= 1e7 ? 1 : 2)}M`;
  if (a >= 1e3) return `${v < 0 ? '-' : ''}$${Math.round(a / 1e3)}K`;
  return money(v);
};
export const pct = (v: number | null | undefined, digits = 1): string => (v === null || v === undefined ? '—' : `${(v * 100).toFixed(digits)}%`);
export const num = (v: number | null | undefined): string => (v === null || v === undefined ? '—' : new Intl.NumberFormat('en-US').format(v));
export const dateOnly = (iso: string | null | undefined): string => (iso ? new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
export const dateTime = (iso: string | null | undefined): string => (iso ? new Date(iso).toLocaleString('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—');

export const CATEGORY_LABEL: Record<SurfaceCategory, string> = { track: 'Running track', turf: 'Synthetic turf', court: 'Courts', gym_floor: 'Gym floor', other: 'Other' };
export const WORK_LABEL: Record<WorkType, string> = {
  inspection: 'Inspection', cleaning: 'Cleaning', repair: 'Repair', restripe: 'Restripe', wash_restripe: 'Wash & restripe', resurface: 'Resurface', replacement: 'Replacement', removal: 'Removal',
};
export const STATUS_LABEL: Record<DataStatus, string> = { approved: 'Approved', placeholder: 'Placeholder', historical: 'Historical', synthetic: 'Synthetic demo', unknown: 'Unknown', proposed: 'Proposed, awaiting approval' };

/** Colors per cost category, shared by charts and the timeline so they read as one system. */
// Validated categorical order (dataviz validate_palette.js, light surface): Beynon red, blue, FieldTurf green, purple.
// Red and green are kept apart so the stack reads under red-green colour blindness.
export const COST_COLORS = { capital: '#B20838', maintenance: '#1F6FD1', operating: '#007E2D', allowance: '#8E5BC8' } as const;
