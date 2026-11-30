// Bedroom items in the Value Engineer: beds, mattresses, bedside tables and dressers share the
// bedroom lane (HADID, Danube Home, Raha, Home Centre, Cloud Nine by Raha); wardrobes stay with storage.
import assert from 'node:assert/strict';
import { classifyFurnishingCategory, VE_CATEGORY_CONFIG } from '../server/utils/veCategoryPriority.js';
import { BRAND_SPECIALTIES, detectSpecArchetype } from '../server/utils/veBrandSpecialties.js';
import { isBedroomFurnitureHeadline } from '../server/utils/specArchetypes.js';
import { itemCacheTag } from '../server/utils/catalogItemTags.js';

let n = 0;
const check = async (name, fn) => { await fn(); n++; console.log(`  ✓ ${name}`); };

await check('mattresses, bedside tables and dressers take the bedroom lane with the beds', () => {
  for (const line of [
    'Mattress 180x200 pocket spring',
    'Bedside table with 2 drawers',
    'Night stand, oak veneer',
    'Dressing table with mirror and stool',
    'Chest of drawers, 5 drawers',
    'King size bed 180x200 with upholstered headboard',
  ]) {
    assert.equal(classifyFurnishingCategory(line), 'bedsAndAccommodation', line);
    assert.equal(detectSpecArchetype(line), 'bedsAndAccommodation', line);
  }
});
await check('the item named first decides: a sofa bed with its mattress is a sofa; a wardrobe stays with storage', () => {
  assert.equal(isBedroomFurnitureHeadline('sofa bed with mattress'), false);
  assert.notEqual(classifyFurnishingCategory('3 seater sofa bed with mattress'), 'bedsAndAccommodation');
  assert.equal(classifyFurnishingCategory('Wardrobe 3 doors with hanging rail'), 'storage');
});
await check('the bedroom lane offers the local bedroom brands after HADID', () => {
  assert.deepEqual(VE_CATEGORY_CONFIG.bedsAndAccommodation.priorityBrands, ['HADID', 'Danube Home', 'Raha', 'Home Centre', 'Cloud Nine by Raha']);
  assert.ok(BRAND_SPECIALTIES.bedsAndAccommodation.includes('raha'));
  assert.ok(BRAND_SPECIALTIES.bedsAndAccommodation.includes('danube home'));
});
await check('answers cached for bedroom items before the catalogue gained them are not reused', () => {
  assert.equal(itemCacheTag('double-bed'), 'double-bed@1');
  assert.equal(itemCacheTag('mattress'), 'mattress@1');
  assert.equal(itemCacheTag('task-chair'), 'task-chair');
  assert.equal(itemCacheTag(null), '');
});

console.log(`\n${n} bedroom lane checks passed`);
