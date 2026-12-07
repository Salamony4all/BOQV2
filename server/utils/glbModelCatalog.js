/**
 * Commercial 3D .glb Model Registry & Binary GLB 2.0 Packer.
 *
 * Maps every catalog / BOQ `itemType` (+ `itemShape`, tier, sector & semantic keywords)
 * to our 68 visually-verified, full-PBR CC-BY-4.0 commercial furniture `.glb` models
 * (covering Priority 1 office workstations/lounges, Priority 2 hotel suites/hospitality,
 * Priority 3 branded kitchen cabinets/fixtures, and Priority 4 custom/statement pieces),
 * while ALWAYS preserving any official `.glb` URL scraped directly from a brand's product page.
 *
 * Legacy Poly Haven proxy IDs (e.g., `GothicBed_01`, `metal_office_desk`, `chinese_commode`)
 * are transparently upgraded to modern commercial equivalents via `LEGACY_POLYHAVEN_UPGRADE_MAP`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { productItemOf } from './catalogItemTags.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MANIFEST_PATH = path.resolve(__dirname, '..', 'data', 'commercialGlbManifest.json');

let COMMERCIAL_MODELS = [];
try {
  const raw = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  if (Array.isArray(raw?.models)) COMMERCIAL_MODELS = raw.models;
} catch {
  COMMERCIAL_MODELS = [];
}

export const COMMERCIAL_MODEL_BY_SLUG = new Map(COMMERCIAL_MODELS.map((m) => [m.slug, m]));

const DEFAULT_PUBLIC_ORIGIN = String(
  process.env.PUBLIC_APP_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '') ||
  'https://boqv-2.vercel.app',
).replace(/\/+$/, '');

const COMMERCIAL_CDN_BASE = String(process.env.COMMERCIAL_GLB_CDN_URL || '').trim().replace(/\/+$/, '');

/**
 * Transparent upgrade map so older Supabase rows or cached snapshots referencing
 * antique/rustic Poly Haven proxies automatically serve modern commercial PBR GLBs.
 */
export const LEGACY_POLYHAVEN_UPGRADE_MAP = {
  modern_arm_chair_01: 'task-chair-mesh',
  mid_century_lounge_chair: 'lounge-armchair-boucle',
  dining_chair_02: 'hotel-dining-chair-leather',
  bar_chair_round_01: 'hotel-bar-stool-charcoal',
  painted_wooden_bench: 'hotel-bench-tufted',
  Ottoman_01: 'pouf-round-charcoal',
  Sofa_01: 'lounge-sofa-3seat-dark',
  metal_office_desk: 'workstation-bay-oak',
  dining_table: 'meeting-table-rect-2m',
  round_wooden_table_01: 'meeting-table-round',
  modern_coffee_table_01: 'coffee-table-walnut',
  coffee_table_round_01: 'coffee-table-round-glass',
  side_table_01: 'side-table-marble',
  ClassicConsole_01: 'bar-table-walnut',
  ClassicNightstand_01: 'hotel-nightstand-walnut',
  vintage_day_bed: 'hotel-bed-single-oak',
  GothicBed_01: 'hotel-bed-king-tufted',
  modern_wooden_cabinet: 'credenza-modern-white-oak',
  chinese_commode: 'hotel-dresser-walnut',
  drawer_cabinet: 'pedestal-mobile-rolling',
  steel_frame_shelves_01: 'shelving-steel-oak',
  pachira_aquatica_01: 'statement-plant-tropical',
  modern_ceiling_lamp_01: 'statement-chandelier-linear',
  ornate_mirror_01: 'hotel-mirror-black',
};

const dimsOf = (slug, fallback) => COMMERCIAL_MODEL_BY_SLUG.get(slug)?.dimensionsM || fallback;

