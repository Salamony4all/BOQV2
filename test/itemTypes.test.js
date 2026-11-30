// One item-type list for catalogue products and BOQ lines: a task chair line only takes task chairs.
import assert from 'node:assert/strict';
import { classifyLineItem, classifyProductItem, detectItemType, itemTypeSearch, isItemType, NOT_FURNITURE } from '../server/utils/itemTypes.js';

let n = 0;
const check = async (name, fn) => { await fn(); n++; console.log(`  ✓ ${name}`); };
const product = (model, extra = {}) => classifyProductItem({ model, ...extra });

await check('the last noun of a name is the item: a modesty panel for a workstation is a screen', () => {
  assert.equal(detectItemType('NARBUTAS Workstation Modesty Panel').type, 'screen');
  assert.equal(detectItemType('Table lamp').type, 'lamp');
  assert.equal(detectItemType('Fe2 H160 L80 Wardrobe Cabinet').type, 'wardrobe');
  assert.equal(detectItemType('NOVA O Side Return Desk 1200x800').type, 'desk-return');
});
await check('words after "with" or "&" are extras', () => {
  assert.equal(detectItemType('Lamy Lounge Premium S with Pouf').type, 'armchair');
  assert.equal(detectItemType('Reefs solitary Belize 1,5-seater bench with privacy panel and electrification').type, 'bench');
});
await check('the catalogue label opens the description, and a bare "Chairs" takes a more exact field', () => {
  assert.equal(product('Rest 5 Prong Swivel Office #20327687', { sub_category: 'Chairs', description: 'Chairs. Rest is simple, minimal yet distinguished chair.' }).itemType, 'task-chair');
  assert.equal(product('Zaza Chair', { sub_category: 'Executive Chairs' }).itemType, 'task-chair');
  assert.equal(product('S Chair 4 Leg Visitor Chair #1194142', { sub_category: 'Office Chairs', description: 'Chairs. S-Chair provides tilt.' }).itemType, 'chair');
});
await check('a catalogue "Chairs" is not its "Armchairs"', () => {
  assert.equal(product('Winx WX 880.15 #20304898', { sub_category: 'Armchairs', description: 'Chairs. Type WX 880.15 is built on a conical five-star base.' }).itemType, 'chair');
  assert.equal(product('Kav #20276835', { sub_category: 'Lounges', description: 'Armchairs. Kav is one of B&T Design’s early lounge designs.' }).itemType, 'armchair');
});
await check('the model name corrects the catalogue label within one group', () => {
  assert.equal(product('Rego Lounge Pouf #20276980', { sub_category: 'Lounges', description: 'Armchairs. Meet Rego Lounge.' }).itemType, 'pouf');
  assert.equal(product('Round Multipurpose Meeting Table #20772949', { sub_category: 'Meeting Tables', description: 'Desks. Modern offices.' }).itemType, 'meeting-table');
});
await check('a bare word in the name corrects the catalogue only when it names another kind', () => {
  assert.equal(product('Noda Sofa #20276930', { sub_category: 'Sofas', description: 'Armchairs. Meet the modular sofa family Noda.' }).itemType, 'sofa');
  assert.equal(product('Zinta Lounge #1252951', { sub_category: 'Sofas', description: 'Sofas. Zinta is a modular sofa system.' }).itemType, 'sofa');
  assert.equal(product('Luna Single Sofa', { sub_category: 'Sofas' }).itemType, 'armchair');
  assert.equal(product('Organix Corner System #20304844', { description: 'Sofas. Organix corner system.' }).itemType, 'l-sofa');
  assert.equal(product('Verb High Desk').itemType, 'bar-table');
  // a booth filed under sofas is a booth
  assert.equal(product('SP B64', { sub_category: 'Sofa', description: '– Session Booth is a very configurable and stylish meeting pod, with power and lighting' }).itemType, 'booth');
});
await check('several people at L-shaped desks are a workstation', () => {
  const r = product('Cluster of 4 L-Shape Desk + Shape White Leg', { sub_category: 'Workstation' });
  assert.equal(r.itemType, 'workstation');
  assert.equal(r.shape, 'l');
  assert.equal(r.seats, 4);
  assert.equal(product('PLANA Executive Desk with Side Return', { sub_category: 'Executive Desks' }).itemType, 'l-desk');
  assert.equal(product('L-shaped Reception Desk', { sub_category: 'Reception Desk' }).itemType, 'reception-desk');
});
await check('beds by name and by mattress size; a mattress is not a bed', () => {
  assert.equal(product('HD580 - Single Bed with Wire Mesh', { sub_category: 'Beds' }).itemType, 'single-bed');
  assert.equal(product('HD590 - Bunk Bed with Wire Mesh', { sub_category: 'Beds' }).itemType, 'bunk-bed');
  assert.equal(classifyLineItem('Bed 180x200 with storage').itemType, 'double-bed');
  assert.equal(classifyLineItem('Mattress 160x200 pocket spring').itemType, 'mattress');
});
await check('bedroom case goods: a dressing table is a dresser, not a table', () => {
  assert.equal(classifyLineItem('Dressing table with mirror and stool').itemType, 'dresser');
  assert.equal(classifyLineItem('Chest of drawers, 5 drawers').itemType, 'dresser');
  assert.equal(classifyLineItem('Bedside table with 2 drawers').itemType, 'bedside-table');
  assert.equal(product('Lumi Dressing Table', { description: 'Dresser. Lumi Dressing Table by Home Centre.' }).itemType, 'dresser');
});
await check('an entry its own page could not confirm is not offered', () => {
  assert.equal(product('Elliot Meeting Table', { description: 'Unverified catalog entry: no official Pedrali product page was found for an "Elliot" meeting table.' }).itemType, null);
});
await check('a base\'s shape is not the top\'s', () => {
  assert.equal(product('Dizzie | H 105 - Square base', { description: 'Standing tables. Table with square base in white glossy steel.' }).shape, null);
  assert.equal(product('Connect CO 5626', { description: 'Contract tables. Round work desk on wooden base.' }).shape, 'round');
});
await check('BOQ lines: the head decides, the extras do not', () => {
  const t = (s) => classifyLineItem(s).itemType;
  assert.equal(t('Task chair Swivel chair with upholstered backrest | SEDUS-GERMANY | Qty: 4'), 'task-chair');
  assert.equal(t('Conference Table Meeting table (8 seats) with cut-outs for rectangular grommets'), 'meeting-table');
  assert.equal(t('Supply and install executive desk 2000x1000 with side return and mobile pedestal'), 'l-desk');
  assert.equal(t('Workstation cluster of 4 persons with desk screens, pedestals and cable trays'), 'workstation');
  assert.equal(t('Visitor chair, cantilever, upholstered seat'), 'chair');
  assert.equal(t('Phone booth single person'), 'booth');
  assert.equal(t('Corner sofa L-shaped 5 seats'), 'l-sofa');
  assert.equal(t('65" LED display screen with wall bracket'), 'av');
  assert.equal(classifyLineItem('Round meeting table 1200 dia for 4 persons').shape, 'round');
  assert.equal(classifyLineItem('Sofa 2.5-seater sofa, free-standing').seats, 2.5);
});
await check('what a line may take: a side chair is a dining chair; a chair is only the closest thing to a task chair', () => {
  assert.deepEqual(itemTypeSearch('dining-chair').exact, ['dining-chair', 'chair']);
  assert.deepEqual(itemTypeSearch('task-chair'), { exact: ['task-chair'], near: ['chair'] });
  assert.deepEqual(itemTypeSearch('nonsense'), { exact: [], near: [] });
  assert.equal(isItemType('l-sofa'), true);
  assert.equal(NOT_FURNITURE.has('av'), true);
});

console.log(`\n${n} item-type checks passed`);
