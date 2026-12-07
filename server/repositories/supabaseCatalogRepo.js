/**
 * Supabase-First Dual-Mode Catalog, Fit-Out, Custom Fabrication, Match Cache & Scrape Job Repository.
 * Uses normalized V2 Postgres tables + pgvector RPCs when migrated, with clean in-process / JSON fallback
 * on sanitized legacy data so zero endpoints break before or after SQL migration apply.
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { supabase, supabaseAdmin, uploadToSupabase } from '../utils/supabaseStorage.js';
import { brandStorage } from '../storageProvider.js';
import { FITOUT_CATALOG_SEED } from '../data/fitoutCatalogSeed.js';
import { FABRICATION_CATALOG_SEED } from '../data/fabricationCatalogSeed.js';
import { FITOUT_OFFICIAL_FINISH_CARDS, resolveFitoutManufacturer } from '../../src/utils/officialBrandFinishes.js';
import { classifyFurnishingCategory } from '../utils/veCategoryPriority.js';
import { computeParametricFabricationRate } from '../utils/customFabricationDetector.js';
import { computeTokenOverlapDetail, cosineSimilarity, getEmbedding } from '../embeddingService.js';
import { isBadOrPlaceholderImageUrl, resolveAndPersistMissingImage } from '../utils/catalogHygiene.js';
import { itemTypeSearch } from '../utils/itemTypes.js';
import { productItemOf, searchByItem } from '../utils/catalogItemTags.js';
import { resolveProductTier } from '../utils/productTierUtils.js';
import { resolveProductGlbUrl } from '../utils/glbModelCatalog.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isVercel = process.env.VERCEL === '1';

const CUSTOM_FAB_LOCAL_PATH = isVercel
  ? '/tmp/fabrication_custom.json'
  : path.resolve(__dirname, '../data/fabrication_custom.json');

// Bounded in-process fallback caches when match_cache / scrape_jobs tables aren't migrated yet
const LOCAL_MATCH_CACHE = new Map();
const LOCAL_SCRAPE_JOBS = new Map();
const MAX_LOCAL_CACHE = 400;

let schemaProbeCache = { checkedAt: 0, hasV2: false };
const SCHEMA_PROBE_TTL_MS = 60_000;

export function normalizeBudgetTier(raw = 'mid') {
  const t = String(raw || 'mid').toLowerCase().trim();
  if (t === 'budgetary' || t === 'budget' || t === 'economy' || t === 'low') return 'budgetary';
  if (t === 'high' || t === 'premium' || t === 'luxury') return 'high';
  return 'mid';
}

export const CATEGORY_BENCHMARK_RATES_OMR = {
  taskSeating: { budgetary: 45, mid: 115, high: 265 },
  softSeating: { budgetary: 140, mid: 320, high: 690 },
  desking: { budgetary: 95, mid: 225, high: 480 },
  tables: { budgetary: 75, mid: 185, high: 420 },
  storage: { budgetary: 65, mid: 145, high: 310 },
  steelStorage: { budgetary: 55, mid: 110, high: 220 },
  heavyDutyAndMobileFiling: { budgetary: 180, mid: 340, high: 580 },
  auditoriumAndTheater: { budgetary: 85, mid: 175, high: 350 },
  cinemaSeating: { budgetary: 110, mid: 210, high: 390 },
  classroomAndStackable: { budgetary: 28, mid: 65, high: 145 },
  diningSeating: { budgetary: 32, mid: 82, high: 195 },
  outdoorSeating: { budgetary: 48, mid: 135, high: 340 },
  benchesAndPublicSeating: { budgetary: 120, mid: 270, high: 540 },
  foldingAndPortableSeating: { budgetary: 22, mid: 52, high: 110 },
  commercialAccessories: { budgetary: 25, mid: 75, high: 180 },
  washroomAccessories: { budgetary: 20, mid: 34, high: 58 },
  commercialAppliances: { budgetary: 85, mid: 165, high: 320 },
  genericAccessories: { budgetary: 15, mid: 35, high: 75 },
  bedsAndAccommodation: { budgetary: 90, mid: 180, high: 340 },
  customLandscapeAndTerrazzo: { budgetary: 220, mid: 410, high: 680 },
  fitoutArchitectural: { budgetary: 22, mid: 38, high: 68 },
};

export function resolveBenchmarkPriceOMR(archetype = 'desking', tier = 'mid') {
  const t = normalizeBudgetTier(tier);
  const row = CATEGORY_BENCHMARK_RATES_OMR[archetype] || CATEGORY_BENCHMARK_RATES_OMR.desking;
  return row[t] || row.mid;
}

export async function hasNormalizedSchema(force = false) {
  if (!supabaseAdmin && !supabase) return false;
  if (!force && (Date.now() - schemaProbeCache.checkedAt) < SCHEMA_PROBE_TTL_MS) {
    return schemaProbeCache.hasV2;
  }
  const client = supabaseAdmin || supabase;
  try {
    const { error } = await client.from('fabrication_catalog').select('id').limit(1);
    const ok = !error;
    schemaProbeCache = { checkedAt: Date.now(), hasV2: ok };
    return ok;
  } catch {
    schemaProbeCache = { checkedAt: Date.now(), hasV2: false };
    return false;
  }
}

export function buildSpecHash({ description = '', mode = 've_auto', tier = 'mid', qty = '', unit = '', brands = [] }) {
  const clean = [
    String(mode),
    normalizeBudgetTier(tier),
    String(description || '').toLowerCase().replace(/\s+/g, ' ').trim(),
    String(qty || '').trim(),
    String(unit || '').trim(),
    Array.isArray(brands) ? brands.slice().sort().join(',') : '',
  ].join('|');
  return crypto.createHash('sha256').update(clean).digest('hex');
}

// ──────────────────────────────────────────────────────────────────────────────
// Persistent Match Cache
// ──────────────────────────────────────────────────────────────────────────────

export async function getMatchCache(specHash) {
  if (!specHash) return null;
  const local = LOCAL_MATCH_CACHE.get(specHash);
  if (local && local.expiresAt > Date.now()) {
    return local.data;
  }
  if (await hasNormalizedSchema()) {
    try {
      const client = supabaseAdmin || supabase;
      const { data } = await client
        .from('match_cache')
        .select('result_json, expires_at')
        .eq('spec_hash', specHash)
        .gt('expires_at', new Date().toISOString())
        .maybeSingle();
      if (data?.result_json) {
        LOCAL_MATCH_CACHE.set(specHash, { data: data.result_json, expiresAt: Date.now() + 30 * 60_000 });
        return data.result_json;
      }
    } catch { /* fall through */ }
  }
  return null;
}