/** Primary commercial model per BOQ itemType (+ optional roundId / luxuryId). */
export const GLB_BY_ITEM_TYPE = {
  'task-chair': { id: 'task-chair-mesh', luxuryId: 'executive-chair-leather', name: 'Ergonomic Mesh Swivel Task Chair', dimensionsM: dimsOf('task-chair-mesh', [0.654, 0.995, 0.62]) },
  chair: { id: 'hotel-dining-chair-shell', luxuryId: 'conference-chair-ribbed', name: 'Contract Chair', dimensionsM: dimsOf('hotel-dining-chair-shell', [0.47, 0.795, 0.556]) },
  'dining-chair': { id: 'hotel-dining-chair-leather', luxuryId: 'hotel-dining-chair-velvet', name: 'Hospitality Dining Chair', dimensionsM: dimsOf('hotel-dining-chair-leather', [0.571, 0.832, 0.677]) },
  'auditorium-seat': { id: 'hotel-dining-chair-velvet', name: 'Auditorium Chair', dimensionsM: dimsOf('hotel-dining-chair-velvet', [0.571, 0.833, 0.677]) },
  armchair: { id: 'lounge-armchair-boucle', roundId: 'lounge-armchair-curved', luxuryId: 'statement-lounge-emerald', name: 'Contract Lounge Armchair', dimensionsM: dimsOf('lounge-armchair-boucle', [1.004, 0.842, 0.805]) },
  lounger: { id: 'statement-lounge-emerald', name: 'Designer Lounge Chair', dimensionsM: dimsOf('statement-lounge-emerald', [0.663, 0.792, 0.743]) },
  stool: { id: 'hotel-bar-stool-charcoal', name: 'Hospitality Bar / Counter Stool', dimensionsM: dimsOf('hotel-bar-stool-charcoal', [0.548, 1.012, 0.558]) },
  bench: { id: 'hotel-bench-tufted', name: 'Tufted Contract / Hotel Bench', dimensionsM: dimsOf('hotel-bench-tufted', [1.488, 0.488, 0.479]) },
  booth: { id: 'banquette-corner-l', name: 'Corner Banquette / Booth Seating', dimensionsM: dimsOf('banquette-corner-l', [1.975, 0.89, 1.549]) },
  banquette: { id: 'banquette-corner-l', name: 'Built-In Banquette Seating', dimensionsM: dimsOf('banquette-corner-l', [1.975, 0.89, 1.549]) },
  pouf: { id: 'pouf-round-charcoal', name: 'Acoustic Lounge Pouf / Ottoman', dimensionsM: dimsOf('pouf-round-charcoal', [0.608, 0.433, 0.608]) },
  sofa: { id: 'lounge-sofa-3seat-dark', luxuryId: 'lounge-sofa-leather', name: 'Contemporary Contract Sofa', dimensionsM: dimsOf('lounge-sofa-3seat-dark', [2.218, 0.87, 0.859]) },
  'l-sofa': { id: 'l-sofa-sectional-corner', luxuryId: 'l-sofa-chaise-right', name: 'L-Shaped Sectional Corner Sofa', dimensionsM: dimsOf('l-sofa-sectional-corner', [2.448, 0.867, 2.43]) },
  desk: { id: 'desk-executive-oak', luxuryId: 'workstation-bay-oak', name: 'Modern Office Desk', dimensionsM: dimsOf('desk-executive-oak', [1.5, 0.755, 0.55]) },
  'l-desk': { id: 'l-desk-executive-return', name: 'L-Shaped Executive Desk with Return', dimensionsM: dimsOf('l-desk-executive-return', [1.4, 0.77, 1.175]) },
  workstation: { id: 'workstation-bay-oak', name: 'Architectural Office Workstation Bay', dimensionsM: dimsOf('workstation-bay-oak', [1.6, 0.752, 0.802]) },
  'reception-desk': { id: 'bar-table-walnut', name: 'Architectural Counter / Reception Desk', dimensionsM: dimsOf('bar-table-walnut', [1.57, 0.834, 0.426]) },
  'reception-counter': { id: 'bar-table-walnut', name: 'Architectural Counter / Reception Desk', dimensionsM: dimsOf('bar-table-walnut', [1.57, 0.834, 0.426]) },
  'desk-return': { id: 'credenza-modern-white-oak', name: 'Desk Side Return Credenza', dimensionsM: dimsOf('credenza-modern-white-oak', [1.45, 0.9, 0.38]) },
  'meeting-table': { id: 'meeting-table-rect-2m', roundId: 'meeting-table-round', name: 'Oak & Black Steel Meeting Table', dimensionsM: dimsOf('meeting-table-rect-2m', [2.0, 0.77, 1.0]) },
  'dining-table': { id: 'meeting-table-rect-2m', roundId: 'meeting-table-round', name: 'Contract Dining Table', dimensionsM: dimsOf('meeting-table-rect-2m', [2.0, 0.77, 1.0]) },
  table: { id: 'meeting-table-rect-2m', roundId: 'meeting-table-round', name: 'Contract Table', dimensionsM: dimsOf('meeting-table-rect-2m', [2.0, 0.77, 1.0]) },
  'bar-table': { id: 'bar-table-walnut', name: 'High / Bar Console Table', dimensionsM: dimsOf('bar-table-walnut', [1.57, 0.834, 0.426]) },
  'coffee-table': { id: 'coffee-table-walnut', roundId: 'coffee-table-round-glass', luxuryId: 'coffee-table-marble-gold', name: 'Modern Coffee Table', dimensionsM: dimsOf('coffee-table-walnut', [1.1, 0.4, 0.5]) },
  'side-table': { id: 'side-table-marble', name: 'Marble & Metal Side Table', dimensionsM: dimsOf('side-table-marble', [0.455, 0.431, 0.455]) },
  'console-table': { id: 'bar-table-walnut', name: 'Console Table', dimensionsM: dimsOf('bar-table-walnut', [1.57, 0.834, 0.426]) },
  'bedside-table': { id: 'hotel-nightstand-walnut', name: 'Walnut & Brass Hotel Nightstand', dimensionsM: dimsOf('hotel-nightstand-walnut', [0.564, 0.584, 0.441]) },
  'single-bed': { id: 'hotel-bed-single-oak', name: 'Modern Hotel Twin / Single Bed', dimensionsM: dimsOf('hotel-bed-single-oak', [0.99, 0.92, 2.14]) },
  mattress: { id: 'hotel-bed-single-oak', name: 'Hotel Divan Bed & Mattress', dimensionsM: dimsOf('hotel-bed-single-oak', [0.99, 0.92, 2.14]) },
  'double-bed': { id: 'hotel-bed-king-tufted', luxuryId: 'hotel-bed-king-brass', name: '5-Star Tufted Hotel King Bed', dimensionsM: dimsOf('hotel-bed-king-tufted', [2.078, 1.427, 2.387]) },
  bed: { id: 'hotel-bed-king-tufted', name: 'Hotel Upholstered Double Bed', dimensionsM: dimsOf('hotel-bed-king-tufted', [2.078, 1.427, 2.387]) },
  'bunk-bed': { id: 'hotel-bed-single-grey', name: 'Single / Accommodation Bed', dimensionsM: dimsOf('hotel-bed-single-grey', [0.998, 0.805, 1.963]) },
  wardrobe: { id: 'hotel-wardrobe-sliding', luxuryId: 'hotel-wardrobe-mirrored', name: 'Modern Hotel Sliding Wardrobe', dimensionsM: dimsOf('hotel-wardrobe-sliding', [1.83, 2.02, 0.6]) },
  locker: { id: 'hotel-wardrobe-sliding', name: 'Locker / Tall Storage Unit', dimensionsM: dimsOf('hotel-wardrobe-sliding', [1.83, 2.02, 0.6]) },
  cabinet: { id: 'credenza-modern-white-oak', luxuryId: 'kitchen-cabinet-fluted-1200', name: 'Modern Storage Cabinet', dimensionsM: dimsOf('credenza-modern-white-oak', [1.45, 0.9, 0.38]) },
  storage: { id: 'credenza-modern-white-oak', name: 'Storage Unit', dimensionsM: dimsOf('credenza-modern-white-oak', [1.45, 0.9, 0.38]) },
  credenza: { id: 'credenza-modern-white-oak', luxuryId: 'kitchen-cabinet-fluted-1200', name: 'Modern Credenza / Sideboard', dimensionsM: dimsOf('credenza-modern-white-oak', [1.45, 0.9, 0.38]) },
  dresser: { id: 'hotel-dresser-walnut', name: 'Hotel Suite Dresser / Minibar Console', dimensionsM: dimsOf('hotel-dresser-walnut', [1.558, 0.872, 0.463]) },
  'tv-unit': { id: 'credenza-walnut-media', name: 'Media / TV Credenza Console', dimensionsM: dimsOf('credenza-walnut-media', [1.193, 0.812, 0.406]) },
  pedestal: { id: 'pedestal-mobile-rolling', name: 'Under-Desk Rolling Mobile Pedestal', dimensionsM: dimsOf('pedestal-mobile-rolling', [0.409, 0.579, 0.401]) },
  filing: { id: 'pedestal-mobile-rolling', name: 'Office Filing Pedestal', dimensionsM: dimsOf('pedestal-mobile-rolling', [0.409, 0.579, 0.401]) },
  shelving: { id: 'shelving-steel-oak', name: 'Black Steel & Oak Open Shelving', dimensionsM: dimsOf('shelving-steel-oak', [0.847, 2.015, 0.431]) },
  kitchen: { id: 'kitchen-cabinet-handleless', luxuryId: 'kitchen-cabinet-fluted-1200', name: 'Branded Modular Kitchen Base Unit', dimensionsM: dimsOf('kitchen-cabinet-handleless', [1.65, 0.8, 0.4]) },
  'kitchen-counter': { id: 'kitchen-cabinet-handleless', luxuryId: 'kitchen-cabinet-fluted-1200', name: 'Branded Modular Kitchen Cabinet Run', dimensionsM: dimsOf('kitchen-cabinet-handleless', [1.65, 0.8, 0.4]) },
  'cooking-range': { id: 'kitchen-range-pro', name: '5-Burner Commercial-Style Cooking Range', dimensionsM: dimsOf('kitchen-range-pro', [0.676, 0.92, 0.642]) },
  'sink-unit': { id: 'kitchen-sink-double', name: 'Stainless Double-Bowl Kitchen Sink', dimensionsM: dimsOf('kitchen-sink-double', [0.572, 0.636, 0.84]) },
  refrigeration: { id: 'fridge-stainless-pantry', name: 'Brushed Dark Stainless Commercial Pantry Refrigerator', dimensionsM: dimsOf('fridge-stainless-pantry', [0.906, 1.82, 0.782]) },
  fridge: { id: 'fridge-stainless-pantry', name: 'Commercial Pantry Refrigerator', dimensionsM: dimsOf('fridge-stainless-pantry', [0.906, 1.82, 0.782]) },
  microwave: { id: 'microwave-pantry-black', name: 'Matte Black Commercial Pantry Microwave Oven', dimensionsM: dimsOf('microwave-pantry-black', [0.52, 0.324, 0.462]) },
  'coffee-machine': { id: 'coffee-machine-commercial', name: 'Commercial Espresso & Pantry Coffee Machine', dimensionsM: dimsOf('coffee-machine-commercial', [0.68, 0.428, 0.506]) },
  appliance: { id: 'fridge-stainless-pantry', name: 'Commercial Kitchen / Pantry Appliance', dimensionsM: dimsOf('fridge-stainless-pantry', [0.906, 1.82, 0.782]) },
  printer: { id: 'office-printer-mfp', name: 'Commercial Office Multifunction Laser Printer & Scanner', dimensionsM: dimsOf('office-printer-mfp', [0.58, 0.196, 0.462]) },
  copier: { id: 'office-printer-mfp', name: 'Office Multifunction Copier / Printer', dimensionsM: dimsOf('office-printer-mfp', [0.58, 0.196, 0.462]) },
  scanner: { id: 'office-printer-mfp', name: 'Office Document Scanner / MFP', dimensionsM: dimsOf('office-printer-mfp', [0.58, 0.196, 0.462]) },
  shredder: { id: 'office-shredder-commercial', name: 'Commercial Rolling Paper Shredder', dimensionsM: dimsOf('office-shredder-commercial', [0.311, 0.419, 0.237]) },
  'visitor-chair': { id: 'visitor-chair-mesh', name: 'Cantilever Mesh Office Visitor Chair', dimensionsM: dimsOf('visitor-chair-mesh', [0.56, 0.981, 0.576]) },
  tv: { id: 'tv-display-65', name: '65-Inch Commercial Flat-Screen Display TV', dimensionsM: dimsOf('tv-display-65', [1.45, 0.874, 0.224]) },
  display: { id: 'tv-display-65', name: 'Commercial Flat-Screen Display', dimensionsM: dimsOf('tv-display-65', [1.45, 0.874, 0.224]) },
  monitor: { id: 'monitor-ultrawide', name: '34-Inch Curved Ultrawide Workstation Monitor', dimensionsM: dimsOf('monitor-ultrawide', [0.72, 0.448, 0.139]) },
  computer: { id: 'desktop-pc-set', name: 'Office Workstation Monitor, Keyboard & Mouse Set', dimensionsM: dimsOf('desktop-pc-set', [0.64, 0.418, 0.416]) },
  laptop: { id: 'laptop-modern', name: 'Modern Business Laptop', dimensionsM: dimsOf('laptop-modern', [0.35, 0.237, 0.236]) },
  'server-rack': { id: 'server-rack-lan', name: '42U Commercial IT / LAN Server Rack Cabinet', dimensionsM: dimsOf('server-rack-lan', [1.344, 2.05, 0.686]) },
  'storage-rack': { id: 'storage-rack-archive', name: 'Heavy-Duty Archive & Store Shelving Rack', dimensionsM: dimsOf('storage-rack-archive', [1.524, 1.981, 0.61]) },
  whiteboard: { id: 'whiteboard-wall-mounted', name: 'Commercial Meeting Room Whiteboard', dimensionsM: dimsOf('whiteboard-wall-mounted', [1.8, 1.155, 0.087]) },
  projector: { id: 'projector-screen-set', name: 'Boardroom Projection Screen & Projector Set', dimensionsM: dimsOf('projector-screen-set', [2.1, 1.154, 0.584]) },
  'trash-bin': { id: 'waste-bin-office', name: 'Commercial Matte Black Office Waste Bin', dimensionsM: dimsOf('waste-bin-office', [0.394, 0.521, 0.287]) },
  'fire-extinguisher': { id: 'fire-extinguisher', name: 'Commercial Red Office Fire Extinguisher', dimensionsM: dimsOf('fire-extinguisher', [0.336, 0.62, 0.217]) },
  equipment: { id: 'office-printer-mfp', name: 'Commercial Office Equipment', dimensionsM: dimsOf('office-printer-mfp', [0.58, 0.196, 0.462]) },
  'wall-art': { id: 'statement-wall-art-gold', name: 'Framed Abstract Gallery Wall Artwork', dimensionsM: dimsOf('statement-wall-art-gold', [1.092, 1.091, 0.051]) },
  screen: { id: 'tv-display-65', name: '65-Inch Commercial Display Screen', dimensionsM: dimsOf('tv-display-65', [1.45, 0.874, 0.224]) },
  plant: { id: 'statement-plant-tropical', name: 'Architectural Tropical Indoor Plant', dimensionsM: dimsOf('statement-plant-tropical', [1.14, 1.65, 1.254]) },
  lamp: { id: 'statement-chandelier-linear', luxuryId: 'statement-chandelier-opal', name: 'Designer Architectural Lighting Fixture', dimensionsM: dimsOf('statement-chandelier-linear', [0.863, 0.869, 0.299]) },
  mirror: { id: 'hotel-mirror-black', luxuryId: 'hotel-mirror-gold-geo', name: 'Modern Architectural Wall Mirror', dimensionsM: dimsOf('hotel-mirror-black', [0.724, 1.075, 0.037]) },
};

