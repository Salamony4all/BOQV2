/**
 * URL-based 3D .glb Model Registry & Binary GLB 2.0 Packer.
 *
 * Maps every catalog / BOQ `itemType` (+ `itemShape`) to verified CC0 3D furniture models
 * hosted via `/api/models/glb/<id>.glb`, while preserving any official `.glb` URL scraped
 * directly from a brand's own product page (`modelGlbUrl`).
 */
import { productItemOf } from './catalogItemTags.js';

const DEFAULT_PUBLIC_ORIGIN = String(
  process.env.PUBLIC_APP_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '') ||
  'https://boqv-2.vercel.app'
).replace(/\/+$/, '');

export const GLB_BY_ITEM_TYPE = {
  'task-chair': { id: 'modern_arm_chair_01', name: 'Modern Swivel Task Chair', dimensionsM: [0.64, 0.92, 0.62] },
  chair: { id: 'dining_chair_02', name: 'Contract Chair', dimensionsM: [0.54, 0.84, 0.56] },
  'dining-chair': { id: 'dining_chair_02', name: 'Dining Chair', dimensionsM: [0.52, 0.84, 0.55] },
  'auditorium-seat': { id: 'dining_chair_02', name: 'Auditorium Chair', dimensionsM: [0.56, 0.88, 0.58] },
  armchair: { id: 'mid_century_lounge_chair', name: 'Lounge Armchair', dimensionsM: [0.78, 0.82, 0.80] },
  lounger: { id: 'mid_century_lounge_chair', name: 'Lounge Chair', dimensionsM: [0.80, 0.80, 0.85] },
  stool: { id: 'bar_chair_round_01', name: 'Bar / Counter Stool', dimensionsM: [0.44, 0.88, 0.44] },
  bench: { id: 'painted_wooden_bench', name: 'Bench Seat', dimensionsM: [1.50, 0.48, 0.45] },
  booth: { id: 'painted_wooden_bench', name: 'Acoustic / Diner Booth', dimensionsM: [1.60, 1.35, 0.72] },
  pouf: { id: 'Ottoman_01', name: 'Ottoman / Pouf', dimensionsM: [0.58, 0.44, 0.58] },
  sofa: { id: 'Sofa_01', name: 'Sofa', dimensionsM: [2.10, 0.82, 0.92] },
  'l-sofa': { id: 'Sofa_01', name: 'L-Shaped Corner Sofa', dimensionsM: [2.60, 0.82, 1.80] },
  desk: { id: 'metal_office_desk', name: 'Office Desk', dimensionsM: [1.60, 0.75, 0.80] },
  'l-desk': { id: 'metal_office_desk', name: 'L-Shaped Executive Desk', dimensionsM: [1.80, 0.75, 1.60] },
  workstation: { id: 'metal_office_desk', name: 'Workstation Desk', dimensionsM: [1.60, 0.75, 1.40] },
  'reception-desk': { id: 'metal_office_desk', name: 'Reception Counter', dimensionsM: [2.20, 1.05, 0.80] },
  'desk-return': { id: 'metal_office_desk', name: 'Desk Side Return', dimensionsM: [1.20, 0.75, 0.60] },
  'meeting-table': { id: 'dining_table', roundId: 'round_wooden_table_01', name: 'Meeting Table', dimensionsM: [2.40, 0.75, 1.10] },
  'dining-table': { id: 'dining_table', roundId: 'round_wooden_table_01', name: 'Dining Table', dimensionsM: [1.80, 0.75, 0.95] },
  table: { id: 'dining_table', roundId: 'round_wooden_table_01', name: 'Contract Table', dimensionsM: [1.60, 0.75, 0.90] },
  'bar-table': { id: 'dining_table', roundId: 'round_wooden_table_01', name: 'High / Bar Table', dimensionsM: [1.40, 1.05, 0.70] },
  'coffee-table': { id: 'modern_coffee_table_01', roundId: 'coffee_table_round_01', name: 'Coffee Table', dimensionsM: [1.10, 0.42, 0.65] },
  'side-table': { id: 'side_table_01', name: 'Side Table', dimensionsM: [0.55, 0.55, 0.55] },
  'console-table': { id: 'ClassicConsole_01', name: 'Console Table', dimensionsM: [1.30, 0.78, 0.42] },
  'bedside-table': { id: 'ClassicNightstand_01', name: 'Bedside Table / Nightstand', dimensionsM: [0.55, 0.55, 0.45] },
  'single-bed': { id: 'vintage_day_bed', name: 'Single Bed', dimensionsM: [1.10, 1.05, 2.05] },
  mattress: { id: 'vintage_day_bed', name: 'Mattress / Divan Bed', dimensionsM: [1.60, 0.55, 2.00] },
  'double-bed': { id: 'GothicBed_01', name: 'Queen / King Double Bed', dimensionsM: [1.85, 1.15, 2.10] },
  'bunk-bed': { id: 'GothicBed_01', name: 'Bunk Bed', dimensionsM: [1.05, 1.75, 2.05] },
  wardrobe: { id: 'modern_wooden_cabinet', name: 'Wardrobe', dimensionsM: [1.60, 2.10, 0.60] },
  locker: { id: 'modern_wooden_cabinet', name: 'Locker Cabinet', dimensionsM: [0.90, 1.85, 0.50] },
  cabinet: { id: 'modern_wooden_cabinet', name: 'Storage Cabinet', dimensionsM: [1.00, 1.20, 0.45] },
  storage: { id: 'modern_wooden_cabinet', name: 'Storage Unit', dimensionsM: [1.20, 1.20, 0.48] },
  credenza: { id: 'chinese_commode', name: 'Credenza / Sideboard', dimensionsM: [1.60, 0.78, 0.48] },
  dresser: { id: 'chinese_commode', name: 'Dresser / Chest of Drawers', dimensionsM: [1.10, 0.85, 0.48] },
  pedestal: { id: 'drawer_cabinet', name: 'Mobile Pedestal', dimensionsM: [0.44, 0.60, 0.56] },
  filing: { id: 'drawer_cabinet', name: 'Filing Cabinet', dimensionsM: [0.50, 1.32, 0.62] },
  shelving: { id: 'steel_frame_shelves_01', name: 'Shelving Unit', dimensionsM: [1.20, 1.85, 0.40] },
  screen: { id: 'chinese_screen_panels', name: 'Privacy / Acoustic Screen', dimensionsM: [1.50, 1.40, 0.08] },
  partition: { id: 'chinese_screen_panels', name: 'Acoustic Partition', dimensionsM: [1.60, 1.60, 0.10] },
  whiteboard: { id: 'chinese_screen_panels', name: 'Mobile Whiteboard', dimensionsM: [1.50, 1.75, 0.50] },
  'acoustic-panel': { id: 'chinese_screen_panels', name: 'Acoustic Wall Panel', dimensionsM: [1.20, 1.20, 0.06] },
  plant: { id: 'pachira_aquatica_01', name: 'Planter / Indoor Plant', dimensionsM: [0.65, 1.45, 0.65] },
  lamp: { id: 'modern_ceiling_lamp_01', name: 'Lighting Fixture', dimensionsM: [0.45, 0.65, 0.45] },
  mirror: { id: 'ornate_mirror_01', name: 'Mirror', dimensionsM: [0.80, 1.20, 0.06] },
  'coat-stand': { id: 'industrial_pipe_lamp', name: 'Coat Stand', dimensionsM: [0.45, 1.75, 0.45] },
};