export async function setMatchCache(specHash, mode, tier, resultJson) {
  if (!specHash || !resultJson) return;
  if (LOCAL_MATCH_CACHE.size >= MAX_LOCAL_CACHE) {
    LOCAL_MATCH_CACHE.delete(LOCAL_MATCH_CACHE.keys().next().value);
  }
  LOCAL_MATCH_CACHE.set(specHash, { data: resultJson, expiresAt: Date.now() + 30 * 60_000 });

  if (await hasNormalizedSchema()) {
    try {
      const client = supabaseAdmin || supabase;
      await client.from('match_cache').upsert({
        spec_hash: specHash,
        mode: String(mode || 've_auto'),
        tier: tier ? normalizeBudgetTier(tier) : null,
        result_json: resultJson,
        expires_at: new Date(Date.now() + 30 * 24 * 3600_000).toISOString(),
        updated_at: new Date().toISOString(),
      }, { onConflict: 'spec_hash' });
    } catch { /* non-fatal */ }
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// Custom Fabrication Repository (Supabase + Seed/JSON Overlay)
// ──────────────────────────────────────────────────────────────────────────────

function readLocalCustomOverlay() {
  try {
    if (!fs.existsSync(CUSTOM_FAB_LOCAL_PATH)) return [];
    const raw = fs.readFileSync(CUSTOM_FAB_LOCAL_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalCustomOverlay(items) {
  try {
    fs.mkdirSync(path.dirname(CUSTOM_FAB_LOCAL_PATH), { recursive: true });
    fs.writeFileSync(CUSTOM_FAB_LOCAL_PATH, JSON.stringify(items, null, 2));
  } catch { /* ignore */ }
}

export async function listFitoutCatalog({ q = '', trade = '' } = {}) {
  let rows = [];
  if (await hasNormalizedSchema()) {
    try {
      const client = supabaseAdmin || supabase;
      let query = client.from('fitout_catalog').select(FITOUT_COLUMNS).order('code').limit(FITOUT_FULL_READ_LIMIT);
      if (trade) query = query.ilike('trade', `%${trade}%`);
      const { data, error } = await query;
      if (!error && Array.isArray(data) && data.length > 0) rows = data;
    } catch { /* fallback below */ }
  }

  if (rows.length === 0) {
    rows = FITOUT_CATALOG_SEED.map((s, idx) => ({ id: s.code || `fitout-${idx}`, ...s }));
    if (trade) rows = rows.filter(r => String(r.trade || '').toLowerCase().includes(trade.toLowerCase()));
  } else {
    // Merge any newer seed items not yet synced to Supabase fitout_catalog (e.g. WC-GRN-01, CL-MET-01)
    const seenCodes = new Set(rows.map(r => String(r.code || '').toUpperCase().trim()));
    for (const s of FITOUT_CATALOG_SEED) {
      if (!seenCodes.has(String(s.code || '').toUpperCase().trim())) {
        if (!trade || String(s.trade || '').toLowerCase().includes(trade.toLowerCase())) {
          rows.push({ id: s.code, ...s });
        }
      }
    }
  }

  if (q && q.trim()) {
    const ql = q.toLowerCase().trim();
    rows = rows.filter(r =>
      `${r.code} ${r.name} ${r.trade} ${r.sub_trade} ${r.spec_mid || ''}`.toLowerCase().includes(ql)
    );
  }
  return rows;
}

export async function listFabricationCatalog({ q = '', category = '', designBuildKind = '', shape = '' } = {}) {
  let rows = [];
  if (await hasNormalizedSchema()) {
    try {
      const client = supabaseAdmin || supabase;
      let query = client.from('fabrication_catalog').select('*').eq('active', true).order('sku_code');
      if (category) query = query.ilike('category', `%${category}%`);
      if (designBuildKind) query = query.eq('design_build_kind', designBuildKind);
      if (shape) query = query.eq('shape', shape);
      const { data, error } = await query;
      if (!error && Array.isArray(data) && data.length > 0) rows = data;
    } catch { /* fallback below */ }
  }

  if (rows.length === 0) {
    const custom = readLocalCustomOverlay();
    rows = [...FABRICATION_CATALOG_SEED.map((s, idx) => ({ id: s.sku_code || `fab-${idx}`, ...s })), ...custom];
    if (category) rows = rows.filter(r => String(r.category || '').toLowerCase().includes(category.toLowerCase()));
    if (designBuildKind) rows = rows.filter(r => String(r.design_build_kind || '').toLowerCase() === designBuildKind.toLowerCase());
    if (shape) rows = rows.filter(r => String(r.shape || '').toLowerCase() === shape.toLowerCase());
  } else {
    // Merge any newer local fabrication templates not yet synced to Supabase fabrication_catalog
    const seenSkus = new Set(rows.map(r => String(r.sku_code || '').toUpperCase().trim()));
    for (const s of FABRICATION_CATALOG_SEED) {
      if (seenSkus.has(String(s.sku_code || '').toUpperCase().trim())) continue;
      if (category && !String(s.category || '').toLowerCase().includes(category.toLowerCase())) continue;
      if (designBuildKind && String(s.design_build_kind || '').toLowerCase() !== designBuildKind.toLowerCase()) continue;
      if (shape && String(s.shape || '').toLowerCase() !== shape.toLowerCase()) continue;
      rows.push({ id: s.sku_code, ...s });
    }
  }

  if (q && q.trim()) {
    const ql = q.toLowerCase().trim();
    rows = rows.filter(r =>
      `${r.sku_code} ${r.name} ${r.category} ${r.description_template} ${(r.detection_keywords || []).join(' ')}`.toLowerCase().includes(ql)
    );
  }
  return rows;
}

export async function createFabricationItem(payload = {}) {
  const cleanName = String(payload.name || '').trim();
  if (!cleanName) throw new Error('Custom fabrication item name is required');

  let imageUrl = String(payload.imageUrl || payload.image_url || '').trim();
  const imageDataUrl = String(payload.imageDataUrl || '').trim();
  if (imageDataUrl.startsWith('data:image/')) {
    const match = imageDataUrl.match(/^data:(image\/\w+);base64,(.+)$/);
    if (match) {
      const ext = match[1].includes('png') ? 'png' : match[1].includes('webp') ? 'webp' : 'jpg';
      const buf = Buffer.from(match[2], 'base64');
      const slug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48) || 'custom';
      try {
        const uploaded = await uploadToSupabase('fabrication-assets', `${Date.now()}_${slug}.${ext}`, buf, {
          contentType: match[1],
          public: true,
        });
        if (uploaded?.url) imageUrl = uploaded.url;
      } catch { /* keep fallback dataUrl if Supabase upload fails offline */ }
      if (!imageUrl) imageUrl = imageDataUrl;
    }
  }

  const skuCode = String(payload.sku_code || payload.skuCode || `FAB-USR-${Date.now().toString(36).toUpperCase()}`);
  const rateMid = Number(payload.rate_mid ?? payload.rate ?? 0) || 0;
  const item = {
    sku_code: skuCode,
    name: cleanName,
    category: String(payload.category || 'Joinery & Millwork'),
    sub_category: String(payload.sub_category || payload.subCategory || 'Bespoke Item'),
    description_template: String(payload.description_template || payload.description || `${cleanName} — bespoke workshop fabrication`),
    pricing_unit: ['Nos', 'LM', 'SQM'].includes(payload.pricing_unit) ? payload.pricing_unit : 'Nos',
    default_width_mm: Number(payload.default_width_mm || payload.widthMm || 0) || null,
    default_depth_mm: Number(payload.default_depth_mm || payload.depthMm || 0) || null,
    default_height_mm: Number(payload.default_height_mm || payload.heightMm || 0) || null,
    shape: String(payload.shape || 'rectangular'),
    currency: String(payload.currency || 'OMR'),
    rate_budgetary: Number(payload.rate_budgetary ?? (rateMid > 0 ? Math.round(rateMid * 0.7) : 0)),
    rate_mid: rateMid,
    rate_high: Number(payload.rate_high ?? (rateMid > 0 ? Math.round(rateMid * 1.55) : 0)),
    material_spec_budgetary: String(payload.material_spec_budgetary || payload.materialSpec || ''),
    material_spec_mid: String(payload.material_spec_mid || payload.materialSpec || ''),
    material_spec_high: String(payload.material_spec_high || payload.materialSpec || ''),
    lead_time_days: Number(payload.lead_time_days || payload.leadTimeDays || 21),
    workshop_trade: String(payload.workshop_trade || payload.workshopTrade || 'Joinery'),
    design_build_kind: String(payload.design_build_kind || payload.designBuildKind || ''),
    render_prompt_hint: String(payload.render_prompt_hint || ''),
    image_url: imageUrl,
    detection_keywords: Array.isArray(payload.detection_keywords) ? payload.detection_keywords : [cleanName.toLowerCase()],
    active: true,
  };

  if (await hasNormalizedSchema()) {
    const client = supabaseAdmin || supabase;
    const { data, error } = await client
      .from('fabrication_catalog')
      .upsert(item, { onConflict: 'sku_code' })
      .select()
      .single();
    if (!error && data) return data;
  }

  const overlay = readLocalCustomOverlay().filter(x => x.sku_code !== item.sku_code);
  const saved = { id: skuCode, ...item, created_at: new Date().toISOString() };
  overlay.push(saved);
  writeLocalCustomOverlay(overlay);
  return saved;
}

export async function deleteFabricationItem(idOrSku) {
  if (await hasNormalizedSchema()) {
    const client = supabaseAdmin || supabase;
    await client.from('fabrication_catalog').delete().or(`id.eq.${idOrSku},sku_code.eq.${idOrSku}`);
  }
  const overlay = readLocalCustomOverlay().filter(x => String(x.id) !== String(idOrSku) && String(x.sku_code) !== String(idOrSku));
  writeLocalCustomOverlay(overlay);
  return true;
}

export async function searchFabricationHybrid({
  queryText = '',
  queryEmbedding = null,
  tier = 'mid',
  designBuildKind = null,
  shape = null,
  parsedDimsMm = null,
  qty = 1,
  unit = 'Nos',
  topK = 5,
} = {}) {
  const normTier = normalizeBudgetTier(tier);
  const cleanQuery = String(queryText || '')
    .replace(/\|\s*(?:s\.?n\.?|item|room|location|area|total(?:\s*qty)?|qty|unit|supplier|model|scope)\s*:[^|]*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim() || String(queryText || '').trim();
  const headline = cleanQuery.split(/\s*[—–\-|]\s*|\s*,\s*|\s+with\s+/i)[0].trim() || cleanQuery;
  const headlineTokens = headline.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length >= 3);
  const qLow = cleanQuery.toLowerCase();
  const qTokens = qLow.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length >= 3);

  let candidates = [];
  if (await hasNormalizedSchema()) {
    try {
      const client = supabaseAdmin || supabase;
      let qVec = queryEmbedding;
      if (!qVec && cleanQuery) {
        qVec = await getEmbedding(cleanQuery).catch(() => null);
      }
      const { data, error } = await client.rpc('match_fabrication_hybrid', {
        query_embedding: qVec || null,
        query_text: cleanQuery,
        filter_db_kind: designBuildKind || null,
        filter_shape: shape || null,
        match_count: Math.max(topK * 3, 12),
      });
      if (!error && Array.isArray(data) && data.length > 0) candidates = data;
    } catch { /* fallback below */ }
  }

  if (candidates.length === 0) {
    candidates = await listFabricationCatalog();
  } else {
    // Ensure newer local seed templates not yet in Supabase RPC are also ranked cleanly
    const seenSkus = new Set(candidates.map(c => String(c.sku_code || '').toUpperCase().trim()));
    for (const s of FABRICATION_CATALOG_SEED) {
      if (!seenSkus.has(String(s.sku_code || '').toUpperCase().trim())) {
        candidates.push({ id: s.sku_code, ...s });
      }
    }
  }

  // Re-rank with headline priority + Design & Build kind + shape + semantic vector similarity
  const ranked = candidates
    .map((item) => {
      const hay = `${item.name || ''} ${item.category || ''} ${item.sub_category || ''} ${item.description_template || ''} ${(item.detection_keywords || []).join(' ')}`.toLowerCase();
      let kwScore = 0;
      for (const kw of (item.detection_keywords || [])) {
        const kl = String(kw || '').toLowerCase();
        if (!kl) continue;
        if (headline.toLowerCase().includes(kl)) kwScore += 0.45;
        else if (qLow.includes(kl)) kwScore += 0.25;
      }
      const headlineHits = headlineTokens.filter(t => hay.includes(t)).length;
      const headlineRatio = headlineTokens.length ? headlineHits / headlineTokens.length : 0;
      const bodyHits = qTokens.filter(t => hay.includes(t)).length;
      const bodyRatio = qTokens.length ? bodyHits / qTokens.length : 0;
      const kindBonus = designBuildKind && item.design_build_kind === designBuildKind ? 0.35 : 0;
      const shapeBonus = shape && item.shape === shape ? 0.15 : 0;
      const vecSim = Number(item.cosine_sim || 0);
      const rpcScore = Number(item.hybrid_score || 0);
      const hybrid_score = (vecSim * 0.35) + (rpcScore * 0.2) + (headlineRatio * 0.45) + (bodyRatio * 0.2) + kwScore + kindBonus + shapeBonus;
      return { ...item, hybrid_score };
    })
    .sort((a, b) => b.hybrid_score - a.hybrid_score)
    .slice(0, topK);

  return ranked.map((tpl) => {
    const calc = computeParametricFabricationRate(tpl, normTier, parsedDimsMm, qty, unit);
    return {
      ...tpl,
      computedRate: calc.unitRate,
      computedCurrency: calc.currency,
      computedMaterialSpec: calc.materialSpec,
      pricingBasis: calc.pricingBasis,
      tier: normTier,
    };
  });
}

// ──────────────────────────────────────────────────────────────────────────────
// Architectural Fit-Out Repository (3-Tier Normalized + Clean Seed Fallback)
// ──────────────────────────────────────────────────────────────────────────────

const FITOUT_PRELIM_QUERY_RE = /\b(mobiliz|site\s*setup|temporary\s*(?:office|water|power)|hse|health\s*(?:&|and)\s*safety|debris|housekeeping|clean(?:ing)?|insurance|preliminar|handover)\b/i;

const FITOUT_TRADE_INTENT_RULES = [
  { queryRe: /\b(cement\s*board\s*partition|moisture[\s-]?resistant.*partition)\b/i, codePrefix: 'PT-DRY-02' },
  { queryRe: /\b(drywall|gypsum\s*(?:board\s*)?partition|plasterboard\s*partition|board\s*partition)\b/i, codePrefix: 'PT-DRY-' },
  { queryRe: /\b(glass\s*partition|glazed\s*partition|frameless\s*partition)\b/i, codePrefix: 'PT-GLS-' },
  { queryRe: /\b(tv|television|led\s*display|display\s*screen|digital\s*signage|projector|video\s*wall|\d{2}\s*[-"]?\s*inch\s*(?:led|lcd|uhd|4k|display|tv|screen))\b/i, codePrefix: 'MEP-AV-01' },
  // A toilet cubicle, door or roll holder is not a WC suite.
  { queryRe: /\b(wc\b|toilets?(?![\s-]*(?:cubicle|partition|door|roll|paper|brush|accessor|sign|lobby))|water\s*closet|bidet|urinal)\b/i, codePrefix: 'MEP-SAN-02' },
  { queryRe: /\b(wash\s*basin|hand\s*basin|lavatory|countertop\s*(?:wash\s*)?basin|undermount\s*basin)\b/i, codePrefix: 'MEP-SAN-03' },
  { queryRe: /\b(shower\s*(?:unit|head|mixer|set|valve|column|system)|thermostatic\s*(?:shower|mixer)|hand\s*shower|rain\s*shower)\b/i, codePrefix: 'MEP-SAN-04' },
  { queryRe: /\b(pantry\s*sink|kitchen\s*sink|stainless.*sink)\b/i, codePrefix: 'MEP-SAN-01' },
  { queryRe: /\b(steel\s*false\s*ceiling|aluminum\s*perforated\s*ceiling|aluminium\s*perforated\s*ceiling|perforated\s*(?:metal|aluminum|aluminium|steel)\s*ceiling|metal\s*(?:tile|grid|false)\s*ceiling)\b/i, codePrefix: 'CL-MET-01' },
  { queryRe: /\b(600\s*[x×]\s*600\s*(?:mm\s*)?(?:false\s*|acoustic\s*|grid\s*|mineral\s*)?ceiling|mineral\s*fiber.*ceiling|acoustic\s*(?:grid|tile)\s*ceiling)\b/i, codePrefix: 'CL-ACU-01' },
  { queryRe: /\b(gypsum.*ceiling|false\s*ceiling|suspended\s*ceiling)\b/i, codePrefix: 'CL-GYP-01' },
  { queryRe: /\b(frosted\s*glass\s*door|glass\s*door|glazed\s*door|frameless.*door|glazed\s*swing.*door)\b/i, codePrefix: 'DR-GLS-01' },
  { queryRe: /\bswing\s*door\b/i, codePrefix: 'DR-SWG-' },
  { queryRe: /\bsliding\s*door\b/i, codePrefix: 'DR-SLD-01' },
  { queryRe: /\b(recessed\s*spot\s*lights?|spot\s*lights?|mini\s*spot\s*lights?|downlights?|panel\s*light|led\s*panel)\b/i, codePrefix: 'MEP-LGT-01' },
  { queryRe: /\b(linear\s*flush|led\s*linear|linear\s*profile\s*lights?|liner\s*profile\s*lights?|profile\s*lights?|hanging\s*(?:linear|liner)\s*profile|strip\s*light|cove\s*led|led\s*strip)\b/i, codePrefix: 'MEP-LGT-02' },
  { queryRe: /\b(acrylic\s*(?:led\s*)?letters?|led\s*letters?|reception\s*signage|backlit\s*logo)\b/i, codePrefix: 'MEP-LOG-01' },
  { queryRe: /\bskirting\b/i, codePrefix: 'FN-SKT-' },
  { queryRe: /\b(spc\s*flooring|wooden\s*(?:spc\s*)?flooring|wood\s*flooring|lvt\s*flooring|vinyl\s*flooring|laminate\s*flooring|parquet)\b/i, codePrefix: 'FL-VNL-01' },
  { queryRe: /\b(tile\s*carpet|carpet\s*tile|50\s*[x×]\s*50\s*cm.*carpet|modular\s*carpet)\b/i, codePrefix: 'FL-CPT-01' },
  { queryRe: /\b(rolling\s*carpet|broadloom\s*carpet|wall[\s-]?to[\s-]?wall\s*carpet)\b/i, codePrefix: 'FL-CPT-02' },
  { queryRe: /\bcarpet\b/i, codePrefix: 'FL-CPT-' },
  { queryRe: /\b(porcelain|ceramic).*\btile|\btile\b.*\b(floor|porcelain|ceramic)\b/i, codePrefix: 'FL-POR-' },
  { queryRe: /\b(wall\s*grass|natural\s*wall\s*grass|green\s*wall|moss\s*wall|artificial\s*grass\s*wall)\b/i, codePrefix: 'WC-GRN-01' },
  { queryRe: /\b(cnc\s*laser[\s-]?cut|mdf\s*fence|fluted\s*(?:timber|wall|panel)|slatted\s*(?:acoustic|wall))\b/i, codePrefix: 'WC-FLT-01' },
  { queryRe: /\b(wooden\s*cladding|wood\s*cladding|wall\s*cladding|wall\s*panel(?:ing|ling)|mdf\s*board\s*plain\s*wall|mdf\s*board\s*steps|wall\s*finish)\b/i, codePrefix: 'WC-WOD-01' },
  { queryRe: /\b(oil\s*paint|wall\s*paint|emulsion\s*paint|water\s*emulsion|enamel\s*paint|acrylic\s*paint|jotun|fenomastic|jotashield)\b/i, codePrefix: 'FN-PNT-01' },
];

const FITOUT_COLUMNS = 'id, code, trade, sub_trade, unit, name, spec_budgetary, rate_budgetary, spec_mid, rate_mid, spec_high, rate_high, currency, image_url';
/** Rows read whole when the line has no search vector (the fit-out catalogue is small). */
const FITOUT_FULL_READ_LIMIT = 500;
/** A vector this close makes an item the line's on its own. */
export const FITOUT_MIN_VECTOR_SIM = 0.65;
/** Without a trade rule, a code or a close vector, the share of the line's words an item must carry. */
export const FITOUT_MIN_WORD_SHARE = 0.2;
const FITOUT_GENERIC_WORDS = new Set([
  'with', 'and', 'for', 'the', 'type', 'unit', 'units', 'system', 'complete', 'including', 'supply', 'install', 'installation',
  'new', 'approx', 'size', 'standard', 'heavy', 'duty', 'commercial', 'grade', 'quality', 'full', 'high', 'low', 'wide', 'deep',
  'thick', 'finish', 'finished', 'works', 'work', 'item', 'items', 'area', 'room', 'rooms', 'all', 'each', 'per', 'set',
]);

/** Words of a text (letters only, three or more), plural endings dropped. */
function fitoutWords(text) {
  return String(text || '').toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/)
    .filter((w) => w.length >= 3 && !FITOUT_GENERIC_WORDS.has(w))
    .map((w) => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w));
}

/** The line's name: its text before the first dash, bracket, comma or colon. */
export function fitoutHeadline(text) {
  return String(text || '').replace(/\|.*$/, '').split(/\s[—–-]\s|[(,;:]/)[0].replace(/\s+/g, ' ').trim();
}

/**
 * Whether a catalogue item is the line's item at all: a trade rule or the item's code in the line,
 * a close search vector, or the item named by a word of the line's name and carrying a fifth of
 * its words. Without this, a line with no item of its kind (a bathtub, a fire hose reel) got
 * whichever item scored least badly: with no search vector, a glass door or a framed artwork.
 */
export function fitoutItemFits(row, { cleanQuery, tradeBoost = 0, codeHit = 0, vecSim = 0, finalScore = 0 }) {
  if (finalScore <= 0) return false;
  if (
    /\b(fire\s*hose|hose\s*reel|fire\s*extinguisher|fire\s*hydrant|sprinkler|fire\s*alarm)\b/i.test(cleanQuery) &&
    !/\b(fire|hose\s*reel|extinguisher|hydrant|sprinkler)\b/i.test(`${row.name || ''} ${row.sub_trade || ''}`)
  ) {
    return false;
  }
  if (tradeBoost > 0 || codeHit > 0 || vecSim >= FITOUT_MIN_VECTOR_SIM) return true;
  const named = new Set(fitoutWords(`${row.name || ''} ${row.sub_trade || ''}`));
  // A name with no word of its own ("Item 3 — ...", "Type A — ...") is read from the line's first words.
  let head = fitoutWords(fitoutHeadline(cleanQuery));
  if (!head.length) head = fitoutWords(cleanQuery).slice(0, 6);
  if (!head.some((w) => named.has(w))) return false;
  const words = Array.from(new Set(fitoutWords(cleanQuery)));
  const itemText = new Set(fitoutWords(`${row.code || ''} ${row.name || ''} ${row.trade || ''} ${row.sub_trade || ''} ${row.spec_mid || ''}`));
  const share = words.length ? words.filter((w) => itemText.has(w)).length / words.length : 0;
  return share >= FITOUT_MIN_WORD_SHARE;
}

export async function searchFitoutHybrid({ queryText = '', queryEmbedding = null, tier = 'mid', unitHint = '', topK = 5 } = {}) {
  const normTier = normalizeBudgetTier(tier);
  const normUnit = /^(sqm|lm|nos)$/i.test(String(unitHint || '').trim()) ? String(unitHint).trim().toUpperCase() : null;
  const cleanQuery = String(queryText || '')
    .replace(/\|\s*(?:s\.?n\.?|item|room|location|area|total(?:\s*qty)?|qty|unit|supplier|model|scope)\s*:[^|]*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim() || String(queryText || '').trim();
  const qLow = cleanQuery.toLowerCase();
  const qTokens = Array.from(new Set(
    qLow.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length >= 3 && !/^(with|thick|type|work|works|system|complete|including|approx|size)$/.test(w))
  ));

  let rows = [];
  if (await hasNormalizedSchema()) {
    try {
      const client = supabaseAdmin || supabase;
      let qVec = queryEmbedding;
      if (!qVec && cleanQuery) {
        qVec = await getEmbedding(cleanQuery).catch(() => null);
      }
      if (qVec) {
        // Keep filter_unit null so LM-measured partitions still match SQM partition catalog rows cleanly
        const { data, error } = await client.rpc('match_fitout_hybrid', {
          query_embedding: qVec,
          query_text: cleanQuery,
          filter_unit: null,
          match_count: 55,
        });
        if (!error && Array.isArray(data) && data.length > 0) {
          rows = data;
        }
      } else {
        // No search vector (the embedding key refused): the database's word match needs every word
        // of the line, so nothing matches and it returns 30 rows in no order, often none of the
        // line's trade (no WC for a WC). The catalogue is small: it is read whole and ranked here.
        const { data, error } = await client.from('fitout_catalog').select(FITOUT_COLUMNS).order('code').limit(FITOUT_FULL_READ_LIMIT);
        if (!error && Array.isArray(data) && data.length > 0) {
          rows = data;
        }
      }
    } catch { /* fallback */ }
  }

  if (rows.length === 0) {
    rows = FITOUT_CATALOG_SEED;
  } else {
    // Merge newer seed items (e.g. WC-GRN-01, CL-MET-01) so searchFitoutHybrid sees them even before SQL re-seed
    const seenCodes = new Set(rows.map(r => String(r.code || '').toUpperCase().trim()));
    for (const s of FITOUT_CATALOG_SEED) {
      if (!seenCodes.has(String(s.code || '').toUpperCase().trim())) {
        rows.push({ id: s.code, ...s });
      }
    }
  }

  const isPrelimQuery = FITOUT_PRELIM_QUERY_RE.test(cleanQuery);
  const firstTradeRule = FITOUT_TRADE_INTENT_RULES.find(rule => rule.queryRe.test(cleanQuery));
  const activeTradeBoosts = firstTradeRule ? [firstTradeRule] : [];

  // Re-rank with vector similarity + lexical overlap + trade intent boosts + General Requirements guard + soft unit bonus
  const ranked = rows.map((r) => {
    const codeUpper = String(r.code || '').toUpperCase();
    const hay = `${r.code || ''} ${r.name || ''} ${r.trade || ''} ${r.sub_trade || ''} ${r[`spec_${normTier}`] || r.spec_mid || ''}`.toLowerCase();
    const hits = qTokens.filter(t => hay.includes(t)).length;
    const lexScore = qTokens.length ? (hits / qTokens.length) : 0;
    const codeHit = r.code && qLow.includes(String(r.code).toLowerCase()) ? 0.4 : 0;
    const unitBonus = (normUnit && String(r.unit || '').toUpperCase() === normUnit) ? 0.06 : 0;
    const prelimPenalty = (r.trade === 'General Requirements' && !isPrelimQuery) ? -0.75 : 0;
    let tradeBoost = 0;
    for (const tb of activeTradeBoosts) {
      if (codeUpper.startsWith(tb.codePrefix)) {
        tradeBoost += 0.42;
      }
    }
    // Never let an AV / display screen match sanitaryware via generic "wall-mounted" phrase
    const isAvQuery = /\b(tv|television|led\s*display|display\s*screen|monitor|digital\s*signage|projector)\b/i.test(cleanQuery);
    const sanAvPenalty = (isAvQuery && codeUpper.startsWith('MEP-SAN-')) ? -0.9 : 0;
    const vecSim = Number(r.cosine_sim || 0);
    const rpcScore = Number(r.hybrid_score || 0);
    const finalScore = (vecSim > 0 ? vecSim * 0.45 : 0) + (rpcScore * 0.2) + (lexScore * 0.55) + codeHit + unitBonus + tradeBoost + prelimPenalty + sanAvPenalty;
    const fits = fitoutItemFits(r, { cleanQuery, tradeBoost, codeHit, vecSim, finalScore });
    return { ...r, _fitoutFinalScore: finalScore, _fits: fits };
  })
    // Only items that are the line's item: none fitting is "no match", not the least bad item.
    .filter((r) => r._fits)
    .sort((a, b) => b._fitoutFinalScore - a._fitoutFinalScore)
    .slice(0, topK);

  return ranked.map((r) => {
    const meta = FITOUT_OFFICIAL_FINISH_CARDS[r.code] || {};
    const manufacturer = resolveFitoutManufacturer({ code: r.code, description: r[`spec_${normTier}`] || r.spec_mid }) || '';
    return {
      id: r.id || r.code,
      code: r.code,
      brand: 'FitOut V2',
      manufacturer,
      brandSystem: meta.brandSystem || r.brand_system || '',
      model: r.code,
      name: r.name,
      mainCategory: r.trade,
      subCategory: r.sub_trade || r.trade,
      family: String(r.code || '').split('-')[0] || 'FITOUT',
      unit: r.unit,
      price: Number(r[`rate_${normTier}`] ?? r.rate_mid ?? 0),
      currency: r.currency || 'OMR',
      description: `${r.name} — ${r[`spec_${normTier}`] || r.spec_mid}`,
      imageUrl: r.image_url || '',
      priceSource: 'fitout_catalog_3tier',
      tier: normTier,
      score: r._fitoutFinalScore || r.hybrid_score || 0,
    };
  });
}

// ──────────────────────────────────────────────────────────────────────────────
// Contract Furniture Hybrid Search (Strict Tier Isolation + Honest Vector Scoring)
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Adds the best of a words-only search to a vector search of the same item. A product without a
 * search vector yet (a ready set, a newly added local brand) is ranked by its words alone, below
 * every product that has one, so a vector search can leave it out of the first few.
 */
export function withWordMatches(vectorRows = [], wordRows = [], topK = 8) {
  const seen = new Set(vectorRows.map((r) => r.product_id));
  const extra = wordRows.filter((r) => !seen.has(r.product_id)).slice(0, Math.max(1, Math.ceil(topK / 2)));
  return extra.length ? [...vectorRows, ...extra] : vectorRows;
}

/**
 * The ready sets (item_tag_source 'set') of the given item kinds in a budget tier, in the shape
 * match_products_hybrid returns its rows.
 */
export async function searchReadySets({ client = null, tier = null, itemKinds = [], brandSlugs = null } = {}) {
  const db = client || supabaseAdmin || supabase;
  if (!db || !Array.isArray(itemKinds) || itemKinds.length === 0) return [];
  let q = db
    .from('catalog_products')
    .select('id, model, family, main_category, sub_category, archetype, description, dimensions_mm, price, currency, price_source, image_url, official_url, verified, item_type, item_shape, item_seats, catalog_brands!inner(name, slug, budget_tier, logo_url, status)')
    .eq('item_tag_source', 'set')
    .in('item_type', itemKinds)
    .eq('catalog_brands.status', 'verified')
    .limit(20);
  if (tier) q = q.eq('catalog_brands.budget_tier', tier);
  if (Array.isArray(brandSlugs) && brandSlugs.length) q = q.in('catalog_brands.slug', brandSlugs);
  const { data, error } = await q;
  if (error || !Array.isArray(data)) return [];
  return data.map((r) => ({
    product_id: r.id,
    brand_name: r.catalog_brands?.name || '',
    brand_slug: r.catalog_brands?.slug || '',
    brand_tier: r.catalog_brands?.budget_tier || tier,
    brand_logo: r.catalog_brands?.logo_url || '',
    model: r.model,
    family: r.family,
    main_category: r.main_category,
    sub_category: r.sub_category,
    archetype: r.archetype,
    description: r.description,
    dimensions_mm: r.dimensions_mm,
    price: r.price,
    currency: r.currency,
    price_source: r.price_source,
    image_url: r.image_url,
    official_url: r.official_url,
    verified: r.verified,
    item_type: r.item_type,
    item_shape: r.item_shape,
    item_seats: r.item_seats,
    cosine_sim: 0,
    fts_rank: 0,
    hybrid_score: 0.5,
  }));
}

export async function searchProductsHybrid({
  queryText = '',
  queryEmbedding = null,
  tier = null,
  archetype = null,
  brandNames = null,
  allowTierFallback = false,
  topK = 8,
  apiKey = null,
  itemType = null,
  withSets = false,
} = {}) {
  const normTier = tier ? normalizeBudgetTier(tier) : null;
  const brandSlugs = Array.isArray(brandNames) && brandNames.length > 0
    ? brandNames.map(n => String(n).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''))
    : null;
  // A line whose item is known (task chair, double bed ...) only takes products of that item
  const typed = itemTypeSearch(itemType).exact.length > 0;

  if (await hasNormalizedSchema()) {
    try {
      const client = supabaseAdmin || supabase;
      let qVec = queryEmbedding;
      if (!qVec) {
        qVec = await getEmbedding(queryText, apiKey).catch(() => null);
      }
      const rpc = async (kinds, arch, vec = qVec, overrideTier = normTier) => {
        const { data, error } = await client.rpc('match_products_hybrid', {
          query_embedding: vec || null,
          query_text: queryText,
          filter_tier: overrideTier,
          filter_archetype: arch || null,
          filter_brand_slugs: brandSlugs,
          match_count: topK,
          ...(kinds ? { filter_item_types: kinds } : {}),
        });
        if (error) throw error;
        return Array.isArray(data) ? data : [];
      };

      let merged = [];
      let itemFit = null;
      let usedTierFallback = false;
      if (typed) {
        // the item tag replaces the archetype guess: the line's own kind, else the closest kind, else nothing
        // ...and the best of a words-only search of the same item, for products with no vector yet
        let found = await searchByItem(itemType, async (kinds) => {
          const rows = await rpc(kinds, null);
          return qVec ? withWordMatches(rows, await rpc(kinds, null, null).catch(() => []), topK) : rows;
        });
        merged = found.rows;
        itemFit = found.fit;
        // a line listing pedestals, screens or power also sees the tier's ready sets of its item,
        // which a text search of a long line can rank out of the first few
        if (withSets) {
          const kinds = itemTypeSearch(itemType).exact;
          const sets = await searchReadySets({ client, tier: normTier, itemKinds: kinds, brandSlugs }).catch(() => []);
          const seen = new Set(merged.map((r) => r.product_id));
          const added = sets.filter((r) => !seen.has(r.product_id)).map((r) => ({ ...r, setFit: 'exact' }));
          if (added.length) merged = [...added, ...merged];
        }
        if (merged.length === 0 && allowTierFallback && normTier) {
          const adjTiers = normTier === 'high' ? ['mid', 'budgetary'] : normTier === 'budgetary' ? ['mid', 'high'] : ['high', 'budgetary'];
          for (const adj of adjTiers) {
            const adjFound = await searchByItem(itemType, async (kinds) => {
              const rows = await rpc(kinds, null, qVec, adj);
              return qVec ? withWordMatches(rows, await rpc(kinds, null, null, adj).catch(() => []), topK) : rows;
            });
            if (adjFound.rows.length > 0) {
              merged = adjFound.rows;
              itemFit = adjFound.fit;
              usedTierFallback = true;
              break;
            }
          }
        }
        if (merged.length === 0) return [];
      } else {
        merged = await rpc(null, archetype).catch(() => []);
        // If strict archetype yielded <2 hits, broaden to all archetypes inside the SAME strict budget tier
        if (archetype && merged.length < 2) {
          const wideData = await rpc(null, null).catch(() => []);
          const seenIds = new Set(merged.map(r => r.product_id));
          for (const row of wideData) {
            if (!seenIds.has(row.product_id)) {
              seenIds.add(row.product_id);
              merged.push(row);
              if (merged.length >= topK) break;
            }
          }
        }
      }

      if (merged.length > 0) {
        if (isBadOrPlaceholderImageUrl(merged[0].image_url) && merged[0].product_id) {
          const healedImg = await resolveAndPersistMissingImage(merged[0], client, 4500);
          if (healedImg) merged[0].image_url = healedImg;
        }
        return merged.map(r => {
          const glb = resolveProductGlbUrl(r);
          return {
            ...r,
            price: Number(r.price) > 0 ? Number(r.price) : resolveBenchmarkPriceOMR(r.archetype || archetype || 'desking', r.brand_tier || normTier || 'mid'),
            // a benchmark price is in rials, whatever currency the product row carries
            currency: Number(r.price) > 0 ? (r.currency || 'USD') : 'OMR',
            priceSource: Number(r.price) > 0 ? (r.price_source || 'scraped_retail') : 'category_benchmark',
            tierFallback: usedTierFallback,
            itemFit: r.setFit || itemFit,
            model_glb_url: r.model_glb_url || glb.modelGlbUrl || null,
            modelGlbUrl: r.model_glb_url || glb.modelGlbUrl || null,
            modelGlbDimensionsM: glb.modelGlbDimensionsM || null,
          };
        });
      }
    } catch { /* fallback below */ }
  }

  // Fallback over sanitized Supabase/legacy brands via brandStorage
  const allBrands = await brandStorage.getAllBrands();
  const effectiveArch = archetype || classifyFurnishingCategory(queryText);

  const pickPool = (enforceBrandFilter) => allBrands.filter((b) => {
    if (!b || !b.name || /fitout/i.test(b.name) || b.type === 'fitout') return false;
    if (!Array.isArray(b.products) || b.products.length === 0) return false;
    if (enforceBrandFilter && Array.isArray(brandNames) && brandNames.length > 0) {
      const bLow = b.name.toLowerCase().trim();
      if (!brandNames.some(req => String(req).toLowerCase().trim() === bLow)) return false;
    }
    return true;
  });

  const poolBrands = pickPool(true);

  const scoreProducts = (kinds, enforceProductTier = true, tierOverride = normTier, usedFallbackFlag = false) => {
    const scored = [];
    for (const b of poolBrands) {
      for (const p of b.products) {
        if (!p || !p.model) continue;
        const pTier = resolveProductTier(p, b.budgetTier || b.budget_tier, b.slug || b.name);
        if (enforceProductTier && tierOverride && pTier !== tierOverride) continue;
        const tag = productItemOf(p);
        if (kinds && !kinds.includes(tag.itemType)) continue;
        const tok = computeTokenOverlapDetail(queryText, p);
        if (tok.score <= 0.05) continue;
        const vecSim = (queryEmbedding && Array.isArray(p._vector)) ? cosineSimilarity(queryEmbedding, p._vector) : null;
        const verifiedBoost = p.verified ? 0.08 : 0;
        const imageBoost = (p.imageUrl && !/img\.architonic\.com/i.test(p.imageUrl)) ? 0.06 : 0;
        const finalScore = vecSim !== null
          ? (0.60 * vecSim + 0.28 * tok.score + verifiedBoost + imageBoost * 0.5)
          : (0.86 * tok.score + verifiedBoost + imageBoost);

        const rawPrice = parseFloat(p.price) || 0;
        const glb = resolveProductGlbUrl({ ...p, itemType: tag.itemType, itemShape: tag.shape });
        scored.push({
          brand_name: b.name,
          brand_tier: pTier,
          product_tier: pTier,
          brand_logo: b.logo || '',
          model: p.model,
          family: p.family || '',
          main_category: p.mainCategory || p.category || '',
          sub_category: p.subCategory || '',
          archetype: effectiveArch,
          description: p.description || '',
          price: rawPrice > 0 ? rawPrice : resolveBenchmarkPriceOMR(effectiveArch, tierOverride || b.budgetTier || 'mid'),
          currency: rawPrice > 0 ? (p.currency || 'USD') : 'OMR',
          priceSource: rawPrice > 0 ? 'scraped_retail' : 'category_benchmark',
          image_url: p.imageUrl || (p.images && p.images[0]) || '',
          official_url: p.officialProductUrl || p.productUrl || p.websiteUrl || '',
          verified: Boolean(p.verified),
          hybrid_score: Number(finalScore.toFixed(4)),
          tierFallback: usedFallbackFlag,
          item_type: tag.itemType,
          item_shape: tag.shape,
          item_seats: tag.seats,
          model_glb_url: glb.modelGlbUrl || null,
          modelGlbUrl: glb.modelGlbUrl || null,
          modelGlbDimensionsM: glb.modelGlbDimensionsM || null,
        });
      }
    }
    scored.sort((a, b) => (b.hybrid_score - a.hybrid_score) || ((b.verified ? 1 : 0) - (a.verified ? 1 : 0)));
    return scored.slice(0, topK);
  };

  if (!typed) {
    let rows = scoreProducts(null, true, normTier, false);
    if (rows.length === 0 && allowTierFallback) rows = scoreProducts(null, false, normTier, true);
    return rows;
  }
  let found = await searchByItem(itemType, async (kinds) => scoreProducts(kinds, true, normTier, false));
  if (found.rows.length === 0 && allowTierFallback && normTier) {
    const adjTiers = normTier === 'high' ? ['mid', 'budgetary'] : normTier === 'budgetary' ? ['mid', 'high'] : ['high', 'budgetary'];
    for (const adj of adjTiers) {
      const adjFound = await searchByItem(itemType, async (kinds) => scoreProducts(kinds, true, adj, true));
      if (adjFound.rows.length > 0) {
        found = adjFound;
        break;
      }
    }
  }
  return found.rows.map((r) => ({ ...r, itemFit: found.fit }));
}

// ──────────────────────────────────────────────────────────────────────────────
// Async Scrape Jobs Repository (Replaces Railway tasks + setTimeout)
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Start the Supabase edge worker on one job. Nothing else consumes `scrape_jobs` (no database
 * webhook, no cron), so a job that is not started here stays queued forever. The worker keeps
 * running after this request lets go, and chains itself until the job is done.
 */
async function startScrapeWorker(jobId) {
  const base = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!base || !key || !jobId) return false;
  const kick = fetch(`${base.replace(/\/+$/, '')}/functions/v1/scrape-worker`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ jobId }),
  }).then(() => true).catch((e) => { console.warn(`[ScrapeJobs] worker start failed for ${jobId}: ${e.message}`); return false; });
  await Promise.race([kick, new Promise((r) => setTimeout(r, 1500))]);
  return true;
}

