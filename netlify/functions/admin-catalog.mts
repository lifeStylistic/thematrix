import type { Config } from '@netlify/functions';
import { z } from 'zod';
import { caller, handle, HttpError, ok, requireAdmin } from '../../src/server/context';
import { productSchema, scopeSchema } from '../../src/schema';

// Edits the WORKING catalog. Changes reach calculations only when a price revision is
// published (the publish step freezes products + scopes with the prices).
const input = z.discriminatedUnion('kind', [z.object({ kind: z.literal('product'), item: productSchema }), z.object({ kind: z.literal('scope'), item: scopeSchema })]);

export default (req: Request) =>
  handle(async () => {
    const c = await caller(req);
    requireAdmin(c);
    const b = input.parse(await req.json());
    const table = b.kind === 'product' ? 'products' : 'work_scopes';
    const { error } = await c.sb.from(table).upsert({ id: b.item.id, data: b.item, updated_at: new Date().toISOString() });
    if (error) throw new HttpError(400, error.message);
    return ok({ saved: b.item.id, note: 'Saved to the working catalog. Publish a price revision to apply it to plans.' });
  });

export const config: Config = { path: '/api/admin-catalog', method: 'POST' };
