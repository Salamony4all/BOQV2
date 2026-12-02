// Verification suite for Washroom Equipment (Bobrick), Commercial Pantry Appliances
// (LG, Bunn, Nespresso, Bosch), and Marketplace Accessories (Amazon / Noon), ensuring
// non-furniture BOQ rows never collapse to NARBUTAS OPTIMA desks while contract furniture stays protected.
import assert from 'node:assert/strict';
import { classifyFurnishingCategory, BRAND_ALIASES, isGenuineContractBrand } from '../server/utils/veCategoryPriority.js';
import { detectSpecArchetype } from '../server/utils/veBrandSpecialties.js';
import { classifyLineItem, NOT_FURNITURE } from '../server/utils/itemTypes.js';
import { lineItemOf, itemCacheTag } from '../server/utils/catalogItemTags.js';
import { extractSpecifiedProductDetails, detectSpecifiedBrandInText, veMatchAuto } from '../server/utils/veAutoDetectUtils.js';
import { classifyContractCategory } from '../server/utils/brandLogos.js';
import { matchCommercialEquipmentSeed } from '../server/data/commercialEquipmentSeed.js';
import { resolveItemFinishes } from '../src/utils/officialBrandFinishes.js';
import { brandStorage } from '../server/storageProvider.js';

let passed = 0;
const check = async (name, fn) => {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
};

const SCREENSHOT_ROWS = [
  {
    desc: 'REFRIGERATOR 10CUFT | Bill Item: A.04.05.d | Area of work: - | U.M.: EA',
    expectCat: 'commercialAppliances',
    expectBrand: 'LG',
    expectModelSub: '10 Cu.Ft',
  },
  {
    desc: 'One (1) filtered coffee machine. | Bill Item: A.04.05.e | Area of work: - | U.M.: EA',
    expectCat: 'commercialAppliances',
    expectBrand: 'Bunn',
    expectModelSub: 'Filtered Coffee',
  },
  {
    desc: 'One (1) Nespresso coffee machine of minimum Aguila 440 or equivalent. | Bill Item: A.04.05.f | Area of work: - | U.M.: EA',
    expectCat: 'commercialAppliances',
    expectBrand: 'Nespresso',
    expectModelSub: 'Aguila 440',
  },
];

await check('screenshot pantry appliance rows classify as commercialAppliances and appliance itemType (never desking)', () => {
  for (const r of SCREENSHOT_ROWS) {
    assert.equal(classifyFurnishingCategory(r.desc), r.expectCat, r.desc);
    assert.equal(detectSpecArchetype(r.desc), r.expectCat, r.desc);
    const li = lineItemOf({}, r.desc);
    assert.equal(li.itemType, 'appliance', r.desc);
    assert.equal(li.notFurniture, true, r.desc);
    assert.equal(NOT_FURNITURE.has('appliance'), true);
    assert.equal(itemCacheTag('appliance'), 'appliance@1');
  }
});

await check('washroom accessories & Bubrick/Bobrick spellings route to washroomAccessories and Bobrick', () => {
  assert.equal(BRAND_ALIASES['bubrick'], 'Bobrick');
  assert.equal(BRAND_ALIASES['bobrick'], 'Bobrick');
  assert.equal(isGenuineContractBrand('Bobrick', []), true);
  assert.equal(detectSpecifiedBrandInText('Bubrick wall-mounted soap dispenser', [])?.brand, 'Bobrick');

  const bobrickSpec = extractSpecifiedProductDetails('Bobrick B-2888 Surface-Mounted Multi-Roll Toilet Tissue Dispenser', []);
  assert.equal(bobrickSpec?.brand, 'Bobrick');
  assert.equal(bobrickSpec?.model, 'B-2888');

  for (const line of [
    'Wall-mounted stainless steel liquid soap dispenser 1.2L',
    'Recessed paper towel dispenser and waste receptacle',
    'Automatic high-speed commercial hand dryer',
    'Heavy-duty satin stainless grab bar 600mm',
    'Sanitary napkin disposal bin stainless steel',
  ]) {
    assert.equal(classifyFurnishingCategory(line), 'washroomAccessories', line);
    assert.equal(detectSpecArchetype(line), 'washroomAccessories', line);
    assert.equal(classifyLineItem(line).itemType, 'washroom-accessory', line);
    const hit = matchCommercialEquipmentSeed(line, 'washroomAccessories', 'mid');
    assert.equal(hit.brand, 'Bobrick', line);
    assert.ok(hit.price > 0, line);
  }
});

await check('Nespresso Aguila 440 prose specification extracts brand and model deterministically', () => {
  const spec = extractSpecifiedProductDetails(SCREENSHOT_ROWS[2].desc, []);
  assert.equal(spec?.brand, 'Nespresso');
  assert.match(spec?.model || '', /Aguila\s*440/i);
});

