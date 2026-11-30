// The tier's ready sets of a line's item, read in the shape the hybrid search returns.
import assert from 'node:assert/strict';
import { searchReadySets, withWordMatches } from '../server/repositories/supabaseCatalogRepo.js';

let n = 0;
const check = async (name, fn) => { await fn(); n++; console.log(`  ✓ ${name}`); };

await check('asks for sets of the item in the tier among verified brands, and maps them like search rows', async () => {
  const calls = [];
  const q = {
    select(cols) { calls.push(['select', cols.includes('catalog_brands!inner')]); return this; },
    eq(c, v) { calls.push(['eq', c, v]); return this; },
    in(c, v) { calls.push(['in', c, v]); return this; },
    limit() { return this; },
    then(resolve) {
      resolve({ data: [{ id: 'p1', model: 'NOVA O L-Desk Set', description: 'Ready set: 1 × desk', price: 0, item_type: 'l-desk', item_shape: 'l', item_seats: 1, catalog_brands: { name: 'NARBUTAS', slug: 'narbutas', budget_tier: 'mid', logo_url: '', status: 'verified' } }], error: null });
    },
  };
  const client = { from: (t) => { calls.push(['from', t]); return q; } };
  const rows = await searchReadySets({ client, tier: 'mid', itemKinds: ['l-desk'], brandSlugs: ['narbutas'] });
  assert.deepEqual(calls.filter((c) => c[0] !== 'select'), [
    ['from', 'catalog_products'], ['eq', 'item_tag_source', 'set'], ['in', 'item_type', ['l-desk']], ['eq', 'catalog_brands.status', 'verified'],
    ['eq', 'catalog_brands.budget_tier', 'mid'], ['in', 'catalog_brands.slug', ['narbutas']],
  ]);
  assert.equal(rows[0].product_id, 'p1');
  assert.equal(rows[0].brand_name, 'NARBUTAS');
  assert.equal(rows[0].item_type, 'l-desk');
  assert.deepEqual(await searchReadySets({ client, itemKinds: [] }), []);
});

await check('products with no search vector yet still reach the line through a words-only search of its item', () => {
  const vector = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map((id) => ({ product_id: id }));
  const words = ['d1', 'h2', 'd2', 'd3', 'd4'].map((id) => ({ product_id: id }));
  assert.deepEqual(withWordMatches(vector, words, 6).map((r) => r.product_id), ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'd1', 'd2', 'd3']);
  assert.equal(withWordMatches(vector, [{ product_id: 'h1' }], 6), vector);
  assert.deepEqual(withWordMatches([], [{ product_id: 'd1' }], 6).map((r) => r.product_id), ['d1']);
});

console.log(`\n${n} ready-set checks passed`);
