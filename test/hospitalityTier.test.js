// Hotel FF&E matching (src/utils/hospitalityTier.js): a hotel BOQ keeps to mid-to-high range
// products (without banning multi-range bedroom houses like Danube Home or Raha), and never
// misclassifies ordinary residential villas/bedrooms as hotel-only.
import assert from 'node:assert/strict';
import { isHospitalitySpec, isHospitalityProject, hospitalityPriority, isBudgetBrand } from '../src/utils/hospitalityTier.js';
import { VE_CATEGORY_CONFIG, classifyFurnishingCategory } from '../server/utils/veCategoryPriority.js';
import { classifyContractCategory } from '../server/utils/brandLogos.js';

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log(`  ok ${name}`); };

// The live hotel BOQ (Studio 184 keys)
const studio = [
    'TWIN BED - BED BASE: Somni Bed Base with larger storage space and patented internal structure.',
    'TWIN BED - HEADBOARD: Upholstered Headboard, Wooden Frame. Dimensions: W3100 X D50 X H1400 mm. Origin: QATAR',
    'TWIN BED - LUGGAGE RACK: Table top and legs: 30 mm solid wood',
    'TWIN BED - WORKING CHAIR: Wooden leg application. Upholstered seat and back.',
    'LIVING ROOM - LOUNGE CHAIR: Creating multiple combinations',
];

check('hotel lines read as hotel FF&E', () => {
    assert.equal(isHospitalitySpec(studio[0]), true);
    assert.equal(isHospitalitySpec(studio[1]), true);
    assert.equal(isHospitalitySpec(studio[2]), true);
    assert.equal(isHospitalitySpec('Minibar cabinet with fridge niche'), true);
    assert.equal(isHospitalitySpec('Hotel King size bed with upholstered headboard, 184 keys'), true);
});

check('staff-accommodation, office lines and plain residential bedrooms do not force hotel-only', () => {
    assert.equal(isHospitalitySpec('Steel bunk bed for labour camp, 190x90 cm'), false);
    assert.equal(isHospitalitySpec('Single bed hostel dormitory, MS strip base'), false);
    assert.equal(isHospitalitySpec('Task chair with mesh back and 5-star base'), false);
    assert.equal(isHospitalityProject(['King bed 180x200', 'Twin bed 120x200', 'Nightstand', 'Wardrobe']), false);
});

check('a whole hotel BOQ is a hotel project; a staff camp or an office is not', () => {
    assert.equal(isHospitalityProject(studio), true);
    assert.equal(isHospitalityProject(['Bunk bed steel', 'Twin bed', 'Headboard', 'Nightstand']), false);
    assert.equal(isHospitalityProject(['Workstation 1600', 'Task chair', 'Meeting table 8 pax', 'Pedestal']), false);
});

check('institutional camp makers and budgetary items are identified without banning multi-tier Danube Home or Raha', () => {
    assert.equal(isBudgetBrand('HADID'), true);
    assert.equal(isBudgetBrand('Some Maker', { budget_tier: 'budgetary' }), true);
    assert.equal(isBudgetBrand('Danube Home'), false);
    assert.equal(isBudgetBrand('Danube Home', { productTier: 'high' }), false);
    assert.equal(isBudgetBrand('Danube Home', { productTier: 'budgetary' }), true);
    assert.equal(isBudgetBrand('Home Centre', { budget_tier: 'mid' }), false);
    assert.equal(isBudgetBrand('Cloud Nine by Raha'), false);
    assert.equal(isBudgetBrand('Raha', { budget_tier: 'budgetary' }), false);
    assert.equal(isBudgetBrand('Arper', { budgetTier: 'high' }), false);
});

check('the hotel beds lane keeps Raha, Cloud Nine, Home Centre and Danube Home while excluding HADID steel', () => {
    const seq = hospitalityPriority('bedsAndAccommodation', VE_CATEGORY_CONFIG.bedsAndAccommodation.priorityBrands);
    assert.equal(seq[0], 'Raha');
    assert.equal(seq.includes('Home Centre'), true);
    assert.equal(seq.includes('Danube Home'), true);
    assert.equal(seq.includes('Cloud Nine by Raha'), true);
    for (const b of ['HADID', 'Nurus', 'NARBUTAS', 'Arper']) assert.equal(seq.includes(b), false, b);
});

check('other lanes keep their mid/high makers and drop institutional camp/steel makers', () => {
    const soft = hospitalityPriority('softSeating', VE_CATEGORY_CONFIG.softSeating.priorityBrands);
    assert.equal(soft[0], 'B&T Design');
    const steel = hospitalityPriority('steelStorage', VE_CATEGORY_CONFIG.steelStorage.priorityBrands);
    assert.equal(steel.includes('HADID'), false);
    assert.equal(new Set(soft).size, soft.length);
});

check('hotel lines are classified by their item, not their room ("TWIN BED - SIDE LAMP" is a lamp)', () => {
    const cases = {
        'TWIN BED - BED BASE: Providing a spacious environment': 'bedsAndAccommodation',
        'TWIN BED - HEADBOARD: Upholstered Headboard. Wooden Frame.': 'bedsAndAccommodation',
        'TWIN BED - LUGGAGE RACK: Table top and legs: 30 mm': 'bedsAndAccommodation',
        'TWIN BED - SIDE LAMP: Side Lamp. Origin: CHINA': 'genericAccessories',
        'TWIN BED - RUG: Made of 100% Polyester': 'genericAccessories',
        'LIVING ROOM - TV STAND: Contemporary design.': 'storage',
        'BAR CHAIR - BAR CHAIR: Elevate your home bar': 'diningSeating',
        'CURTAIN - CURTAIN: Fabric + Chiffon with American Rail. Total - 2812 SQM.': 'fitoutArchitectural',
        'Wardrobe with mirror doors 2 door': 'storage',
        'Workstation 1600x800 with screen': 'desking',
    };
    for (const [d, want] of Object.entries(cases)) assert.equal(classifyFurnishingCategory(d), want, d);
});

check('matched hotel products get their own category, not "Office Seating / Conference Chairs"', () => {
    const cases = [
        [['Office Seating', 'Conference Chairs', 'Emmett Vertical Tufted Headboard', ''], 'Furniture/Beds'],
        [['Furniture', 'Beds', 'Somni Base', 'storage bed base'], 'Furniture/Beds'],
        [['', '', 'Quadro Bedside Table', ''], 'Storage/cabinets'],
        [['', '', 'Brass and Black Oval Wall Sconce', ''], 'Lighting/Decorative Lighting'],
        [['', '', 'Myza Rug - 200x290 cm', ''], 'Flooring/Broadloom'],
        [['', '', 'Mid-Century Media Console', ''], 'Storage/credenzas'],
        [['', '', 'Catifa Sensit', 'chair'], 'Office Seating/Conference Chairs'],
    ];
    for (const [args, want] of cases) {
        const r = classifyContractCategory(...args);
        assert.equal(`${r.mainCategory}/${r.subCategory}`, want, args[2]);
    }
});

console.log(`hospitality tier: ${passed} checks passed`);