await check('unrecognized non-furniture accessories fall back to genericAccessories (Amazon), never desking', () => {
  for (const line of [
    '4-socket power strip with USB ports',
    'Heavy-duty gas-spring monitor arm',
    'Stainless steel umbrella stand for lobby entrance',
    'Desktop heavy-duty stapler and puncher set',
    'Digital hotel safe box 15-inch laptop size',
  ]) {
    assert.equal(classifyFurnishingCategory(line), 'genericAccessories', line);
    const hit = matchCommercialEquipmentSeed(line, 'genericAccessories', 'mid');
    assert.equal(hit.brand, 'Amazon', line);
    assert.ok(hit.price > 0, line);
  }
  // Contract furniture still routes to furniture categories and keeps Amazon forbidden as a contract maker
  assert.equal(classifyFurnishingCategory('Executive Desk 1800x900mm'), 'desking');
  assert.equal(classifyFurnishingCategory('Ergonomic Task Chair High Mesh Back'), 'taskSeating');
  assert.equal(isGenuineContractBrand('Amazon', []), false);
});

await check('taxonomy and finishes assign stainless/commercial metadata instead of wood melamine or seating', () => {
  assert.deepEqual(classifyContractCategory('', '', 'GN-B272SLCB', 'REFRIGERATOR 10CUFT'), {
    mainCategory: 'Accessories',
    subCategory: 'Pantry & Commercial Appliances',
  });
  assert.deepEqual(classifyContractCategory('', '', 'B-2111', 'Surface-Mounted Soap Dispenser'), {
    mainCategory: 'Accessories',
    subCategory: 'Washroom & Sanitary Accessories',
  });
  const fridgeFinishes = resolveItemFinishes({ brand: 'LG', model: 'GN-B272SLCB', description: 'REFRIGERATOR 10CUFT' });
  assert.equal(fridgeFinishes[0].code, 'INOX');
});

await check('end-to-end commercial & marketplace matching resolves refrigerator, coffee machines, Bobrick, and Amazon without Narbutas OPTIMA', async () => {
  const localCatalogs = await brandStorage.getAllBrands();
  const brandNames = localCatalogs.map((b) => b.name).filter(Boolean);

  // 1. All 3 screenshot rows resolve to their commercial appliance makers/models (never Narbutas OPTIMA)
  for (const r of SCREENSHOT_ROWS) {
    const cat = classifyFurnishingCategory(r.desc);
    assert.equal(cat, 'commercialAppliances', r.desc);
    const seed = matchCommercialEquipmentSeed(r.desc, cat, 'mid');
    assert.notEqual(String(seed.brand || '').toUpperCase(), 'NARBUTAS', r.desc);
    assert.ok(!/optima/i.test(String(seed.model || '')), r.desc);
    assert.equal(seed.brand, r.expectBrand, r.desc);
    assert.ok(String(seed.model || '').toLowerCase().includes(r.expectModelSub.toLowerCase()), `Model "${seed.model}" should include "${r.expectModelSub}"`);
    assert.ok(seed.price > 0, r.desc);
    assert.ok(Array.isArray(seed.alternatives) && seed.alternatives.length > 0, r.desc);
  }

  // 2. Specified Nespresso Aguila 440 & Bobrick B-2888 hit deterministic EXACT_MATCH in veMatchAuto
  const aguilaMatch = await veMatchAuto(SCREENSHOT_ROWS[2].desc, null, [], brandNames, localCatalogs);
  assert.equal(aguilaMatch.matchTier, 'EXACT_MATCH');
  assert.equal(aguilaMatch.brand, 'Nespresso');
  assert.match(aguilaMatch.model || '', /Aguila\s*440/i);

  const bobrickMatch = await veMatchAuto('Bobrick B-2888 Surface-Mounted Multi-Roll Toilet Tissue Dispenser', null, [], brandNames, localCatalogs);
  assert.equal(bobrickMatch.matchTier, 'EXACT_MATCH');
  assert.equal(bobrickMatch.brand, 'Bobrick');
  assert.equal(bobrickMatch.model, 'B-2888');

  // 3. Generic power strip routes to genericAccessories -> Amazon
  const pwrDesc = '4-socket power strip with USB ports';
  assert.equal(classifyFurnishingCategory(pwrDesc), 'genericAccessories');
  const pwrSeed = matchCommercialEquipmentSeed(pwrDesc, 'genericAccessories', 'mid');
  assert.equal(pwrSeed.brand, 'Amazon');
  assert.ok(pwrSeed.price > 0);
});

console.log(`\n✅ ${passed}/${passed} commercial equipment, washroom & marketplace checks passed`);
process.exit(0);