/** Valid commercial slugs + legacy upgrade IDs permitted through `/api/models/glb/:id`. */
export const ALLOWED_FREE_GLB_IDS = new Set([
  ...COMMERCIAL_MODEL_BY_SLUG.keys(),
  ...Object.keys(LEGACY_POLYHAVEN_UPGRADE_MAP),
  ...Object.values(GLB_BY_ITEM_TYPE).flatMap((v) => [v.id, v.roundId, v.luxuryId].filter(Boolean)),
]);

/**
 * Pick the highest-fidelity commercial slug for a BOQ product using its itemType,
 * shape, tier, brand, and descriptive keywords.
 */
function pickCommercialSlug(itemType, itemShape, product) {
  const entry = GLB_BY_ITEM_TYPE[itemType];
  if (!entry) return null;
  const text = `${product?.brand || ''} ${product?.model || ''} ${product?.name || ''} ${product?.description || ''} ${product?.subCategory || product?.sub_category || ''}`.toLowerCase();
  const tier = String(product?.productTier || product?.product_tier || product?.budgetTier || '').toLowerCase();
  const isRound = itemShape === 'round' || itemShape === 'circle' || itemShape === 'oval' || /\b(round|circular|ø|dia\.?)\b/.test(text);
  const isHigh = tier === 'high' || /\b(luxury|5[- ]?star|7[- ]?star|executive|marble|brass|gold|velvet|fluted|tufted|chandelier)\b/.test(text);

  // Specific high-signal variant overrides across the 4 priority groups
  if (itemType === 'task-chair') {
    if (/\b(conference|meeting|boardroom|ribbed|eames|aluminium)\b/.test(text)) return 'conference-chair-ribbed';
    if (/\b(executive|director|manager|high[- ]?back)\b/.test(text) && /\b(leather)\b/.test(text)) return 'executive-chair-leather';
    if (/\b(executive|high[- ]?back|upholstered|beige|cream)\b/.test(text)) return 'executive-chair-cream';
    return 'task-chair-mesh';
  }
  if (itemType === 'workstation' || itemType === 'desk') {
    if (/\b(sit[- ]?stand|height[- ]?adjustable|standing)\b/.test(text)) return 'workstation-sitstand';
    if (/\b(l[- ]?shape|corner|return)\b/.test(text)) return 'l-desk-executive-return';
    if (itemType === 'desk' && /\b(drawer|executive)\b/.test(text)) return 'desk-executive-oak';
    return 'workstation-bay-oak';
  }
  if (itemType === 'l-desk') {
    if (/\b(black|steel|metal|mesh)\b/.test(text) && !/\b(return|credenza|cupboard)\b/.test(text)) return 'l-desk-corner-black';
    return 'l-desk-executive-return';
  }
  if (itemType === 'meeting-table' || itemType === 'dining-table' || itemType === 'table') {
    if (isRound) return 'meeting-table-round';
    if (/\b(2200|2400|2600|2800|3000|3200|3600|4200|boardroom|10[- ]?pax|12[- ]?pax|14[- ]?pax)\b/.test(text)) return 'meeting-table-rect-long';
    return 'meeting-table-rect-2m';
  }
  if (itemType === 'l-sofa') {
    if (/\b(u[- ]?shape|u[- ]?sectional)\b/.test(text)) return 'u-sofa-lounge';
    if (/\b(chaise|right)\b/.test(text)) return 'l-sofa-chaise-right';
    return 'l-sofa-sectional-corner';
  }
  if (itemType === 'sofa') {
    if (/\b(leather)\b/.test(text)) return 'lounge-sofa-leather';
    if (/\b(ecru|cream|beige|ivory|white)\b/.test(text)) return 'lounge-sofa-3seat-ecru';
    return 'lounge-sofa-3seat-dark';
  }
  if (itemType === 'double-bed' || itemType === 'bed') {
    if (/\b(brass|gold|arched)\b/.test(text)) return 'hotel-bed-king-brass';
    if (/\b(queen|160)\b/.test(text)) return 'hotel-bed-queen-tufted';
    return 'hotel-bed-king-tufted';
  }
  if (itemType === 'single-bed') {
    if (/\b(grey|gray|upholstered)\b/.test(text)) return 'hotel-bed-single-grey';
    return 'hotel-bed-single-oak';
  }
  if (itemType === 'stool') {
    if (/\b(counter)\b/.test(text)) return 'hotel-counter-stool-grey';
    return 'hotel-bar-stool-charcoal';
  }
  if (itemType === 'lamp') {
    if (/\b(floor|standing)\b/.test(text)) return 'hotel-floor-lamp-brass';
    if (/\b(table|bedside|desk)\b/.test(text)) return 'hotel-table-lamp-white';
    if (/\b(opal|lobby|round|sculptural)\b/.test(text) || isHigh) return 'statement-chandelier-opal';
    return 'statement-chandelier-linear';
  }
  if (itemType === 'kitchen' || itemType === 'kitchen-counter' || itemType === 'cabinet') {
    if (/\b(flut|slat|reed|timber|oak|walnut)\b/.test(text)) return 'kitchen-cabinet-fluted-1200';
    if (/\b(espresso|dark|charcoal|black)\b/.test(text)) return 'kitchen-cabinet-dark-oak';
    if (itemType === 'kitchen' || itemType === 'kitchen-counter') return 'kitchen-cabinet-handleless';
  }
  if (itemType === 'equipment' || itemType === 'appliance') {
    if (/\b(printer|copier|scanner|mfp)\b/.test(text)) return 'office-printer-mfp';
    if (/\bshredder\b/.test(text)) return 'office-shredder-commercial';
    if (/\b(server|lan|rack)\b/.test(text)) return 'server-rack-lan';
    if (/\bmicrowave\b/.test(text)) return 'microwave-pantry-black';
    if (/\b(espresso|coffee)\b/.test(text)) return /\b(drip|compact)\b/.test(text) ? 'coffee-maker-pantry' : 'coffee-machine-commercial';
    if (/\b(fridge|refrigerator)\b/.test(text)) return 'fridge-stainless-pantry';
    if (/\bextinguisher\b/.test(text)) return 'fire-extinguisher';
    if (/\b(bin|trash|waste)\b/.test(text)) return 'waste-bin-office';
  }
  if (itemType === 'screen' || itemType === 'tv' || itemType === 'display') {
    if (/\bwhiteboard\b/.test(text)) return /\bmobile|rolling\b/.test(text) ? 'whiteboard-mobile' : 'whiteboard-wall-mounted';
    if (/\bprojector\b/.test(text)) return 'projector-screen-set';
    if (/\b(art|painting|canvas|gallery)\b/.test(text)) return 'statement-wall-art-bw';
    if (/\b(55|stand|pedestal)\b/.test(text)) return 'tv-display-stand';
    return 'tv-display-65';
  }

  if (isRound && entry.roundId) return entry.roundId;
  if (isHigh && entry.luxuryId) return entry.luxuryId;
  return entry.id;
}