export async function enqueueScrapeJob({ jobType = 'brand_enrich', brandName = '', targetUrl = '', payload = {} }) {
  // Background enrichment (brand_enrich) is run by the edge worker; a full scrape asked for in the
  // app is run by this server itself, so only enrichment jobs are joined and handed to the worker.
  const backgroundJob = jobType === 'brand_enrich';
  // One open job per maker: a brand found again while its job waits joins that job
  if (backgroundJob) for (const j of LOCAL_SCRAPE_JOBS.values()) {
    if (j.job_type === jobType && ['queued', 'running'].includes(j.status) && String(j.brand_name || '').toLowerCase() === String(brandName || '').toLowerCase()) return j;
  }
  if (backgroundJob && await hasNormalizedSchema()) {
    try {
      const client = supabaseAdmin || supabase;
      const { data: open } = await client.from('scrape_jobs').select('*')
        .eq('job_type', jobType).ilike('brand_name', String(brandName || '').replace(/[%_]/g, '\\$&'))
        .in('status', ['queued', 'running']).order('created_at', { ascending: true }).limit(1);
      if (open && open[0]) return open[0];
    } catch { /* fall through and queue */ }
  }

  const id = crypto.randomUUID();
  const job = {
    id,
    job_type: jobType,
    brand_name: brandName,
    target_url: targetUrl,
    payload,
    status: 'queued',
    progress: 0,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
  LOCAL_SCRAPE_JOBS.set(id, job);

  if (await hasNormalizedSchema()) {
    try {
      const client = supabaseAdmin || supabase;
      const { data, error } = await client.from('scrape_jobs').insert(job).select().single();
      if (!error && data) {
        LOCAL_SCRAPE_JOBS.set(data.id, data);
        // The worker writes straight into the live catalogue and has not been run on this project
        // yet, so it starts only when SCRAPE_WORKER_AUTOSTART=1 is set (Vercel env).
        if (backgroundJob && process.env.SCRAPE_WORKER_AUTOSTART === '1') await startScrapeWorker(data.id);
        return data;
      }
    } catch { /* fallback */ }
  }
  return job;
}

export async function updateScrapeJob(id, patch = {}) {
  const existing = LOCAL_SCRAPE_JOBS.get(id) || { id };
  const merged = { ...existing, ...patch, updated_at: new Date().toISOString() };
  LOCAL_SCRAPE_JOBS.set(id, merged);

  if (await hasNormalizedSchema()) {
    try {
      const client = supabaseAdmin || supabase;
      await client.from('scrape_jobs').update(merged).eq('id', id);
    } catch { /* ignore */ }
  }
  return merged;
}

export async function getScrapeJob(id) {
  if (await hasNormalizedSchema()) {
    try {
      const client = supabaseAdmin || supabase;
      const { data } = await client.from('scrape_jobs').select('*').eq('id', id).maybeSingle();
      if (data) return data;
    } catch { /* fallback */ }
  }
  return LOCAL_SCRAPE_JOBS.get(id) || null;
}

export async function listScrapeJobs(limit = 25) {
  if (await hasNormalizedSchema()) {
    try {
      const client = supabaseAdmin || supabase;
      const { data, error } = await client.from('scrape_jobs').select('*').order('created_at', { ascending: false }).limit(limit);
      if (!error && Array.isArray(data)) return data;
    } catch { /* fallback */ }
  }
  return Array.from(LOCAL_SCRAPE_JOBS.values()).slice(-limit).reverse();
}
