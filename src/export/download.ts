import type { ExportInput } from './model';
import { fileBase } from './model';

function save(bytes: Uint8Array, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Lazy-loads the export libraries so they stay out of the main bundle. */
export async function downloadPdf(x: ExportInput) {
  const { buildPdf } = await import('./pdf');
  save(buildPdf(x), `${fileBase(x)}.pdf`, 'application/pdf');
}
export async function downloadExcel(x: ExportInput) {
  const { buildWorkbook } = await import('./excel');
  save(await buildWorkbook(x), `${fileBase(x)}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}