/** Valid Poly Haven IDs permitted through `/api/models/glb/:id`. */
export const ALLOWED_FREE_GLB_IDS = new Set(
  Object.values(GLB_BY_ITEM_TYPE).flatMap((v) => [v.id, v.roundId].filter(Boolean))
);

/**
 * Resolve a URL-based `.glb` 3D model reference for any catalog / matched product.
 * Official `.glb` URLs scraped from a brand's own product page ALWAYS win over CC0 defaults.
 */
export function resolveProductGlbUrl(product = {}, { origin = DEFAULT_PUBLIC_ORIGIN } = {}) {
  const cleanOrigin = String(origin || DEFAULT_PUBLIC_ORIGIN).replace(/\/+$/, '');
  const existing = String(product?.modelGlbUrl || product?.model_glb_url || '').trim();
  if (/^https?:\/\/.+\.glb(?:\?.*)?$/i.test(existing) && !existing.includes('/api/models/')) {
    return {
      modelGlbUrl: existing,
      modelGlbSource: 'brand',
      modelGlbLicense: 'manufacturer',
      modelGlbDimensionsM: product?.modelGlbDimensionsM || null,
    };
  }

  let itemType = String(product?.itemType || product?.item_type || '').toLowerCase().trim();
  let itemShape = String(product?.itemShape || product?.item_shape || '').toLowerCase().trim();
  if (!itemType) {
    const inferred = productItemOf(product || {});
    itemType = inferred?.itemType || '';
    itemShape = itemShape || inferred?.shape || '';
  }

  const entry = GLB_BY_ITEM_TYPE[itemType] || null;
  if (!entry) {
    if (existing && /^https?:\/\//i.test(existing)) {
      return {
        modelGlbUrl: existing,
        modelGlbSource: existing.includes('/api/models/') ? 'free-cc0' : 'brand',
        modelGlbLicense: existing.includes('/api/models/') ? 'CC0' : 'manufacturer',
        modelGlbDimensionsM: null,
      };
    }
    return { modelGlbUrl: null, modelGlbSource: null, modelGlbLicense: null, modelGlbDimensionsM: null };
  }

  const chosenId = (itemShape === 'round' || itemShape === 'circle' || itemShape === 'oval') && entry.roundId
    ? entry.roundId
    : entry.id;

  return {
    modelGlbUrl: `${cleanOrigin}/api/models/glb/${chosenId}.glb`,
    modelGlbSource: 'free-cc0',
    modelGlbLicense: 'CC0',
    modelGlbDimensionsM: entry.dimensionsM,
  };
}

