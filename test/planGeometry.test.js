// The drawing's counts in the plan BOQ (server/utils/planGeometry.js): reading Design &
// Build's extraction stream, and applying its counts and sizes to the AI's items. A fake
// fetch stands in for the extraction route; no network.
import assert from 'node:assert/strict';
import { describeCountCheck } from '../src/features/boq/planPieceTypes.js';
import * as mupdfNs from 'mupdf';
import {
  pdfForSheet,
  readSheetGeometry,
  readPlanGeometry,
  applyPlanGeometry,
  withSize,
  geometrySummaryLine,
  clearGeometryCache,
} from '../server/utils/planGeometry.js';

let passed = 0;
const check = async (name, fn) => {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
};

const many = (n, p) => Array.from({ length: n }, () => ({ ...p }));
const bed = { kind: 'bed', subtype: 'single-bed', widthM: 2.0, depthM: 0.9, room: 'bedroom', confidence: 0.8 };
const wardrobe = { kind: 'storage', subtype: 'wardrobe', widthM: 0.89, depthM: 0.6, room: 'bedroom' };
const wc = { kind: 'sanitary', subtype: 'wc', widthM: 0.72, depthM: 0.44, room: 'wc' };

/** An extraction route answering with these stream lines, cut into awkward chunks. */
function fakeRoute(lines, { status = 200, calls = [], delayMs = 0 } = {}) {
  return async (url, init) => {
    calls.push({ url, bytes: init.body.length });
    if (delayMs) await new Promise((resolve, reject) => {
      const t = setTimeout(resolve, delayMs);
      init.signal?.addEventListener('abort', () => { clearTimeout(t); reject(Object.assign(new Error('aborted'), { name: 'TimeoutError' })); });
    });
    const text = lines.map((l) => JSON.stringify(l)).join('\n') + '\n';
    const bytes = new TextEncoder().encode(text);
    let at = 0;
    const body = new ReadableStream({
      pull(controller) {
        if (at >= bytes.length) { controller.close(); return; }
        const n = 7 + (at % 13);
        controller.enqueue(bytes.slice(at, at + n));
        at += n;
      },
    });
    return { ok: status === 200, status, body };
  };
}

const planStream = (pieces, walls = 40) => [
  { type: 'stage-open', run: 'new' },
  { type: 'stage-walls', result: { walls: new Array(walls).fill({}) } },
  { type: 'stage-windows', windowSpecs: [{}, {}] },
  { type: 'stage-doors', acceptedDoors: [{}, {}, {}] },
  { type: 'stage-guide', guideDataUrl: 'data:image/png;base64,AAAA' },
  { type: 'stage-furniture', furniture: { pieces } },
  { type: 'stage-complete', ok: true },
];

await check('a read keeps walls, doors, windows and the pieces, from a stream cut anywhere', async () => {
  clearGeometryCache();
  const calls = [];
  const r = await readSheetGeometry({ body: Buffer.from('%PDF-1 a'), page: 2, fetchImpl: fakeRoute(planStream(many(3, bed)), { calls }) });
  assert.equal(r.ok, true);
  assert.deepEqual([r.walls, r.doors, r.windows, r.pieces.length], [40, 3, 2, 3]);
  assert.equal(r.pieces[0].subtype, 'single-bed');
  assert.match(calls[0].url, /\/api\/extraction\/mupdf\?stream=true&page=2$/);
});

await check('a plan without furniture is read, with no pieces', async () => {
  clearGeometryCache();
  const stream = planStream([]).filter((l) => l.type !== 'stage-furniture');
  const r = await readSheetGeometry({ body: Buffer.from('%PDF-1 empty'), fetchImpl: fakeRoute(stream) });
  assert.equal(r.ok, true);
  assert.deepEqual([r.walls, r.pieces.length], [40, 0]);
});

await check('the same bytes are read once', async () => {
  clearGeometryCache();
  const calls = [];
  const fetchImpl = fakeRoute(planStream(many(2, bed)), { calls });
  await readSheetGeometry({ body: Buffer.from('%PDF-1 same'), fetchImpl });
  const again = await readSheetGeometry({ body: Buffer.from('%PDF-1 same'), fetchImpl });
  assert.equal(calls.length, 1);
  assert.equal(again.cached, true);
});

