/**
 * Unified Web-First Grounded Product Discovery & Catalog Auto-Sync Pipeline.
 *
 * Shared across ALL matching modes (1-Click Auto Detect, Categorized Match,
 * One-Brand Full BOQ Match, and Branded BOQ Exact Detection):
 *   1. Search the web via live Google Search Grounding for the single best real
 *      product model matching the full BOQ description/specification within the
 *      active target brand / category scope (showing top existing DB models so
 *      verified existing catalog entries are reused seamlessly).
 *   2. Check our Supabase/local DB for that verified model (exact, canonical
 *      dedupe key, or fuzzy series match) with strict spec & archetype guards.
 *   3. If NOT in our DB yet (or missing a valid official photo), scrape its
 *      authentic details & verified product image from the official website,
 *      Google Search source URLs, or Architonic, normalize its canonical
 *      7-category tree position, and AUTO-SAVE it into Supabase for next matching.
 */

import { veMatchSimple, veMatchAdvanced } from './veMatchUtils.js';
import { canonicalModelDedupeKey, normalizeCatalogCategory } from './catalogTreeCleaner.js';
import { getCanonicalBrandWebsite, resolveBrandLogo } from './brandLogos.js';
import { hasScreenSizeConflict, isMarketplaceUrl } from './veAutoDetectUtils.js';

const INVALID_MODEL_RX = /^(?:no[_\s-]*catalog[_\s-]*match|failed|unknown|none|n\/a|not\s+found|generic)$/i;
const SLOGAN_RX = /\b(right tools|welcome|contact us|about us|cookie|privacy policy|all rights reserved|delivering what matters|beautiful homes|home page|homepage|buy or rent|names domain|domain for sale|parked domain)\b/i;

/**
 * Rejects obvious spec-vs-candidate semantic violations before accepting a web pick.
 */
