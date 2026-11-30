// Design & Build's post-build enrichment, furniture & sanitary part
// (src/features/boq/geometricBoqEnricher.js): the 3D model's pieces by family against the
// BOQ lines naming them; missing families proposed unticked, with no product or rate.
import assert from 'node:assert/strict';
import { buildGeometricEnrichmentPlan, applyGeometricEnrichmentToTables } from '../src/features/boq/geometricBoqEnricher.js';

let passed = 0;
const check = (name, fn) => {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
};

const row = (sn, description, qty, unit, rate, extra = {}) => ({
  id: `r${sn}`,
  cells: [{ value: String(sn) }, { value: '' }, { value: description }, { value: extra.brand || 'NARBUTAS' }, { value: extra.model || 'Model' }, { value: qty }, { value: unit }, { value: rate }, { value: qty * rate }],
  ...extra.row,
});
const TABLES = [{
  sheetName: 'Costed BOQ',
  header: ['S/N', 'Image', 'Description', 'Brand', 'Model', 'Qty', 'Unit', 'Rate', 'Amount'],
  rows: [
    row(1, 'Single bed with upholstered headboard 900 x 2000 mm', 22, 'Nos', 180),
    row(2, 'Ergonomic task chair, mesh back', 30, 'Nos', 95, { row: { selectedSubCat: 'Office Chairs' } }),
    row(3, 'Wall hung WC with concealed cistern', 6, 'Nos', 140),
    row(4, 'Porcelain floor tile 600 x 600', 120, 'Sqm', 18),
  ],
}];
const TAKEOFF = {
  netFloorAreaM2: 150, ceilingAreaM2: 150, solidWallLengthLm: 0, solidWallNetPaintAreaM2: 0, glassPartitionAreaM2: 0, glassPartitionLengthLm: 0, skirtingLengthLm: 0,
  doors: { total: 0 }, windows: { total: 0, totalAreaM2: 0 }, furnitureTotalCount: 70,
  sanitaryCounts: { wc: 8, basin: 8, shower: 0 },
  furnitureGroups: [
    { typeId: 't1', kind: 'bed', subtype: 'single-bed', shape: 'rect', count: 24, widthM: 2.0, depthM: 0.9, isJoinery: false },
    { typeId: 't2', kind: 'seat', subtype: 'task-chair', shape: 'rect', count: 30, widthM: 0.6, depthM: 0.6, isJoinery: false },
    { typeId: 't3', kind: 'sanitary', subtype: 'wc', shape: 'rect', count: 8, widthM: 0.72, depthM: 0.44, isJoinery: false },
    { typeId: 't4', kind: 'sanitary', subtype: 'basin', shape: 'rect', count: 8, widthM: 0.5, depthM: 0.38, isJoinery: false },
  ],
};

check('furniture and sanitary counts of the model update the lines naming them', () => {
  const plan = buildGeometricEnrichmentPlan(TABLES, TAKEOFF);
  const beds = plan.updates.find((u) => u.ruleKey === 'furniture:bed');
  assert.deepEqual([beds.rowIndex, beds.currentQty, beds.measuredQty, beds.delta, beds.newAmount], [0, 22, 24, 2, 24 * 180]);
  assert.equal(beds.basis, '24 in the 3D model, 22 in the BOQ');
  const wcs = plan.updates.filter((u) => u.ruleKey === 'furniture:wc');
  assert.equal(wcs.length, 1, 'one update for the WCs, not one per rule');
  assert.equal(wcs[0].measuredQty, 8);
  assert.ok(!plan.updates.some((u) => u.ruleKey === 'furniture:chair'), 'equal chair counts change nothing');
});

check('a family the model has and the BOQ lacks is proposed unticked, to be priced', () => {
  const plan = buildGeometricEnrichmentPlan(TABLES, TAKEOFF);
  const basins = plan.additions.find((a) => a.ruleKey === 'furniture:basin');
  assert.ok(basins);
  assert.deepEqual([basins.selected, basins.qty, basins.rate, basins.kind, basins.description], [false, 8, 0, 'sanitary', 'Wash Basin (500 x 380 mm)']);
  const merged = applyGeometricEnrichmentToTables(TABLES, [], [{ ...basins, selected: true }]);
  const added = merged[0].rows[merged[0].rows.length - 1];
  assert.equal(added.scope, 'Fitout (MEP)');
  assert.equal(added.cells[3].value, '', 'no brand invented');
  assert.equal(added.cells[2].value, 'Wash Basin (500 x 380 mm)');
  assert.equal(added.placeable3D, false);
});

check('surface rules still run beside the families', () => {
  const plan = buildGeometricEnrichmentPlan(TABLES, TAKEOFF);
  assert.ok(plan.updates.some((u) => u.ruleKey === 'flooring'));
});

console.log(`\ngeometricEnrichFurniture: ${passed} checks passed`);