/**
 * Pack a Poly Haven `.gltf` JSON + geometry `.bin` Buffer into a standalone GLB 2.0 binary:
 * strips external textures/images/samplers and binds a single neutral matte material so
 * the 3D viewer can tint or render it alongside the brand's actual `imageUrl` photo.
 */
export function packShapeOnlyGlb(gltfJson, binBuffer) {
  const out = { ...(gltfJson || {}) };
  delete out.images;
  delete out.textures;
  delete out.samplers;
  out.materials = [{
    name: 'neutral',
    pbrMetallicRoughness: {
      baseColorFactor: [0.85, 0.83, 0.80, 1],
      metallicFactor: 0,
      roughnessFactor: 0.8,
    },
  }];
  out.meshes = Array.isArray(out.meshes)
    ? out.meshes.map((m) => ({
        ...m,
        primitives: Array.isArray(m.primitives)
          ? m.primitives.map((p) => ({ ...p, material: 0 }))
          : [],
      }))
    : [];

  const binBuf = Buffer.isBuffer(binBuffer) ? binBuffer : Buffer.from(binBuffer || []);
  out.buffers = [{ byteLength: binBuf.length }];
  if (Array.isArray(out.extensionsUsed)) {
    out.extensionsUsed = out.extensionsUsed.filter((e) => !/texture|material/i.test(e));
    if (out.extensionsUsed.length === 0) delete out.extensionsUsed;
  }
  if (Array.isArray(out.extensionsRequired)) {
    out.extensionsRequired = out.extensionsRequired.filter((e) => !/texture|material/i.test(e));
    if (out.extensionsRequired.length === 0) delete out.extensionsRequired;
  }

  const jsonRaw = Buffer.from(JSON.stringify(out), 'utf8');
  const jsonPad = (4 - (jsonRaw.length % 4)) % 4;
  const jsonChunk = Buffer.concat([jsonRaw, Buffer.alloc(jsonPad, 0x20)]);

  const binPad = (4 - (binBuf.length % 4)) % 4;
  const binChunk = Buffer.concat([binBuf, Buffer.alloc(binPad, 0x00)]);

  const totalLength = 12 + 8 + jsonChunk.length + 8 + binChunk.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // "glTF"
  header.writeUInt32LE(2, 4);          // version 2
  header.writeUInt32LE(totalLength, 8);

  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonChunk.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4); // "JSON"

  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binChunk.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4); // "BIN\0"

  return Buffer.concat([header, jsonHeader, jsonChunk, binHeader, binChunk]);
}
