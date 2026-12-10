import type { Range, Unit } from './types';

/** Valid conversions only. 1 SY = 9 SF. LF, EA (courts) and LS never convert. */
const TO_SF: Partial<Record<Unit, number>> = { SF: 1, SY: 9 };

export function canConvert(from: Unit, to: Unit): boolean {
  if (from === to) return true;
  return TO_SF[from] !== undefined && TO_SF[to] !== undefined;
}

export function convertQuantity(value: number, from: Unit, to: Unit): number {
  if (from === to) return value;
  const a = TO_SF[from];
  const b = TO_SF[to];
  if (a === undefined || b === undefined) {
    throw new Error(`Cannot convert ${from} to ${to}`);
  }
  return (value * a) / b;
}

export const UNIT_LABEL: Record<Unit, string> = {
  SF: 'sq ft',
  SY: 'sq yd',
  LF: 'linear ft',
  EA: 'each',
  LS: 'lump sum',
};

export const ZERO: Range = { low: 0, base: 0, high: 0 };

export function r(low: number, base: number, high: number): Range {
  return { low, base, high };
}

export function point(v: number): Range {
  return { low: v, base: v, high: v };
}

export function addR(a: Range, b: Range): Range {
  return { low: a.low + b.low, base: a.base + b.base, high: a.high + b.high };
}

export function scaleR(a: Range, k: number): Range {
  return { low: a.low * k, base: a.base * k, high: a.high * k };
}

/** Round to cents to keep the ledger reconcilable. */
export function cents(v: number): number {
  return Math.round(v * 100) / 100;
}

export function centsR(a: Range): Range {
  return { low: cents(a.low), base: cents(a.base), high: cents(a.high) };
}
