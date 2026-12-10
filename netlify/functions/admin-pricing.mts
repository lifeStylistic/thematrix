import type { Config } from '@netlify/functions';
import { z } from 'zod';
import { caller, handle, HttpError, ok, recalcAll, requireAdmin } from '../../src/server/context';
import { priceBookContentSchema, validatePriceBook } from '../../src/schema';
import type { Product, WorkScope } from '../../src/engine/types';

const input = z.discriminatedUnion('action', [
  z.object({ action: z.literal('save-draft'), id: z.string().uuid().nullable(), content: priceBookContentSchema, notes: z.string().max(2000) }),
  z.object({ action: z.literal('publish'), id: z.string().uuid(), summary: z.string().min(3).max(2000) }),
  z.object({ action: z.literal('publish-content'), content: priceBookContentSchema, summary: z.string().min(3).max(2000) }),
  z.object({ action: z.literal('recalculate') }),
]);

export default (req: Request) =>
  handle(async () => {
    const c = await caller(req);
    requireAdmin(c);
    const body = input.parse(await req.json());
    if (body.action === 'recalculate') return ok({ recalculated: await recalcAll(c.sb) });
    if (body.action === 'save-draft') {
      if (body.id) {
        const { error } = await c.sb.from('price_books').update({ content: body.content, notes: body.notes }).eq('id', body.id).eq('status', 'draft');
        if (error) throw new HttpError(400, error.message);
        return ok({ id: body.id });
      }
      const { data, error } = await c.sb.from('price_books').insert({ status: 'draft', content: body.content, notes: body.notes }).select('id').single();
      if (error) throw new HttpError(400, error.message);
      return ok({ id: data.id });
    }
    let draftId: string;
    if (body.action === 'publish-content') {
      const { data, error } = await c.sb.from('price_books').insert({ status: 'draft', content: body.content, notes: 'Published from source file via Claude' }).select('id').single();
      if (error) throw new HttpError(400, error.message);
      draftId = data.id;
    } else draftId = body.id;
    // Validate the draft against the CURRENT working catalog that will be frozen with it.
    const [{ data: draft }, { data: prods }, { data: scopes }] = await Promise.all([
      c.sb.from('price_books').select('content').eq('id', draftId).single(),
      c.sb.from('products').select('data'),
      c.sb.from('work_scopes').select('data'),
    ]);
    const content = priceBookContentSchema.parse(draft?.content);
    const errs = validatePriceBook({ ...content, products: (prods ?? []).map((p: { data: Product }) => p.data), scopes: (scopes ?? []).map((s: { data: WorkScope }) => s.data) } as never);
    if (errs.length) throw new HttpError(400, `Not published:\n${errs.join('\n')}`);
    const { data: revision, error } = await c.sb.rpc('dfp_publish_price_book', { p_draft: draftId, p_summary: { summary: body.summary } });
    if (error) throw new HttpError(400, error.message);
    // Refresh every saved scenario against the new revision (choices are untouched).
    const recalculated = await recalcAll(c.sb);
    return ok({ revision, recalculated });
  });

export const config: Config = { path: '/api/admin-pricing', method: 'POST' };
