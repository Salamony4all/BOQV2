// Fit-out matching (searchFitoutHybrid) on the catalogue seed, as when the database cannot be
// reached or gives no search vector: the line's own item, or none. The lines are the ones the
// Value Engineer got wrong live on 1 Dec 2026 (WC, shower and bathtub as a glass door, basin as a
// shower, fire hose reel cabinet as artwork) and the ones it got right.
import assert from 'node:assert/strict';
import { searchFitoutHybrid, fitoutHeadline, fitoutItemFits } from '../server/repositories/supabaseCatalogRepo.js';

let passed = 0;
const check = async (name, fn) => {
    await fn();
    passed++;
    console.log(`  ok ${name}`);
};

const top = async (line, unit = '') => (await searchFitoutHybrid({ queryText: line, tier: 'mid', unitHint: unit, topK: 3 }))[0]?.code || null;

await check('sanitary lines get their own item, not a glass door or a shower', async () => {
    assert.equal(await top('Floor-Mounted Water Closet — Vitreous china floor/wall-mounted WC (~700 x 380 x 400 mm) – dual-flush concealed cistern, soft-close seat, angle valve and connections. | Qty: 4, Unit: Nos', 'Nos'), 'MEP-SAN-02');
    assert.equal(await top('Wash Hand Basin with Mixer — Counter or wall-hung ceramic wash basin (~550 x 450 mm) – chrome single-lever mixer, waste and trap, installed on vanity or wall. | Qty: 7, Unit: Nos', 'Nos'), 'MEP-SAN-03');
    assert.equal(await top('Shower Unit with Mixer — Shower unit (~900 x 900 mm) – tiled or acrylic tray, chrome thermostatic mixer, hand shower and drain. | Qty: 3, Unit: Nos', 'Nos'), 'MEP-SAN-04');
});

await check('a 65 inch display is the AV item', async () => {
    assert.equal(await top('65 inch UHD commercial display (~1450 x 840 mm) – wall-mounted on fixed bracket, with HDMI and power point provision. | Qty: 7, Unit: Nos', 'Nos'), 'MEP-AV-01');
});

await check('an item the catalogue does not have is no match, not the least bad item', async () => {
    assert.equal(await top('Bathtub | Qty: 2, Unit: Nos', 'Nos'), null);
    assert.equal(await top('Recessed fire hose reel cabinet (~750 x 750 x 200 mm) – red powder-coated steel, 30 m rubber hose reel and nozzle. | Qty: 1, Unit: Nos', 'Nos'), null);
    assert.equal(await top('Fire extinguisher, 6 kg dry powder'), null); // the site safety pack is a preliminary, not this
});

await check('a toilet cubicle door is a door, not a WC suite', async () => {
    const code = await top('Toilet cubicle door (~800 x 2000 mm) – HPL or phenolic panel leaf, stainless steel hinges, latch and indicator lock. | Qty: 6, Unit: Nos', 'Nos');
    assert.match(code, /^DR-/);
});

await check('the lines matched right before still match the same', async () => {
    assert.equal(await top('12.5 mm gypsum board false ceiling on 0.5 mm concealed galvanized MF steel furring grid, taped and jointed, matte emulsion paint finish | Qty: 998, Unit: SQM', 'SQM'), 'CL-GYP-01');
    assert.equal(await top('Anti-Slip Porcelain Wet Area Floor Tile — Rectified anti-slip porcelain floor tile (600x600x10 mm), R10 matte finish, on waterproofed screed with epoxy grout', 'SQM'), 'FL-POR-01');
    assert.match(await top('Carpet Tile Flooring — Heavy-duty tufted nylon carpet tile (500x500 mm) – bitumen/acoustic backing, Class 33, Bfl-s1, for VIP lounges.', 'SQM'), /^FL-CPT-/);
    assert.equal(await top('100 mm acoustic drywall partition – double 12.5 mm plasterboard each side on 70 mm galvanized C-studs with 50 mm 60 kg/m3 rockwool infill', 'LM'), 'PT-DRY-01');
    assert.equal(await top('Glazed Partition Wall — 12 mm slimline toughened glass partition (~2700 mm high) in powder-coated aluminium head and sill channels', 'LM'), 'PT-GLS-01');
    assert.equal(await top('100 mm high porcelain tile or painted MDF skirting fixed with adhesive along room perimeters', 'LM'), 'FN-SKT-01');
    assert.equal(await top('Glazed swing entrance door (~1200 x 2400 mm) – 12 mm toughened glass leaf, powder-coated aluminium frame, patch fittings and floor spring.', 'Nos'), 'DR-GLS-01');
    assert.equal(await top('Solid-core flush laminate single leaf swing door (900 x 2100 x 45 mm) – hardwood frame, stainless steel hinges and lockset.', 'Nos'), 'DR-SWG-01');
});

await check('lines with no trade rule are matched by the item they name', async () => {
    assert.equal(await top('Emulsion paint to walls, two coats on primer', 'SQM'), 'FN-PNT-01');
    assert.equal(await top('Item 3 — Emulsion paint to walls, two coats on primer', 'SQM'), 'FN-PNT-01');
    assert.match(await top('Motorised roller blinds with blackout fabric', 'SQM'), /^WN-/);
    assert.equal(await top('Backlit vanity mirror above basins', 'Nos'), 'FN-MIR-01');
});

await check("the line's name is its text before the first dash, bracket or comma", async () => {
    assert.equal(fitoutHeadline('Floor-Mounted Water Closet — Vitreous china WC (~700 mm)'), 'Floor-Mounted Water Closet');
    assert.equal(fitoutHeadline('Bathtub | Qty: 2, Unit: Nos'), 'Bathtub');
    assert.equal(fitoutHeadline('Recessed fire hose reel cabinet (~750 x 750 x 200 mm) – red'), 'Recessed fire hose reel cabinet');
});

await check('an item scoring at or below zero never fits, a trade rule or code always does', async () => {
    const row = { code: 'X-1', name: 'Anything', sub_trade: '', spec_mid: '' };
    assert.equal(fitoutItemFits(row, { cleanQuery: 'anything at all', tradeBoost: 0.42, finalScore: -0.1 }), false);
    assert.equal(fitoutItemFits(row, { cleanQuery: 'something else', tradeBoost: 0.42, finalScore: 0.5 }), true);
    assert.equal(fitoutItemFits(row, { cleanQuery: 'something else', codeHit: 0.4, finalScore: 0.5 }), true);
    assert.equal(fitoutItemFits(row, { cleanQuery: 'something else', vecSim: 0.7, finalScore: 0.5 }), true);
    assert.equal(fitoutItemFits(row, { cleanQuery: 'something else', vecSim: 0.3, finalScore: 0.5 }), false);
});

console.log(`fitout matching: ${passed} checks passed`);