await check('a failed read says why and never throws', async () => {
  clearGeometryCache();
  const err = await readSheetGeometry({ body: Buffer.from('%PDF-1 e'), fetchImpl: fakeRoute([{ type: 'error', error: 'No building region / walls detected in document.' }]) });
  assert.equal(err.ok, false);
  assert.match(err.error, /No building region/);
  const http = await readSheetGeometry({ body: Buffer.from('%PDF-1 h'), fetchImpl: fakeRoute([], { status: 413 }) });
  assert.equal(http.ok, false);
  assert.match(http.error, /413/);
  const calls = [];
  const crash = fakeRoute([], { status: 500, calls });
  await readSheetGeometry({ body: Buffer.from('%PDF-1 c'), fetchImpl: crash });
  await readSheetGeometry({ body: Buffer.from('%PDF-1 c'), fetchImpl: crash });
  assert.equal(calls.length, 2, 'a crash is asked again');
  const again = await readSheetGeometry({ body: Buffer.from('%PDF-1 e'), fetchImpl: fakeRoute([]) });
  assert.equal(again.cached, true, 'no walls stays no walls');
  const slow = await readSheetGeometry({ body: Buffer.from('%PDF-1 s'), timeoutMs: 1000, fetchImpl: fakeRoute(planStream([]), { delayMs: 3000 }) });
  assert.equal(slow.ok, false);
  assert.equal(slow.error, 'timed out');
});

await check('the pieces count only when every sheet reads as a floor plan', async () => {
  clearGeometryCache();
  const job = (i, text) => ({ file: 0, index: i, name: 'plan.pdf', body: Buffer.from(text), page: i + 1 });
  const ok = await readPlanGeometry([job(0, '%PDF g'), job(1, '%PDF 1')], { fetchImpl: fakeRoute(planStream(many(2, bed))) });
  assert.equal(ok.usable, true);
  assert.equal(ok.pieces.length, 4, 'two floors add up');
  clearGeometryCache();
  const thin = await readPlanGeometry([job(0, '%PDF t')], { fetchImpl: fakeRoute(planStream(many(2, bed), 3)) });
  assert.equal(thin.usable, false);
  assert.match(thin.note, /no floor plan/);
});

const aiItems = () => [
  { location: 'Bedrooms', scope: 'Furniture', name: 'Single Bed', description: 'Single Bed (1200 x 1900 mm) — upholstered headboard', dimensions: '1200 x 1900 mm', qty: 22, unit: 'Nos', confidence: 'medium', evidence: 'Counted beds' },
  { location: 'Bedrooms', scope: 'Furniture', name: 'Wardrobe', description: 'Two-door wardrobe', dimensions: '', qty: 24, unit: 'Nos', confidence: 'medium' },
  { location: 'Lounge', scope: 'Furniture', name: 'Lounge Armchair', description: 'Lounge armchair, fabric', qty: 4, unit: 'Nos', confidence: 'medium' },
];
const usable = (pieces) => ({ usable: true, sheets: [{ file: 0, page: 1, ok: true, walls: 70, doors: 25, windows: 24, pieces, ms: 20000 }], pieces, note: '' });

