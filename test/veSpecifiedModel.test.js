// VE auto-detect must keep the maker and model a BOQ names (RCA.pdf, Sedus and Narbutas rows).
import assert from 'node:assert/strict';
import { detectSpecifiedBrandInText, extractSpecifiedProductDetails, veMatchAuto } from '../server/utils/veAutoDetectUtils.js';

const catalogs = [
  { name: 'Sedus Stoll', products: [{ model: 'se:living sofa', subCategory: 'Sofa' }, { model: 'se:living Version OFML' }, { model: 'se:lounge', subCategory: 'Lounge chair' }] },
  { name: 'NARBUTAS', products: [{ model: 'Sonus M #20329544', family: 'Narbutas', subCategory: 'Acoustic Furniture' }, { model: 'Metal Cable Management Tray', subCategory: 'Accessories' }] },
  { name: 'Camira', products: [{ model: 'Era' }] },
];
let n = 0;
const check = async (name, fn) => { await fn(); n++; console.log(`  ✓ ${name}`); };

const sofa = 'Sofa 2.5-seater sofa, free-standing, seat depth 640 mm Series: se:living Version OFML: 1.1.6 Fabric: Camira Era (9ER) Colour number: Era Present basalt grey (CSE13) | SEDUS-GERMANY | Qty: 1, Unit: Nos';
const armchair = 'Arm Chair Armchair round Series: se:living Version OFML: 1.1.6 Fabric: Camira Era (9ER) | SEDUS-GERMANY | Qty: 2, Unit: Nos';
const task = 'Task chair Swivel chair with upholstered backrest Version OFML: 1.3.6 Fabric: Nova light grey (91F) | SEDUS-GERMANY | Qty: 4, Unit: Nos';
const table = 'Conference Table Meeting table (8 seats) with cut-outs for rectangular grommets. Horizontal metal cable tray, L = 1060 mm | NARBUTAS-LITHUANIA | Qty: 1, Unit: No';
const desk = 'Sigle workstation desk Height adjustable Narbutas Desking Telescopic frame | NARBUTAS-LITHUANIA | Qty: 4, Unit: Nos';

await check('the fabric maker is not the product maker', () => {
  assert.equal(detectSpecifiedBrandInText(sofa, catalogs).brand, 'Sedus Stoll');
});
await check('"Series:" names the model, up to the next label', () => {
  assert.equal(extractSpecifiedProductDetails(sofa, catalogs).model, 'se:living');
});
await check('a country after the maker is not a model, and a fabric name is not one either', () => {
  assert.equal(extractSpecifiedProductDetails(task, catalogs).model, '');
});
await check('a sofa series entry is not given to an armchair, nor a label scrap', async () => {
  const r = await veMatchAuto(armchair, null, [], [], catalogs);
  assert.equal(r.brand, 'Sedus Stoll'); assert.equal(r.model, 'se:living'); assert.equal(r.evidence.matchType, 'DETERMINISTIC_SPECIFICATION_EXACT');
});
await check('the sofa gets the sofa', async () => {
  const r = await veMatchAuto(sofa, null, [], [], catalogs);
  assert.equal(r.model, 'se:living sofa');
});
await check('an accessory listed in the description does not name the item', async () => {
  const s = extractSpecifiedProductDetails(table, catalogs);
  assert.equal(s.brand, 'NARBUTAS'); assert.equal(s.model, '');
});
await check('a family recorded as the maker\'s name does not match every product', async () => {
  const s = extractSpecifiedProductDetails(desk, catalogs);
  assert.equal(s.model, '');
});
console.log(`✅ ${n}/${n} specified-model checks passed`);
process.exit(0);