export function hasSpecViolation(boqDesc = '', candModel = '', candDesc = '') {
  const q = String(boqDesc || '').toLowerCase();
  const c = `${candModel || ''} ${candDesc || ''}`.toLowerCase();
  if (!candModel || candModel.trim().length < 2) return 'empty_model';
  if (INVALID_MODEL_RX.test(candModel.trim()) || SLOGAN_RX.test(candModel)) return 'invalid_model';
  if (hasScreenSizeConflict(q, c)) return 'screen_size_conflict';

  // Circular/round tabletop vs Narbutas "ROUND Multipurpose" rectangular series & rectangular-only FORUM/PLANA/ARQUS/AIR
  const qHead = (q.split(/\r?\n|\|/)[0] || q).trim();
  const wantsRound = /\b(round|circular|dia\.?|diameter|ø)\b/i.test(q);
  if (wantsRound && /\bround\s*(?:multipurpose|desks?)\b/i.test(c)) return 'round_multipurpose_rectangular_trap';
  if (wantsRound && /\b(meeting|dining|cafe|bistro)\s*table\b/i.test(q) && /\b(forum\s*(?:meeting|conference)|air\s*meeting|plana\s*meeting|nova\s*wood\s*meeting|arqus\s*conference|zedo\s*desk|single\s*desk)\b/i.test(candModel)) {
    return 'round_table_got_rect_or_desk';
  }

  // Table / Desk must NEVER collapse to a chair, stool, pouf, or sofa (catches site-search collisions like "Air" -> "EVA task chairs")
  const wantsTableOrDesk = /\b(table|desk|workstation)\b/i.test(qHead) && !/\b(chair|stool|lamp|light|sofa|pouf)\b/i.test(qHead);
  if (wantsTableOrDesk && /\b(task\s*chairs?|office\s*chairs?|visitor\s*chairs?|lounge\s*chairs?|executive\s*chairs?|dining\s*chairs?|poufs?|ottomans?|stools?|sofas?)\b/i.test(candModel)) {
    return 'table_got_seating';
  }

  // Chair must NEVER collapse to a pouf/ottoman, table, or desk
  const wantsChair = /\bchairs?\b/i.test(qHead) && !/\b(pouf|puff|ottoman|table|desk|massage)\b/i.test(qHead);
  if (wantsChair && /\b(poufs?|pouffes?|ottomans?|tables?|desks?)\b/i.test(candModel)) {
    return 'chair_got_pouf_or_table';
  }

  // Study table / study desk must match a single desk, NOT a meeting/conference table or executive suite
  if (/\bstudy\s*(?:table|desk)\b/i.test(qHead) && /\b(meeting\s*tables?|conference\s*tables?|boardroom|executive\s*furniture|executive\s*desk)\b/i.test(candModel)) {
    return 'study_table_got_meeting_or_exec';
  }

  // Dining table must not collapse to a single office desk or massive executive boardroom conference table
  if (/\bdining\s*table\b/i.test(q) && /\b(zedo\s*desk|single\s*desk|sit[\s-]?stand|workstation|arqus\s*conference|executive\s*desk)\b/i.test(candModel)) {
    return 'dining_table_got_desk_or_boardroom';
  }

  // Bar / Pantry stool must NEVER match a task/swivel office chair
  if (/\b(bar\s*stool|pantry\s*stool|stool\s*[-–]\s*pantry|high\s*stool|counter\s*stool)\b/i.test(q) || /^\s*stool\b/i.test(q)) {
    if (/\b(task\s*chair|swivel\s*chair|office\s*chair|victory|executive\s*chair)\b/i.test(c) && !/\b(stool|high\s*chair)\b/i.test(c)) {
      return 'stool_got_office_chair';
    }
  }

  // Rectangular meeting/boardroom table vs coffee/occasional/high table
  if (/\b(meeting|conference|boardroom)\s*table\b/i.test(q) && /\brectangular|boardroom\b/i.test(q)) {
    if (/\b(coffee|occasional|low|high|bar)\s*tables?\b/i.test(c)) return 'rect_meeting_got_coffee_or_high';
  }
  if (/\b(meeting|conference|boardroom)\s*table\b/i.test(q) && !/\b(high\s*table|bar\s*table|standing\s*table)\b/i.test(q)) {
    if (/\b(high\s*table|bar\s*table|standing\s*table)\b/i.test(c)) return 'meeting_got_high_table';
  }

  // Executive/Manager height-adjustable desk must not collapse to plain staff desk
  const wantsExec = /\b(executive|ceo|director|manager|managerial|general\s*manager|vip)\b/i.test(q);
  const wantsSitStand = /\b(sit[\s-]?stand|height[\s-]?adjust(?:able)?|crank[\s-]?adjust(?:able)?|\d{2,3}\s*[-–]\s*\d{2,3}\s*h\b)\b/i.test(q);
  if (wantsExec && wantsSitStand && !/\b(executive|manager|director|motion\s*executive)\b/i.test(c)) {
    return 'exec_sitstand_got_staff_desk';
  }

  // Bed with Mattress / Bed Frame must not collapse to a bare mattress
  const wantsBedSet = (/\bbed\s*(?:with|&|\+)\s*mattress\b/i.test(q) || /\b(single|double|queen|king|bunk)\s*bed\b/i.test(q))
    && !/^\s*mattress\b/i.test(q);
  if (wantsBedSet && /\bmattress\b/i.test(candModel) && !/\b(bed\s*set|divan|bed\s*frame|bed)\b/i.test(candModel)) {
    return 'bed_set_got_bare_mattress';
  }

  // Mattress Protector must not become a full mattress or bed set
  if (/\bmattress\s*protect(?:or|ion)\b/i.test(q) && !/\bprotect/i.test(c)) {
    return 'protector_got_non_protector';
  }

  // Closed Cupboard / Wardrobe with Mirror must not become open shelving
  if (/\b(cupboards?|wardrobes?|almirahs?)\b/i.test(q) && /\b(shelving\s*system|bookcase|combus|open\s*shelf|open\s*cabinet)\b/i.test(c)) {
    return 'cupboard_got_open_shelving';
  }

  // Bedside table must not become office locker/desk/pedestal
  if (/\b(bedside|bed\s+side|side\s*tables?\s*for\s*beds?|night\s*stand|nightstand)\b/i.test(q)
    && /\b(choice\s*lockers?|office\s*desk|workstation|single\s*desk|compact)\b/i.test(c)) {
    return 'bedside_got_office_furniture';
  }

  // Acoustic columns/panels/pods must not match desks or tables
  if (/\b(desk|table|workstation)\b/i.test(q) && !/\b(acoustic|panel|screen|pod|booth|column|media\s*wall)\b/i.test(q)
    && /\b(acoustic\s*(?:column|panel|screen|pod|booth)|parthos\s*acoustic|silent\s*room|sonus|media\s*conference\s*wall)\b/i.test(c)) {
    return 'table_got_acoustic_panel';
  }

  // Seating / Pouf / Ottoman / Sofa / Armchair must NEVER collapse to a desking system or bed
  const wantsSoftOrChair = /\b(poufs?|pouffes?|puffs?|ottomans?|sofas?|armchairs?|lounge\s*chairs?|chairs?|custom\s*fabric\s*seats?)\b/i.test(q)
    && !/\b(desk|table|workstation|bed)\b/i.test(q.split(/\r?\n|\|/)[0] || '');
  if (wantsSoftOrChair && /\b(desking\s*system|modular\s*desking|office\s*desks?|single\s*desks?|meeting\s*tables?|conference\s*tables?|beds?|mattress)\b/i.test(candModel)) {
    return 'seating_got_desk_or_bed';
  }

  // Pouf / Ottoman must not match non-pouf models like FLAP or desks
  if (/\b(poufs?|pouffes?|puffs?|ottomans?|custom\s*fabric\s*seats?)\b/i.test(q) && /\b(flap|modular\s*desking|multipurpose\s*table)\b/i.test(candModel)) {
    return 'pouf_got_wrong_model';
  }

  return null;
}

