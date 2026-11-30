// Furniture & sanitary families shared by the plan BOQ and the Design & Build enrichment
// (src/features/boq/planPieceTypes.js): which lines name a family, and how the drawing's
// counts reconcile with the lines. Pure: pieces are written out as Design & Build sends them.
import assert from 'node:assert/strict';
import {
  lineFamily,
  pieceFamily,
  countPieces,
  commonSize,
  reconcilePlanCounts,
  parseDimsMm,
  isCountUnit,
  roomsLabel,
} from '../src/features/boq/planPieceTypes.js';

let passed = 0;
const check = (name, fn) => {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
};

const piece = (subtype, extra = {}) => ({ kind: extra.kind || 'seat', subtype, widthM: 0.6, depthM: 0.6, ...extra });
const many = (n, p) => Array.from({ length: n }, () => ({ ...p }));

check('a line takes the family it names first, not one it mentions later', () => {
  assert.deepEqual(lineFamily('Workstation desk with mobile pedestal'), { family: 'desk', sub: 'workstation' });
  assert.deepEqual(lineFamily('Mobile pedestal, 3 drawers, for workstations'), { family: 'pedestal', sub: null });
  assert.deepEqual(lineFamily('Meeting table for 8 with chairs'), { family: 'meeting-table', sub: null });
  assert.equal(lineFamily('Bedside table, 2 drawers').family, 'bedside-table');
});

check('phrases that only contain a family word name no piece of it', () => {
  const traps = [
    ['Bedside lamp', 'bedside-table'], ['Sofa bed', 'sofa'], ['Sofa bed', 'bed'], ['Basin mixer tap', 'basin'],
    ['WC partition cubicle', 'wc'], ['Toilet roll holder', 'wc'], ['Toilet room flooring', 'wc'],
    ['Shower screen 8 mm glass', 'shower'], ['Kitchen base cabinet', 'cabinet'], ['Reception desk, curved', 'desk'],
    ['Chair rail moulding', 'chair'],
  ];
  for (const [text, not] of traps) assert.notEqual(lineFamily(text)?.family, not, `${text} is no ${not}`);
  assert.equal(lineFamily('Wash basin with mixer').family, 'basin');
  assert.equal(lineFamily('Wall hung WC with concealed cistern').family, 'wc');
  assert.equal(lineFamily('Lounge armchair').family, 'armchair');
  assert.equal(lineFamily('Task chair, mesh back').family, 'chair');
});

check('subtypes come from the words, else from the size (beds)', () => {
  assert.equal(lineFamily('King bed with headboard').sub, 'double');
  assert.equal(lineFamily('Twin bed').sub, 'single');
  assert.equal(lineFamily('Bed (1800 x 2000 mm)').sub, 'double');
  assert.equal(lineFamily('Bed 900 x 1900').sub, 'single');
  assert.equal(lineFamily('Visitor chair').sub, 'chair');
  assert.equal(lineFamily('Swivel task chair').sub, 'task');
  assert.equal(lineFamily('Cafe dining chair').sub, 'dining');
});

check('pieces map to families by subtype; unknown kinds to none', () => {
  assert.equal(pieceFamily(piece('single-bed', { kind: 'bed' })), 'bed');
  assert.equal(pieceFamily(piece('task-chair')), 'chair');
  assert.equal(pieceFamily(piece(undefined, { kind: 'seat' })), 'chair');
  assert.equal(pieceFamily(piece('armchair', { kind: 'sofa' })), 'armchair');
  assert.equal(pieceFamily(piece('reception-counter', { kind: 'joinery' })), null);
  assert.equal(pieceFamily(piece(undefined, { kind: 'unknown' })), null);
  assert.equal(pieceFamily(piece('wc', { kind: 'sanitary' })), 'wc');
});

check('counting takes a group\'s count and keeps sizes long side first', () => {
  const counts = countPieces([{ kind: 'bed', subtype: 'single-bed', widthM: 0.9, depthM: 2.0, count: 3, room: 'bedroom' }, piece('chair')]);
  assert.equal(counts.get('bed').count, 3);
  assert.equal(counts.get('bed').subs.get('single').count, 3);
  assert.deepEqual(counts.get('bed').sizes[0], [2000, 900]);
  assert.equal(roomsLabel(counts.get('bed').rooms), 'Bedrooms');
  assert.equal(counts.get('chair').count, 1);
});

check('a common size needs three in four pieces alike', () => {
  assert.deepEqual(commonSize([[2040, 940], [1980, 890], [1990, 890], [2000, 900]]), [2000, 900]);
  assert.equal(commonSize([[1600, 800], [1600, 800], [1200, 600], [1200, 600]]), null);
});

check('units: pieces are counted in Nos, never in metres', () => {
  for (const u of ['Nos', 'no.', 'EA', 'pcs', 'Set', '']) assert.ok(isCountUnit(u), u);
  for (const u of ['LM', 'm', 'SQM', 'm2']) assert.ok(!isCountUnit(u), u);
  assert.deepEqual(parseDimsMm('Desk (1600 x 800 x 750 mm)'), [1600, 800, 750]);
});

const counts = (pieces) => countPieces(pieces);
const line = (id, text, qty, unit = 'Nos', dims = null) => ({ id, text, qty, unit, dims: dims || parseDimsMm(text) });

