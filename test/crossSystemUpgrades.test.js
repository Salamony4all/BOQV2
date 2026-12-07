import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  packShapeOnlyGlb,
  resolveGlbUpstreamSource,
  resolveProductGlbUrl,
} from '../server/utils/glbModelCatalog.js';
import { resolveProductTier } from '../server/utils/productTierUtils.js';
import { extractSpecifiedProductDetails } from '../server/utils/veAutoDetectUtils.js';
import {
  invalidateScannerReadCache,
  toPublicDigestRow,
  toPublicDigestConfig,
} from '../server/utils/marketScannerEngine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

let passed = 0;
function check(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}:`, err.message);
    process.exitCode = 1;
  }
}

console.log('\n🔬 Cross-System Upgrade & Anti-Hardcoding Test Suite\n');

check('1. resolveProductGlbUrl keeps brand .glb URL when present and resolves commercial CC-BY-4.0 GLBs + legacy upgrades', () => {
  const brandOwn = resolveProductGlbUrl(
    {
      model: 'Custom Chair',
      itemType: 'task-chair',
      modelGlbUrl: 'https://cdn.brand.example/3d/chair.glb',
      modelGlbDimensionsM: [0.65, 0.95, 0.62],
    },
    { origin: 'https://boqv-2.vercel.app' },
  );
  assert.equal(brandOwn.modelGlbUrl, 'https://cdn.brand.example/3d/chair.glb');
  assert.equal(brandOwn.modelGlbSource, 'brand');
  assert.equal(brandOwn.modelGlbLicense, 'manufacturer');
  assert.deepEqual(brandOwn.modelGlbDimensionsM, [0.65, 0.95, 0.62]);

  const bedFallback = resolveProductGlbUrl(
    { model: 'Cloud Nine King Divan Bed Set', itemType: 'double-bed' },
    { origin: 'https://boqv-2.vercel.app/' },
  );
  assert.equal(bedFallback.modelGlbUrl, 'https://boqv-2.vercel.app/api/models/glb/hotel-bed-king-tufted.glb');
  assert.equal(bedFallback.modelGlbSource, 'commercial-cc-by');
  assert.equal(bedFallback.modelGlbLicense, 'CC-BY-4.0');
  assert.ok(Array.isArray(bedFallback.modelGlbDimensionsM) && bedFallback.modelGlbDimensionsM.length === 3);

  const roundTable = resolveProductGlbUrl(
    { model: 'Round Meeting Table Ø1200', itemType: 'meeting-table', itemShape: 'round' },
    { origin: 'https://boqv-2.vercel.app' },
  );
  assert.equal(roundTable.modelGlbUrl, 'https://boqv-2.vercel.app/api/models/glb/meeting-table-round.glb');

  const taskChair = resolveProductGlbUrl(
    { brand: 'Herman Miller', model: 'Sayl Ergonomic Mesh Task Chair', itemType: 'task-chair' },
    { origin: 'https://boqv-2.vercel.app' },
  );
  assert.equal(taskChair.modelGlbUrl, 'https://boqv-2.vercel.app/api/models/glb/task-chair-mesh.glb');

  const execChair = resolveProductGlbUrl(
    { brand: 'Sedus', model: 'Executive High-Back Leather Director Chair', itemType: 'task-chair' },
    { origin: 'https://boqv-2.vercel.app' },
  );
  assert.equal(execChair.modelGlbUrl, 'https://boqv-2.vercel.app/api/models/glb/executive-chair-leather.glb');

  const lDesk = resolveProductGlbUrl(
    { brand: 'Narbutas', model: 'Air Executive L-Shaped Desk with Return', itemType: 'l-desk' },
    { origin: 'https://boqv-2.vercel.app' },
  );
  assert.equal(lDesk.modelGlbUrl, 'https://boqv-2.vercel.app/api/models/glb/l-desk-executive-return.glb');

  const lSofa = resolveProductGlbUrl(
    { brand: 'Minotti', model: 'Freeman Corner Sectional Sofa', itemType: 'l-sofa' },
    { origin: 'https://boqv-2.vercel.app' },
  );
  assert.equal(lSofa.modelGlbUrl, 'https://boqv-2.vercel.app/api/models/glb/l-sofa-sectional-corner.glb');

  const kitchenBase = resolveProductGlbUrl(
    { brand: 'Nolte', model: 'Handleless Matte Lacquer Kitchen Base Unit', itemType: 'kitchen' },
    { origin: 'https://boqv-2.vercel.app' },
  );
  assert.equal(kitchenBase.modelGlbUrl, 'https://boqv-2.vercel.app/api/models/glb/kitchen-cabinet-handleless.glb');

  const kitchenFluted = resolveProductGlbUrl(
    { brand: 'Poliform', model: 'Fluted Oak Branded Kitchen Cabinet 1200mm', itemType: 'kitchen-counter' },
    { origin: 'https://boqv-2.vercel.app' },
  );
  assert.equal(kitchenFluted.modelGlbUrl, 'https://boqv-2.vercel.app/api/models/glb/kitchen-cabinet-fluted-1200.glb');

  const upgradedLegacy = resolveGlbUpstreamSource('GothicBed_01.glb');
  assert.equal(upgradedLegacy.kind, 'commercial-glb');
  assert.equal(upgradedLegacy.slug, 'hotel-bed-king-tufted');
  assert.equal(upgradedLegacy.upgradedFrom, 'GothicBed_01');
  assert.equal(upgradedLegacy.license, 'CC-BY-4.0');
  assert.ok(upgradedLegacy.urls.length >= 1);
});

check('2. packShapeOnlyGlb emits valid GLB 2.0 binary with JSON + inline BIN chunk', () => {
  const sampleGltf = {
    asset: { version: '2.0' },
    images: [{ uri: 'diffuse.png' }],
    textures: [{ source: 0 }],
    samplers: [{}],
    materials: [{ name: 'wood' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
    buffers: [{ uri: 'mesh.bin', byteLength: 6 }],
  };
  const glb = packShapeOnlyGlb(sampleGltf, Buffer.from([10, 20, 30, 40, 50, 60]));
  assert.equal(glb.readUInt32LE(0), 0x46546c67);
  assert.equal(glb.readUInt32LE(4), 2);
  assert.equal(glb.readUInt32LE(8), glb.length);
  const jsonLen = glb.readUInt32LE(12);
  assert.equal(glb.readUInt32LE(16), 0x4e4f534a);
  const embeddedJson = JSON.parse(glb.subarray(20, 20 + jsonLen).toString('utf8').trim());
  assert.equal(embeddedJson.images, undefined);
  assert.equal(embeddedJson.textures, undefined);
  assert.deepEqual(embeddedJson.buffers, [{ byteLength: 6 }]);
  assert.equal(glb.readUInt32LE(20 + jsonLen + 4), 0x004e4942);
});

check('3. resolveProductTier classifies multi-range bed & furniture brands by OMR price', () => {
  assert.equal(resolveProductTier({ item_type: 'double-bed', price: 110, currency: 'OMR' }, 'budgetary', 'danube-home'), 'budgetary');
  assert.equal(resolveProductTier({ item_type: 'double-bed', price: 220, currency: 'OMR' }, 'budgetary', 'danube-home'), 'mid');
  assert.equal(resolveProductTier({ item_type: 'double-bed', price: 495, currency: 'OMR' }, 'budgetary', 'danube-home'), 'high');
  assert.equal(resolveProductTier({ item_type: 'double-bed', price: 395, currency: 'OMR' }, 'mid', 'raha'), 'high');
  assert.equal(resolveProductTier({ item_type: 'single-bed', price: 185, currency: 'OMR' }, 'mid', 'home-centre'), 'mid');
  assert.equal(resolveProductTier({ item_type: 'mattress', price: 950, currency: 'USD' }, 'mid', 'raha'), 'high');
});

check('4. Zero hardcoded model names in extractSpecifiedProductDetails', () => {
  assert.equal(extractSpecifiedProductDetails('Supply and installation of Nova workstation 1600x800mm', []), null);
  assert.equal(extractSpecifiedProductDetails('Lobby lounge chair upholstered in fabric', []), null);
  assert.equal(extractSpecifiedProductDetails('Skill folding training table 1400x700mm', []), null);
  const branded = extractSpecifiedProductDetails('Herman Miller - Sayl ergonomic task chair', []);
  assert.ok(branded && /herman miller/i.test(branded.brand));
});

check('5. veAutoDetectUtils preserves _sources, lensCandidates, imageUrl/modelGlbUrl schema & Preferred Partner priority', () => {
  const src = fs.readFileSync(path.join(rootDir, 'server/utils/veAutoDetectUtils.js'), 'utf8');
  assert.ok(!/const\s+modelPatterns\s*=/.test(src), 'hardcoded modelPatterns array must stay deleted');
  assert.ok(src.includes('const searchSources = Array.isArray(parsed._sources)'), '_sources must be preserved as searchSources');
  assert.ok(src.includes('VISUAL LENS EVIDENCE'), 'lensCandidates evidence block must be injected');
  assert.ok(src.includes('"imageUrl"') && src.includes('"modelGlbUrl"'), 'strict JSON schema must request imageUrl and modelGlbUrl');
  assert.ok(src.includes('MANDATORY PREFERRED PARTNER PRIORITY'), 'Preferred partner rule for non-branded BOQs must be present');
});

check('6. veMatchUtils preserves searchSources and routes beds category', () => {
  const src = fs.readFileSync(path.join(rootDir, 'server/utils/veMatchUtils.js'), 'utf8');
  assert.ok(src.includes('searchSources'), 'veGetProductDetails must preserve searchSources');
  assert.ok(src.includes('"beds": []') && src.includes('beds: Array.isArray(result.beds)'), 'veRouteCategories must include beds array');
});

check('7. Market Radar stays strictly on-demand, masks digests, and normalizes bare currencies', () => {
  const engineSrc = fs.readFileSync(path.join(rootDir, 'server/utils/marketScannerEngine.js'), 'utf8');
  const getStatsSlice = engineSrc.slice(engineSrc.indexOf('export async function getStats'), engineSrc.indexOf('export async function listProjects'));
  assert.ok(!getStatsSlice.includes('maybeRunOpportunisticObserver'), 'getStats must not spawn background observer scrapes');
  assert.ok(engineSrc.includes('SCANNER_READ_CACHE'), 'read cache must guard Supabase against repeated reads');
  invalidateScannerReadCache();
  assert.equal(toPublicDigestRow({ recipient: 'https://hooks.slack.com/services/secret' }).recipient, 'Webhook');
  assert.equal(toPublicDigestConfig({ webhook_url: 'https://hooks.example/abc' }).webhook_url, '');
});

console.log(`\n✅ ${passed}/7 cross-system upgrade checks passed`);
if (passed !== 7) process.exit(1);