/**
 * Resolve the upstream binary GLB fetch target for `/api/models/glb/:id`.
 * Upgrades legacy Poly Haven IDs transparently to full-PBR commercial GLB URLs.
 */
export function resolveGlbUpstreamSource(rawId) {
  const cleanId = String(rawId || '').replace(/\.glb$/i, '').trim();
  const resolvedSlug = LEGACY_POLYHAVEN_UPGRADE_MAP[cleanId] || cleanId;
  const entry = COMMERCIAL_MODEL_BY_SLUG.get(resolvedSlug);
  if (entry) {
    const cdnUrl = COMMERCIAL_CDN_BASE ? `${COMMERCIAL_CDN_BASE}/${entry.slug}/model.glb` : entry.cdnSrc || null;
    const urls = [cdnUrl, entry.sourceUrl].filter(Boolean);
    if (entry.sourceProvider?.includes('Amazon Berkeley Objects') && entry.sourceId) {
      urls.push(
        `https://huggingface.co/datasets/codepawl/abo-glb/resolve/main/objects/${entry.sourceId}/${entry.sourceId}.glb`,
      );
    }
    return {
      kind: 'commercial-glb',
      slug: entry.slug,
      upgradedFrom: resolvedSlug !== cleanId ? cleanId : null,
      license: entry.license || 'CC-BY-4.0',
      attribution: entry.attribution || '',
      dimensionsM: entry.dimensionsM,
      urls: [...new Set(urls)],
    };
  }
  return {
    kind: 'polyhaven-legacy',
    slug: cleanId,
    upgradedFrom: null,
    license: 'CC0',
    attribution: 'Poly Haven (CC0)',
    dimensionsM: null,
    urls: [],
  };
}