await check('counts and sizes from the drawing land on the items, with a note of each', async () => {
  const geometry = usable([...many(24, bed), ...many(24, wardrobe), ...many(8, wc)]);
  const { items, geometry: g } = applyPlanGeometry(aiItems(), geometry, { includeFitout: false });
  const [beds, wardrobes, chairs] = items;
  assert.equal(beds.qty, 24);
  assert.deepEqual(beds.countCheck, { drawing: 24, ai: 22, family: 'bed', label: 'Bed', action: 'geometry', read: 56, was: 22, qty: 24 });
  assert.equal(beds.dimensions, '900 x 2000 mm');
  assert.equal(beds.description, 'Single Bed (900 x 2000 mm) — upholstered headboard');
  assert.match(beds.evidence, /^Counted beds · Counted on the drawing: 24 \(the AI read 22\)/);
  assert.equal(wardrobes.countCheck.action, 'confirmed');
  assert.equal(wardrobes.confidence, 'high');
  assert.equal(wardrobes.dimensions, '900 x 600 mm', 'a missing size is filled');
  assert.equal(chairs.countCheck.action, 'not-in-drawing');
  assert.equal(chairs.qty, 4);
  assert.equal(items.length, 3, 'no WCs added to a furniture-only BOQ');
  assert.deepEqual([g.confirmed, g.changed, g.added], [1, 1, 0]);
  assert.equal(geometrySummaryLine(g), 'Counts checked against the drawing: 1 confirmed, 1 corrected.');
  assert.deepEqual(describeCountCheck(beds.countCheck), { mark: 'dwg', title: 'Drawing count (Bed): 24 · the AI read 22', tone: 'set' });
  assert.equal(describeCountCheck(beds.countCheck, 30), null, 'no mark once the quantity is edited');
  assert.equal(describeCountCheck(chairs.countCheck).title, 'None found among the 56 pieces read on the drawing (Armchair): worth a check');
  assert.equal(describeCountCheck({ ...chairs.countCheck, read: 6 }), null, 'a sparse read says nothing of what it did not find');
  assert.equal(describeCountCheck({ ...beds.countCheck, action: 'kept-ai' }).tone, 'warn');
});

await check('what the AI missed is added as its own line', async () => {
  const geometry = usable([...many(24, bed), ...many(24, wardrobe), ...many(8, wc)]);
  const { items, geometry: g } = applyPlanGeometry(aiItems(), geometry, { includeFitout: true });
  const added = items.find((i) => i.countCheck?.action === 'added');
  assert.ok(added, 'WCs added to a fit-out BOQ');
  assert.deepEqual([added.name, added.qty, added.unit, added.scope, added.location], ['WC (Water Closet)', 8, 'Nos', 'Fitout (MEP)', 'Toilets']);
  assert.equal(added.description, 'WC (Water Closet) (700 x 450 mm)');
  assert.equal(g.added, 1);
});

await check('unusable geometry leaves the items as they are and says why', async () => {
  const items = aiItems();
  const out = applyPlanGeometry(items, { usable: false, sheets: [], pieces: [], note: 'several plan sheets of the same floor' });
  assert.equal(out.items, items);
  assert.equal(geometrySummaryLine(out.geometry), 'Drawing count check skipped: several plan sheets of the same floor.');
  const none = applyPlanGeometry(items, usable([{ kind: 'unknown' }]));
  assert.equal(none.items, items);
  assert.match(none.geometry.note, /no furniture symbols/);
  assert.equal(geometrySummaryLine(applyPlanGeometry(items, null).geometry), '');
});

await check('a size replaces the one written in a description, or follows it', async () => {
  assert.equal(withSize('Desk 1600x800x750mm, white', '1400 x 700 x 750 mm'), 'Desk 1400 x 700 x 750 mm, white');
  assert.equal(withSize('Two-door wardrobe.', '900 x 600 mm'), 'Two-door wardrobe (900 x 600 mm)');
});

await check('a sheet of a set goes as a PDF of its own; a one-sheet file as it is', async () => {
  const mupdf = mupdfNs.default || mupdfNs;
  const make = (pages) => {
    const doc = new mupdf.PDFDocument();
    for (let i = 0; i < pages; i++) doc.insertPage(-1, doc.addPage([0, 0, 595, 842], 0, doc.newDictionary(), `0 0 m ${100 + i} 100 l S`));
    return Buffer.from(doc.saveToBuffer('compress').asUint8Array());
  };
  const set = make(3);
  const one = pdfForSheet(mupdf, mupdf.Document.openDocument(set, 'application/pdf'), set, 1);
  assert.equal(one.page, null);
  assert.equal(mupdf.Document.openDocument(one.body, 'application/pdf').countPages(), 1);
  const single = make(1);
  const same = pdfForSheet(mupdf, mupdf.Document.openDocument(single, 'application/pdf'), single, 0);
  assert.equal(same.body.equals(single), true);
});

console.log(`\nplanGeometry: ${passed} checks passed`);
