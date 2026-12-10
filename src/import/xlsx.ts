/**
 * Minimal .xlsx reader → plain Grid. Reads cell VALUES only (cached results for formulas);
 * the facility-matrix parser uses input tabs, never Calc/Summary. Dates arrive as Excel
 * serial numbers and are converted by column in the parser. Legacy .xls (BIFF) is not read:
 * convert it, or use it for provenance only.
 */
import { unzipSync, strFromU8 } from 'fflate';
import type { Cell, Grid } from './facilityMatrix';

const decode = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&amp;/g, '&');

function textOf(xml: string): string {
  // Concatenate <t> runs (handles rich text), ignoring phonetic runs.
  const noPh = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  return [...noPh.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => decode(m[1]!)).join('');
}

function colIndex(ref: string): number {
  const letters = ref.match(/^[A-Z]+/)![0];
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export function readXlsx(data: ArrayBuffer | Uint8Array): Grid {
  const files = unzipSync(data instanceof Uint8Array ? data : new Uint8Array(data));
  const get = (p: string) => (files[p] ? strFromU8(files[p]!) : null);
  const shared = [...(get('xl/sharedStrings.xml') ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]!));
  const wbXml = get('xl/workbook.xml') ?? '';
  const rels = get('xl/_rels/workbook.xml.rels') ?? '';
  const relTarget = new Map([...rels.matchAll(/<Relationship\b([^>]*)\/?>/g)].map((m) => [m[1]!.match(/Id="([^"]+)"/)?.[1] ?? '', m[1]!.match(/Target="([^"]+)"/)?.[1] ?? '']));
  const grid: Grid = {};
  for (const m of wbXml.matchAll(/<sheet\b([^>]*)\/>/g)) {
    const attrs = m[1]!;
    const name = decode(attrs.match(/name="([^"]+)"/)?.[1] ?? '');
    const rid = attrs.match(/r:id="([^"]+)"/)?.[1] ?? '';
    let target = relTarget.get(rid) ?? '';
    target = target.startsWith('/') ? target.slice(1) : `xl/${target}`;
    const xml = get(target);
    if (!xml) continue;
    const rows: Cell[][] = [];
    for (const rm of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
      const r = Number(rm[1]!.match(/r="(\d+)"/)?.[1] ?? rows.length + 1) - 1;
      const cells: Cell[] = [];
      for (const cm of rm[2]!.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const a = cm[1]!;
        const ref = a.match(/r="([A-Z]+\d+)"/)?.[1];
        if (!ref) continue;
        const t = a.match(/\bt="([^"]+)"/)?.[1];
        const body = cm[2] ?? '';
        const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
        let val: Cell = null;
        if (t === 's' && v !== undefined) val = shared[Number(v)] ?? null;
        else if (t === 'inlineStr') val = textOf(body);
        else if (t === 'str') val = v !== undefined ? decode(v) : null;
        else if (t === 'b') val = v === '1';
        else if (t === 'e') val = null;
        else if (v !== undefined) val = Number(v);
        cells[colIndex(ref)] = val;
      }
      rows[r] = Array.from({ length: cells.length }, (_, i) => cells[i] ?? null);
    }
    grid[name] = Array.from({ length: rows.length }, (_, i) => rows[i] ?? []);
  }
  return grid;
}

export async function sha256Hex(data: ArrayBuffer | Uint8Array): Promise<string> {
  const buf = data instanceof Uint8Array ? data : new Uint8Array(data);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', buf as BufferSource);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