/**
 * Resolve a URL-based `.glb` 3D model reference for any catalog / matched product.
 * Official `.glb` URLs scraped from a brand's own product page ALWAYS win over curated defaults.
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

  const chosenSlug = pickCommercialSlug(itemType, itemShape, product);
  if (!chosenSlug) {
    if (existing && /^https?:\/\//i.test(existing)) {
      return {
        modelGlbUrl: existing,
        modelGlbSource: existing.includes('/api/models/') ? 'commercial-cc-by' : 'brand',
        modelGlbLicense: existing.includes('/api/models/') ? 'CC-BY-4.0' : 'manufacturer',
        modelGlbDimensionsM: null,
      };
    }
    return { modelGlbUrl: null, modelGlbSource: null, modelGlbLicense: null, modelGlbDimensionsM: null };
  }

  const manifestEntry = COMMERCIAL_MODEL_BY_SLUG.get(chosenSlug);
  const directUrl = COMMERCIAL_CDN_BASE
    ? `${COMMERCIAL_CDN_BASE}/${chosenSlug}/model.glb`
    : `${cleanOrigin}/api/models/glb/${chosenSlug}.glb`;

  return {
    modelGlbUrl: directUrl,
    modelGlbSource: 'commercial-cc-by',
    modelGlbLicense: manifestEntry?.license || 'CC-BY-4.0',
    modelGlbDimensionsM: manifestEntry?.dimensionsM || GLB_BY_ITEM_TYPE[itemType]?.dimensionsM || null,
  };
}

/**
 * Pack a glTF JSON + geometry BIN Buffer into a standalone GLB 2.0 binary (kept for
 * backwards-compatible Poly Haven fallback & unit tests).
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