check('equal counts are confirmed and change nothing', () => {
  const r = reconcilePlanCounts([line(0, 'Single bed', 24)], counts(many(24, { kind: 'bed', subtype: 'single-bed', widthM: 2, depthM: 0.9 })));
  assert.equal(r.families.bed.action, 'confirmed');
  assert.equal(r.changes.length, 0);
});

check('the drawing\'s count is taken when the AI is short, on the line of the short subtype', () => {
  const pieces = [
    ...many(20, piece('task-chair')),
    ...many(10, piece('chair')),
  ];
  const r = reconcilePlanCounts([line(0, 'Task chair', 20), line(1, 'Meeting chair', 7)], counts(pieces));
  assert.equal(r.families.chair.action, 'geometry');
  assert.deepEqual(r.changes, [{ id: 1, family: 'chair', from: 7, to: 10 }]);
});

check('a smaller drawing count lowers the largest line, never below one', () => {
  const r = reconcilePlanCounts([line(0, 'Single bed', 26), line(1, 'Single bed (guest room)', 1)], counts(many(24, { kind: 'bed', subtype: 'single-bed', widthM: 2, depthM: 0.9 })));
  assert.deepEqual(r.changes, [{ id: 0, family: 'bed', from: 26, to: 23 }]);
});

check('counts too far apart keep the AI\'s count', () => {
  const few = reconcilePlanCounts([line(0, 'Task chair', 30)], counts(many(12, piece('task-chair'))));
  assert.equal(few.families.chair.action, 'kept-ai');
  assert.equal(few.changes.length, 0);
  const lots = reconcilePlanCounts([line(0, 'Workstation desk', 5)], counts(many(30, piece('workstation', { kind: 'desk' }))));
  assert.equal(lots.families.desk.action, 'kept-ai');
  const clusters = reconcilePlanCounts([line(0, 'Workstation cluster of 6 desks', 2)], counts(many(12, piece('workstation', { kind: 'desk' }))));
  assert.equal(clusters.families.desk.action, 'kept-ai');
  assert.equal(clusters.sizes.length, 0, 'no sizes from a family whose counts were kept');
});

check('a family the AI missed is added, one line per subtype, with size and rooms', () => {
  const pieces = [
    ...many(4, { kind: 'bed', subtype: 'double-bed', widthM: 2.0, depthM: 1.6, room: 'bedroom' }),
    ...many(2, { kind: 'bed', subtype: 'single-bed', widthM: 2.0, depthM: 0.9, room: 'bedroom' }),
  ];
  const r = reconcilePlanCounts([line(0, 'Lounge armchair', 2)], counts(pieces));
  const adds = r.additions.sort((a, b) => a.qty - b.qty);
  assert.equal(adds.length, 2);
  assert.deepEqual(adds.map((a) => [a.label, a.qty, a.sizeText, a.location]), [
    ['Single Bed', 2, '900 x 2000 mm', 'Bedrooms'],
    ['Double Bed', 4, '1600 x 2000 mm', 'Bedrooms'],
  ]);
  assert.equal(r.families.armchair.action, 'not-in-drawing');
});

check('a family measured in metres is not added again as pieces', () => {
  const r = reconcilePlanCounts([line(0, 'Built-in wardrobe', 21.6, 'LM')], counts(many(24, { kind: 'storage', subtype: 'wardrobe', widthM: 0.9, depthM: 0.6 })));
  assert.equal(r.additions.length, 0);
  assert.equal(r.families.wardrobe.action, 'measured');
});

check('sanitary ware counts only in a fit-out scope', () => {
  const pieces = many(8, { kind: 'sanitary', subtype: 'wc', widthM: 0.72, depthM: 0.44 });
  assert.equal(reconcilePlanCounts([], counts(pieces), { includeFitout: false }).additions.length, 0);
  const fit = reconcilePlanCounts([line(0, 'Wall hung WC', 6)], counts(pieces), { includeFitout: true });
  assert.deepEqual(fit.changes, [{ id: 0, family: 'wc', from: 6, to: 8 }]);
});

check('sizes: filled where missing, replaced only for single-item families', () => {
  const beds = many(24, { kind: 'bed', subtype: 'single-bed', widthM: 2.0, depthM: 0.9 });
  const r = reconcilePlanCounts([line(0, 'Single bed (900 x 1600 mm)', 24)], counts(beds));
  assert.equal(r.sizes[0].text, '900 x 2000 mm');
  const chairs = many(10, piece('chair', { widthM: 0.5, depthM: 0.5 }));
  const kept = reconcilePlanCounts([line(0, 'Visitor chair (600 x 600 x 880 mm)', 10)], counts(chairs));
  assert.equal(kept.sizes.length, 0, 'a chair symbol does not replace the stated size');
  const filled = reconcilePlanCounts([line(0, 'Visitor chair', 10)], counts(chairs));
  assert.equal(filled.sizes[0].text, '500 x 500 mm');
});

check('a size no single piece has (a group read as one) neither replaces nor fills', () => {
  const group = [{ kind: 'sofa', subtype: 'sofa', widthM: 3.2, depthM: 2.45 }];
  const r = reconcilePlanCounts([line(0, 'Two-seater sofa (1600 x 800 mm)', 1), line(1, 'Sofa', 1)], counts(group));
  assert.equal(r.sizes.length, 0);
  const add = reconcilePlanCounts([], counts(group));
  assert.equal(add.additions[0].sizeText, '', 'added without a size');
});

console.log(`\nplanPieceTypes: ${passed} checks passed`);