/**
 * Finds an existing product in `brandProducts` matching `webModel` cleanly via
 * exact name, canonical dedupe key, or fuzzyFindModel (respecting archetype guard).
 */
export function findExistingInBrandCatalog(brandProducts = [], webModel = '', categoryHint = '', { fuzzyFindModel, isArchetypeConflict, boqDesc = '' } = {}) {
  if (!Array.isArray(brandProducts) || brandProducts.length === 0 || !webModel) return null;
  const targetLower = String(webModel).trim().toLowerCase();
  const targetKey = canonicalModelDedupeKey(webModel);

  const safe = (p) => p && p.model && (!isArchetypeConflict || !isArchetypeConflict(boqDesc, p)) && !hasSpecViolation(boqDesc, p.model, p.description);

  // 1. Exact case-insensitive match
  const exact = brandProducts.find((p) => safe(p) && String(p.model).trim().toLowerCase() === targetLower);
  if (exact) return exact;

  // 2. Canonical dedupe key match (collapses #ArchitonicID, hyphens, plurals, "zoo zoo" vs "zoozoo")
  if (targetKey && targetKey.length >= 3) {
    const keyMatch = brandProducts.find((p) => safe(p) && canonicalModelDedupeKey(p.model) === targetKey);
    if (keyMatch) return keyMatch;
  }

  // 3. Fuzzy match only if it preserves the distinctive series token from webModel
  if (typeof fuzzyFindModel === 'function') {
    const eligible = brandProducts.filter(safe);
    const fz = fuzzyFindModel(eligible, webModel, categoryHint);
    if (fz) {
      const webTokens = targetKey.split(' ').filter((w) => w.length >= 4 && !/^(table|desk|chair|sofa|meeting|conference|office|cabinet|storage|system|furniture|single|double|king|queen|mattress|cupboard|locker)$/.test(w));
      const fzKey = canonicalModelDedupeKey(fz.model);
      if (webTokens.length === 0 || webTokens.some((t) => fzKey.includes(t))) {
        return fz;
      }
    }
  }

  return null;
}

/**
 * Runs the unified 3-step Web-First Grounded Match pipeline:
 *   1. Web Search Grounding (Google Search) → best real model + live URLs
 *   2. Match against existing DB catalog (reuse if present, upgrade if photo dead/Architonic)
 *   3. Not in DB → scrape official site / web search URLs / Architonic & auto-save to Supabase
 */
