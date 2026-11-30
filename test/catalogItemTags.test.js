// Matching by item: the drawn item wins over the words, the exact kind before the closest, never another kind.
import assert from 'node:assert/strict';
import { closestNote, keepIndoor, lineIsOutdoor, lineItemOf, missingNote, productItemOf, productsForItem, retagCatalogProducts, searchByItem, setsForLine } from '../server/utils/catalogItemTags.js';

let n = 0;
const check = async (name, fn) => { await fn(); n++; console.log(`  ✓ ${name}`); };

const products = [
  { model: 'Rego Lounge - Wood S #20327678', subCategory: 'Lounges', description: 'Armchairs. Meet Rego Lounge.' },
  { model: 'Rest 5 Prong Swivel Office #20327687', subCategory: 'Chairs', description: 'Chairs. Rest is simple.' },
  { model: 'Daisy Sled #20327574', subCategory: 'Chairs', description: 'Chairs. Daisy is an ideal chair design.' },
  { model: 'Most #20276905', subCategory: 'Sofas', description: 'Sofas. Most sofa is elegant.' },
];

await check('Design & Build\'s drawn item wins over the words; the words fill in the rest', () => {
  assert.equal(lineItemOf({ itemType: 'armchair' }, 'Lounge chair, upholstered').itemType, 'armchair');
  assert.equal(lineItemOf({ itemType: 'not-a-type' }, 'Task chair, mesh back').itemType, 'task-chair');
  assert.equal(lineItemOf({}, 'Round meeting table 1200 dia for 4 persons').shape, 'round');
  assert.equal(lineItemOf({ seats: 3 }, 'Sofa').seats, 3);
  assert.equal(lineItemOf({}, '65" LED display screen').notFurniture, true);
});
await check('a brand file\'s products are read by the same rules, once', () => {
  assert.equal(productItemOf(products[0]).itemType, 'armchair');
  assert.equal(productItemOf(products[1]).itemType, 'task-chair');
  assert.equal(productItemOf({ model: 'X', itemType: 'sofa', itemTagSource: 'visual' }).itemType, 'sofa');
});
await check('the exact kind first, then the closest kind, never another kind', () => {
  assert.deepEqual(productsForItem(products, 'armchair').products.map((p) => p.model), ['Rego Lounge - Wood S #20327678']);
  const task = productsForItem(products.filter((p) => !/Swivel/.test(p.model)), 'task-chair');
  assert.equal(task.fit, 'near');
  assert.deepEqual(task.products.map((p) => p.model), ['Daisy Sled #20327574']);
  assert.deepEqual(productsForItem(products, 'double-bed'), { products: [], fit: 'none' });
  assert.equal(productsForItem(products, null).products.length, 4);
});
await check('a catalogue search asks for the exact kinds, then the closest ones', async () => {
  const asked = [];
  const run = async (kinds) => { asked.push(kinds); return kinds && kinds.includes('chair') ? [{ model: 'Daisy' }] : []; };
  const r = await searchByItem('task-chair', run);
  assert.deepEqual(asked, [['task-chair'], ['chair']]);
  assert.equal(r.fit, 'near');
  assert.deepEqual(await searchByItem(null, async (k) => [{ k }]), { rows: [{ k: null }], fit: null });
  assert.deepEqual(await searchByItem('bunk-bed', async () => []), { rows: [], fit: 'none' });
});
await check('the notes say what is missing', () => {
  assert.equal(closestNote('task-chair', 'budgetary'), 'Closest alternative: no budgetary task chair in the catalogue');
  assert.equal(missingNote('double-bed', 'high'), 'No high double bed in the catalogue');
});
await check('re-tagging only touches the rules\' own tags, and only when they change', async () => {
  const updates = [];
  const rows = [
    { id: 'a', model: 'Mobile Pedestal 3 drawers', item_type: 'pedestal', item_shape: null, item_seats: null, item_tag_source: 'rules' },
    { id: 'b', model: 'Kav Lounge', sub_category: 'Lounges', item_type: null, item_shape: null, item_seats: null, item_tag_source: null },
  ];
  const query = { select() { return this; }, or(f) { assert.match(f, /item_tag_source\.eq\.rules/); return this; }, order() { return this; }, range() { return Promise.resolve({ data: rows, error: null }); }, eq() { return this; } };
  const client = { from: () => ({ ...query, update: (next) => ({ eq: (_c, id) => { updates.push([id, next.item_type]); return Promise.resolve({ error: null }); } }) }) };
  assert.equal(await retagCatalogProducts(client), 1);
  assert.deepEqual(updates, [['b', 'armchair']]);
});

await check('an indoor line keeps to indoor products when there are any; an outdoor line takes either', () => {
  const sofas = [{ model: 'Two seats sofa garden outside steel' }, { model: 'Sean 1401' }];
  const words = (p) => p.model;
  assert.deepEqual(keepIndoor(sofas, '2-Seat Sofa, ~1440 x 700 mm', words).map(words), ['Sean 1401']);
  assert.equal(keepIndoor(sofas, 'Terrace sofa, 2 seats', words).length, 2);
  assert.equal(keepIndoor([sofas[0]], '2-Seat Sofa', words).length, 1);
  assert.equal(lineIsOutdoor('Pool deck lounger'), true);
});

await check('a ready set for a line that lists its parts, the single piece for one that does not', () => {
  const list = [
    { model: 'NOVA O Corner Desk L-Shape', description: 'Basic L-shaped corner desk.' },
    { model: 'NOVA O L-Desk Set', description: 'Ready set: 1 × NOVA O desk, 1 × side return, 1 × pedestal, 1 × power block.', item_seats: 1 },
    { model: 'NOVA U Bench Set for 4', description: 'Ready set: 1 × bench, 4 × pedestals.', item_seats: 4 },
  ];
  const models = (l) => l.map((p) => p.model);
  assert.deepEqual(models(setsForLine(list, 'L-shaped desk 1600x1600')), ['NOVA O Corner Desk L-Shape']);
  assert.deepEqual(models(setsForLine(list, 'L-shaped desk with mobile pedestal and power module', { seats: 1 })), ['NOVA O L-Desk Set']);
  // no set for that head count: everything stays
  assert.equal(setsForLine(list.slice(2), 'Workstation cluster of 6 with pedestals', { seats: 6 }).length, 1);
  assert.equal(setsForLine([list[0]], 'with pedestal').length, 1);
});

console.log(`\n${n} item-matching checks passed`);
