// Catalogue review: matches are queued for an admin; only approved entries are written.
import assert from 'node:assert/strict';
import { isCatalogAdmin, requireCatalogAdmin, queueCatalogChange, decide } from '../server/catalogReview.js';

/** A tiny stand-in for the Supabase query builder over one in-memory table. */
function fakeDb(rows = [], { admins = [], fail = false } = {}) {
  const tables = { catalog_review_queue: rows, catalog_admins: admins.map((user_id) => ({ user_id })) };
  return {
    from(name) {
      const t = tables[name];
      let filters = [], patch = null, insert = null;
      const q = {
        select() { return q; }, eq(k, v) { filters.push((r) => r[k] === v); return q; }, in(k, vs) { filters.push((r) => vs.includes(r[k])); return q; },
        update(p) { patch = p; return q; }, insert(r) { insert = r; return q; },
        maybeSingle() { return q.then((res) => ({ ...res, data: res.data?.[0] || null })); },
        then(resolve, reject) {
          if (fail) return Promise.resolve({ data: null, error: new Error('db down') }).then(resolve, reject);
          if (insert) { const key = `${insert.brand} ${insert.model}`.toLowerCase().replace(/\s+/g, ' '); t.push({ id: `id${t.length + 1}`, model_key: key, ...insert }); return Promise.resolve({ error: null }).then(resolve, reject); }
          const hit = t.filter((r) => filters.every((f) => f(r)));
          if (patch) hit.forEach((r) => Object.assign(r, patch));
          return Promise.resolve({ data: hit, error: null }).then(resolve, reject);
        },
      };
      return q;
    },
    tables,
  };
}

let n = 0;
const check = async (name, fn) => { await fn(); n++; console.log(`  ✓ ${name}`); };

await check('a found product is queued, and finding it again refreshes the same entry', async () => {
  const db = fakeDb();
  assert.deepEqual(await queueCatalogChange({ kind: 'new_product', brand: 'NARBUTAS', payload: { model: 'Nova Wood', price: 1 } }, { db }), { queued: true });
  await queueCatalogChange({ kind: 'new_product', brand: 'NARBUTAS', payload: { model: 'Nova  Wood', price: 2 } }, { db });
  assert.equal(db.tables.catalog_review_queue.length, 1);
  assert.equal(db.tables.catalog_review_queue[0].payload.price, 2);
});
await check('when the queue cannot be reached the caller writes as before', async () => {
  assert.deepEqual(await queueCatalogChange({ kind: 'new_product', brand: 'X', payload: { model: 'Y' } }, { db: fakeDb([], { fail: true }) }), { queued: false });
});
await check('approving writes the entry and marks it; a failed write stays pending', async () => {
  const db = fakeDb([{ id: 'a', status: 'pending', kind: 'new_product', brand: 'B', payload: { model: 'ok' } }, { id: 'b', status: 'pending', kind: 'new_product', brand: 'B', payload: { model: 'bad' } }]);
  const written = [];
  const out = await decide(['a', 'b'], 'approved', { userId: 'u', apply: async (e) => { if (e.payload.model === 'bad') throw new Error('refused'); written.push(e.id); } }, { db });
  assert.deepEqual(out.done, ['a']); assert.equal(out.failed[0].id, 'b');
  assert.deepEqual(written, ['a']);
  assert.equal(db.tables.catalog_review_queue[0].status, 'approved'); assert.equal(db.tables.catalog_review_queue[1].status, 'pending');
});
await check('rejecting writes nothing', async () => {
  const db = fakeDb([{ id: 'a', status: 'pending', kind: 'new_brand', brand: 'C', payload: { name: 'C' } }]);
  let wrote = false;
  await decide(['a'], 'rejected', { userId: 'u', apply: async () => { wrote = true; } }, { db });
  assert.equal(wrote, false); assert.equal(db.tables.catalog_review_queue[0].status, 'rejected');
});
await check('admins come from the admin table or CATALOG_ADMIN_EMAILS', async () => {
  const db = fakeDb([], { admins: ['u-admin'] });
  assert.equal(await isCatalogAdmin({ id: 'u-admin' }, { db }), true);
  assert.equal(await isCatalogAdmin({ id: 'u-other', email: 'x@y.z' }, { db }), false);
  process.env.CATALOG_ADMIN_EMAILS = 'Owner@Example.com';
  assert.equal(await isCatalogAdmin({ id: 'u-3', email: 'owner@example.com' }, { db }), true);
  delete process.env.CATALOG_ADMIN_EMAILS;
});
await check('catalogue-changing routes answer 403 for anyone else', async () => {
  const guard = requireCatalogAdmin({ isAdmin: async (u) => u.id === 'boss' });
  const res = { code: 0, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  let passed = false;
  await guard({ user: { id: 'someone' } }, res, () => { passed = true; });
  assert.equal(passed, false); assert.equal(res.code, 403); assert.equal(res.body.code, 'CATALOG_ADMIN_ONLY');
  await guard({ user: { id: 'boss' } }, res, () => { passed = true; });
  assert.equal(passed, true);
});
console.log(`✅ ${n}/${n} catalogue review checks passed`);
process.exit(0);