export async function runWebFirstGroundedMatch({
  req,
  enrichedDesc,
  effectiveMatchDesc = '',
  targetBrand,
  localBrand = null,
  targetCategory = '',
  furnishingCat = '',
  localCandidates = [],
  providerModel = null,
  imageEvidence = [],
  lensCandidates = [],
  resolveAndMergeLiveProduct,
  fuzzyFindModel,
  isArchetypeConflict,
  isBadOrLogoUrl,
  verifyImageUrl,
  toProxiedImageUrl,
  resolveItemFinishes,
  brandStorage,
  isMarketplace = false,
  timeoutMs = 14000,
}) {
  if (!targetBrand || !enrichedDesc) return { matched: false, reason: 'missing_inputs' };
  const officialSite = getCanonicalBrandWebsite(targetBrand) || localBrand?.websiteUrl || localBrand?.registry?.officialDomain || '';
  const safeOfficialSite = (officialSite && !/architonic\.com/i.test(officialSite)) ? officialSite : '';

  // Supply top already-compatible local DB models as reference so grounding can pick
  // an existing exact DB entry when it's already optimal OR discover a better web model when missing!
  const modelListHint = Array.from(new Set(
    (localCandidates || [])
      .filter((p) => p && p.model && !hasSpecViolation(enrichedDesc, p.model, p.description))
      .slice(0, 12)
      .map((p) => p.subCategory ? `[${p.subCategory}] ${p.model}` : p.model)
  ));

  // ── STEP 1: Live Web Search Grounding for the best real product model ──
  let webRes = null;
  try {
    const matchCall = (targetCategory && targetCategory.trim())
      ? veMatchAdvanced(effectiveMatchDesc || enrichedDesc, targetBrand, targetCategory, modelListHint, providerModel, imageEvidence, {
          useSearch: true,
          officialSite: safeOfficialSite,
          lensCandidates,
        })
      : veMatchSimple(effectiveMatchDesc || enrichedDesc, targetBrand, modelListHint, providerModel, imageEvidence, {
          useSearch: true,
          officialSite: safeOfficialSite,
          lensCandidates,
        });

    webRes = await Promise.race([
      matchCall,
      new Promise((_, rej) => setTimeout(() => rej(new Error(`Web-first grounding timed out (${timeoutMs}ms)`)), timeoutMs)),
    ]);
  } catch (err) {
    console.warn(`  ⚡ [Web-First Pipeline] Grounded search skipped for "${targetBrand}": ${err.message}`);
    return { matched: false, reason: 'grounding_unavailable' };
  }

  if (!webRes || webRes.status !== 'success' || !webRes.model) {
    return { matched: false, reason: 'no_web_model' };
  }

  const webModel = String(webRes.model).replace(/^\[[^\]]+\]\s*/, '').trim();
  const violation = hasSpecViolation(enrichedDesc, webModel, webRes.logic || '');
  if (violation) {
    console.warn(`  🛡️ [Web-First Guard] Rejected web pick "${targetBrand} ${webModel}" (${violation}).`);
    return { matched: false, reason: violation };
  }

  const searchSources = Array.isArray(webRes.searchSources) ? webRes.searchSources : [];
  const candidateUrls = Array.from(new Set([
    webRes.websiteUrl && /^https?:\/\//i.test(webRes.websiteUrl) ? webRes.websiteUrl : '',
    ...searchSources.map((s) => s?.url).filter(Boolean),
  ].filter((u) => u && /^https?:\/\//i.test(u) && !isMarketplaceUrl(u))));

  // ── STEP 2: Match against existing DB catalog ──
  const existing = localBrand?.products?.length
    ? findExistingInBrandCatalog(localBrand.products, webModel, targetCategory || webRes.mainCategory || '', {
        fuzzyFindModel,
        isArchetypeConflict,
        boqDesc: enrichedDesc,
      })
    : null;

  if (existing) {
    const rawImg = existing.imageUrl || (existing.images && existing.images[0]) || '';
    const isTrustedImg = Boolean(rawImg) && !isBadOrLogoUrl(rawImg)
      && /(?:supabase\.co\/storage|rahaoman\.com\/wp-content\/uploads|hadid\.com\/assets\/img\/products|media\.homecentre\.com|assets\.danubehome\.com)/i.test(rawImg);
    const isArchi = /architonic\.com/i.test(rawImg) || /architonic\.com/i.test(existing.websiteUrl || existing.officialProductUrl || '') || /#\d+\s*$/.test(String(existing.model || ''));
    const imgOk = Boolean(rawImg) && !isBadOrLogoUrl(rawImg)
      && (isTrustedImg || await Promise.race([verifyImageUrl(rawImg, existing.officialProductUrl || existing.websiteUrl || ''), new Promise((r) => setTimeout(() => r(false), 3500))]));

    if (imgOk && (!isArchi || existing.officialRefreshedAt)) {
      const normCat = normalizeCatalogCategory({
        model: existing.model,
        mainCategory: existing.mainCategory || existing.category || webRes.mainCategory,
        subCategory: existing.subCategory || webRes.subCategory,
        family: existing.family || webRes.family,
        description: existing.description,
      });
      console.log(`  ✨ [Web-First → DB Hit] Verified "${existing.model}" from ${localBrand.name} (${normCat.mainCategory} > ${normCat.subCategory})`);
      return {
        matched: true,
        source: 'web-verified-db-match',
        savedToDb: false,
        product: {
          ...existing,
          brand: localBrand.name,
          brandLogo: resolveBrandLogo(localBrand) || localBrand.logo || '',
          model: existing.model,
          family: existing.family || webRes.family || '',
          mainCategory: normCat.mainCategory,
          subCategory: normCat.subCategory,
          imageUrl: toProxiedImageUrl(req, rawImg),
          websiteUrl: existing.officialProductUrl || existing.websiteUrl || existing.productUrl || '',
          productUrl: existing.officialProductUrl || existing.websiteUrl || existing.productUrl || '',
          description: existing.description || webRes.logic || '',
          price: parseFloat(existing.price) || 0,
          currency: existing.currency || 'USD',
          finishes: resolveItemFinishes({
            brand: localBrand.name,
            model: existing.model,
            description: existing.description || enrichedDesc,
            category: normCat.mainCategory,
            finishes: existing.finishes,
          }),
        },
      };
    }

    // Existing DB entry needs an official photo/details upgrade — use Step 1's live URLs!
    console.log(`  🔄 [Web-First → DB Upgrade] Refreshing "${existing.model}" in ${localBrand.name} with ${candidateUrls.length} live web source(s)...`);
    const upgraded = await resolveAndMergeLiveProduct({
      req,
      brand: localBrand.name,
      model: existing.model,
      boqDescription: enrichedDesc,
      directUrl: isArchi ? (candidateUrls[0] || '') : (existing.officialProductUrl || existing.websiteUrl || candidateUrls[0] || ''),
      candidateUrls,
      localBrand,
      categoryHint: existing.mainCategory || webRes.mainCategory || targetCategory,
      subCategoryHint: existing.subCategory || webRes.subCategory || '',
      familyHint: existing.family || webRes.family || '',
      providerModel,
      currentImageUrl: imgOk ? rawImg : '',
      currentDescription: existing.description || '',
      currentPrice: existing.price || 0,
      currentCurrency: existing.currency || 'USD',
      persistToCatalog: false,
      requirePrice: false,
      preferOfficialRefresh: true,
      currentImageVerified: imgOk,
    });
    const upgradedModel = upgraded?.model || existing.model;
    const upgradeViolation = upgraded ? hasSpecViolation(enrichedDesc, upgradedModel, upgraded.description || '') : null;
    if (upgradeViolation) {
      console.warn(`  🛡️ [Web-First → DB Upgrade Guard] Rejected drifted refresh "${upgradedModel}" for "${existing.model}" (${upgradeViolation}).`);
    }
    if (upgraded && !upgradeViolation && upgraded.rawImageUrl && !isBadOrLogoUrl(upgraded.rawImageUrl)) {
      const normCat = normalizeCatalogCategory({
        model: upgradedModel,
        mainCategory: upgraded.mainCategory || existing.mainCategory,
        subCategory: upgraded.subCategory || existing.subCategory,
        family: upgraded.family || existing.family,
        description: upgraded.description || existing.description,
      });
      return {
        matched: true,
        source: 'web-verified-db-upgraded',
        savedToDb: false,
        product: {
          ...existing,
          brand: localBrand.name,
          brandLogo: upgraded.brandLogo || resolveBrandLogo(localBrand) || '',
          model: upgradedModel,
          family: upgraded.family || existing.family || '',
          mainCategory: normCat.mainCategory,
          subCategory: normCat.subCategory,
          imageUrl: upgraded.imageUrl,
          websiteUrl: upgraded.websiteUrl || existing.websiteUrl || '',
          productUrl: upgraded.websiteUrl || existing.productUrl || '',
          description: upgraded.description || existing.description || '',
          price: upgraded.price || existing.price || 0,
          currency: upgraded.currency || existing.currency || 'USD',
          finishes: resolveItemFinishes({
            brand: localBrand.name,
            model: upgradedModel,
            description: upgraded.description || enrichedDesc,
            category: normCat.mainCategory,
            finishes: existing.finishes,
          }),
        },
      };
    }
    if (imgOk) {
      const normCat = normalizeCatalogCategory({
        model: existing.model,
        mainCategory: existing.mainCategory || existing.category || webRes.mainCategory,
        subCategory: existing.subCategory || webRes.subCategory,
        family: existing.family || webRes.family,
        description: existing.description,
      });
      return {
        matched: true,
        source: 'web-verified-db-match',
        savedToDb: false,
        product: {
          ...existing,
          brand: localBrand.name,
          brandLogo: resolveBrandLogo(localBrand) || localBrand.logo || '',
          model: existing.model,
          family: existing.family || webRes.family || '',
          mainCategory: normCat.mainCategory,
          subCategory: normCat.subCategory,
          imageUrl: toProxiedImageUrl(req, rawImg),
          websiteUrl: existing.officialProductUrl || existing.websiteUrl || existing.productUrl || '',
          productUrl: existing.officialProductUrl || existing.websiteUrl || existing.productUrl || '',
          description: existing.description || webRes.logic || '',
          price: parseFloat(existing.price) || 0,
          currency: existing.currency || 'USD',
          finishes: resolveItemFinishes({
            brand: localBrand.name,
            model: existing.model,
            description: existing.description || enrichedDesc,
            category: normCat.mainCategory,
            finishes: existing.finishes,
          }),
        },
      };
    }
    return { matched: false, reason: upgradeViolation || 'db_upgrade_no_image' };
  }

  // ── STEP 3: Not found in DB → Scrape Official Site / Web Search / Architonic & Auto-Save ──
  console.log(`  🌐 [Web-First → New Model Discovery] "${targetBrand} ${webModel}" not in DB — scraping official site / web / Architonic (${candidateUrls.length} grounded URL(s))...`);
  const scraped = await resolveAndMergeLiveProduct({
    req,
    brand: localBrand?.name || targetBrand,
    model: webModel,
    boqDescription: enrichedDesc,
    directUrl: candidateUrls[0] || '',
    candidateUrls,
    localBrand,
    categoryHint: webRes.mainCategory || targetCategory || '',
    subCategoryHint: webRes.subCategory || '',
    familyHint: webRes.family || '',
    providerModel,
    currentImageUrl: '',
    currentDescription: webRes.logic || '',
    currentPrice: 0,
    currentCurrency: 'USD',
    persistToCatalog: false,
    requirePrice: false,
  });

  if (!scraped || !scraped.rawImageUrl || isBadOrLogoUrl(scraped.rawImageUrl)) {
    console.warn(`  ⚠️ [Web-First → New Model] Could not verify live product photo for "${targetBrand} ${webModel}"; falling back to scored DB catalog.`);
    return { matched: false, reason: 'scrape_unverified_image' };
  }

  const finalModel = scraped.model || webModel;
  const postViolation = hasSpecViolation(enrichedDesc, finalModel, scraped.description || '');
  if (postViolation) {
    console.warn(`  🛡️ [Web-First Post-Scrape Guard] Rejected scraped "${targetBrand} ${finalModel}" (${postViolation}).`);
    return { matched: false, reason: postViolation };
  }

  const normCat = normalizeCatalogCategory({
    model: finalModel,
    mainCategory: scraped.mainCategory || webRes.mainCategory || targetCategory,
    subCategory: scraped.subCategory || webRes.subCategory,
    family: scraped.family || webRes.family,
    description: scraped.description || enrichedDesc,
  });

  const brandNameFinal = localBrand?.name || targetBrand;
  let savedToDb = false;

  if (!isMarketplace && brandStorage && !/^(generic|unknown|local|custom|amazon|noon|ikea)$/i.test(brandNameFinal.trim())) {
    try {
      const productPayload = {
        brand: brandNameFinal,
        model: finalModel,
        family: scraped.family || webRes.family || '',
        mainCategory: normCat.mainCategory,
        subCategory: normCat.subCategory,
        category: normCat.mainCategory,
        normalization: { category: normCat.mainCategory, subCategory: normCat.subCategory },
        description: scraped.description || webRes.logic || '',
        price: scraped.price || 0,
        currency: scraped.currency || 'USD',
        imageUrl: scraped.rawImageUrl,
        websiteUrl: scraped.websiteUrl || candidateUrls[0] || '',
        productUrl: scraped.websiteUrl || candidateUrls[0] || '',
        officialProductUrl: scraped.websiteUrl || candidateUrls[0] || '',
        verified: true,
        officialRefreshedAt: new Date().toISOString(),
        source: 'VE-WebFirst-AutoAdded',
        lastUpdated: new Date().toISOString(),
      };
      if (localBrand) {
        await brandStorage.addProductToBrand(brandNameFinal, localBrand.budgetTier || 'mid', productPayload);
        // Also append in-memory so concurrent/subsequent rows in the same batch immediately see it!
        if (Array.isArray(localBrand.products) && !localBrand.products.some((p) => canonicalModelDedupeKey(p.model) === canonicalModelDedupeKey(finalModel))) {
          localBrand.products.push(productPayload);
        }
      } else {
        await brandStorage.saveBrand({
          id: Date.now() + Math.floor(Math.random() * 10000),
          name: brandNameFinal,
          logo: resolveBrandLogo({ name: brandNameFinal, websiteUrl: productPayload.websiteUrl }, productPayload.websiteUrl),
          websiteUrl: safeOfficialSite || productPayload.websiteUrl,
          budgetTier: 'mid',
          origin: 'VE-WebFirst-Discovery',
          products: [productPayload],
          createdAt: new Date().toISOString(),
        });
      }
      savedToDb = true;
      console.log(`  💎 [Web-First → Auto-Saved to DB] Saved NEW model "${finalModel}" under "${brandNameFinal}" (${normCat.mainCategory} > ${normCat.subCategory})!`);
    } catch (saveErr) {
      console.warn(`  ⚠️ [Web-First → Auto-Save Warning]: ${saveErr.message}`);
    }
  }

  return {
    matched: true,
    source: savedToDb ? 'web-first-scraped-and-saved' : 'web-first-live',
    savedToDb,
    product: {
      brand: brandNameFinal,
      brandLogo: scraped.brandLogo || resolveBrandLogo(localBrand || { name: brandNameFinal, websiteUrl: scraped.websiteUrl }, scraped.websiteUrl) || '',
      model: finalModel,
      family: scraped.family || webRes.family || '',
      mainCategory: normCat.mainCategory,
      subCategory: normCat.subCategory,
      price: scraped.price || 0,
      currency: scraped.currency || 'USD',
      imageUrl: scraped.imageUrl,
      websiteUrl: scraped.websiteUrl || candidateUrls[0] || '',
      productUrl: scraped.websiteUrl || candidateUrls[0] || '',
      description: scraped.description || webRes.logic || '',
      finishes: resolveItemFinishes({
        brand: brandNameFinal,
        model: finalModel,
        description: scraped.description || enrichedDesc,
        category: normCat.mainCategory,
      }),
    },
  };
}
