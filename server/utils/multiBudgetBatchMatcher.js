/**
 * Multi-Budget High-Speed Batch Matcher (Phase 2.3).
 * Replaces 3 tiers × N brands LLM explosion with:
 *   1) Shared query embedding per row
 *   2) Strict tier-isolated Supabase hybrid search (or Fit-Out / Custom Fabrication lane)
 *   3) Single batched strict-JSON LLM rerank over Top-K real verified candidates
 */

import {
  buildSpecHash,
  getMatchCache,
  normalizeBudgetTier,
  searchFabricationHybrid,
  searchFitoutHybrid,
  searchProductsHybrid,
  setMatchCache,
} from '../repositories/supabaseCatalogRepo.js';
import { detectCustomFabrication } from './customFabricationDetector.js';
import { classifyFurnishingCategory } from './veCategoryPriority.js';
import { callUniversalMultimodalAI, GOOGLE_MODEL } from './llmUtils.js';
import { getEmbedding } from '../embeddingService.js';
import { itemTypeLabel } from './itemTypes.js';
import { closestNote, itemCacheTag, keepIndoor, lineItemOf, lineListsSetParts, missingNote, setsForLine } from './catalogItemTags.js';
import { resolveProductGlbUrl } from './glbModelCatalog.js';

const BATCH_RERANK_SYSTEM = `You are an Elite Commercial FF&E & Value Engineering Selector.
For each BOQ item and budget tier ("budgetary", "mid", "high"), choose the SINGLE best matching candidate index from that tier's provided CANDIDATES array.
Rules:
1. STRICT CANDIDATE GROUNDING: You MUST ONLY pick from the provided candidate list indices (0..K-1) for that tier. NEVER invent models or swap brands.
2. ITEM LOCK: each BOQ item names its kind ("item") and each candidate its own ("item"). Pick a candidate of the BOQ item's kind; the candidates were already narrowed to it.
3. ARCHETYPE LOCK: Chair must match Chair (Task Swivel != Cantilever != Bar Stool); Table != Sofa; Storage != Partition.
4. SHAPE AND SIZE: when the BOQ item gives a shape (round, oval, L ...) or a number of seats, prefer the candidate that has it.
   A ready set (its description starts "Ready set:") covers a BOQ item that lists the same parts (pedestals, screens, power).
5. MULTI-TIER DIFFERENTIATION: Ensure higher tiers pick genuinely higher-grade candidates when multiple options exist.
6. Return ONLY valid JSON:
{
  "selections": [
    {
      "rowId": "...",
      "tiers": {
        "budgetary": { "candidateIdx": 0, "logic": "short reason" },
        "mid": { "candidateIdx": 0, "logic": "short reason" },
        "high": { "candidateIdx": 0, "logic": "short reason" }
      }
    }
  ]
}`;

export async function matchMultiBudgetBatch({
  rows = [],
  tiers = ['budgetary', 'mid', 'high'],
  brandsByTier = {},
  allowTierFallback = false,
  providerModel = null,
  apiKey = null,
} = {}) {
  const activeTiers = (Array.isArray(tiers) && tiers.length > 0 ? tiers : ['budgetary', 'mid', 'high']).map(normalizeBudgetTier);
  const results = {};
  for (const r of rows) {
    results[String(r.id)] = {};
  }

  const furnitureNeedRerank = [];

  // Process each row deterministically across Fitout, Custom Fabrication, and Furniture Candidate Retrieval
  await Promise.all(rows.map(async (row) => {
    const rowId = String(row.id);
    const rawDesc = String(row.description || '').replace(/^(\s*\[[^\]]+\]\s*)+/, '').trim();
    const scopeStr = String(row.scope || '');
    const qty = parseFloat(row.qty) || 1;
    const unit = String(row.unit || 'Nos').trim();

    if (!rawDesc) return;

    const isFitout = /fitout/i.test(scopeStr) && !/custom\s*fab/i.test(scopeStr);
    const fabDetect = isFitout ? { isCustomFabrication: false } : detectCustomFabrication(rawDesc, scopeStr);
    let _qVecPromise = null;
    const ensureQueryVec = () => (_qVecPromise ??= getEmbedding(rawDesc, apiKey).catch(() => null));

    if (isFitout) {
      await Promise.all(activeTiers.map(async (tier) => {
        // v2: answers cached before fit-out matching read the whole catalogue (and said "no match"
        // for an item it does not have) are not served again.
        const hash = buildSpecHash({ description: rawDesc, mode: 'mb_fitout_v2', tier, unit });
        const cached = await getMatchCache(hash);
        if (cached?.product) {
          results[rowId][tier] = cached;
          return;
        }
        const queryEmbedding = await ensureQueryVec();
        const hits = await searchFitoutHybrid({ queryText: rawDesc, queryEmbedding, tier, unitHint: unit, topK: 1 });
        if (hits[0]) {
          const payload = {
            status: 'success',
            source: 'fitout-catalog-v2',
            fulfillmentType: 'fitout',
            product: hits[0],
          };
          results[rowId][tier] = payload;
          await setMatchCache(hash, 'mb_fitout_v2', tier, payload);
        } else {
          results[rowId][tier] = { status: 'no_match', message: 'No fit-out item matched' };
        }
      }));
      return;
    }

    if (fabDetect.isCustomFabrication) {
      await Promise.all(activeTiers.map(async (tier) => {
        const hash = buildSpecHash({ description: rawDesc, mode: 'mb_fab', tier, qty, unit });
        const cached = await getMatchCache(hash);
        if (cached?.product) {
          results[rowId][tier] = cached;
          return;
        }
        const queryEmbedding = await ensureQueryVec();
        const hits = await searchFabricationHybrid({
          queryText: rawDesc,
          queryEmbedding,
          tier,
          designBuildKind: fabDetect.designBuildKind,
          shape: fabDetect.shape,
          parsedDimsMm: fabDetect.parsedDimsMm,
          qty,
          unit,
          topK: 1,
        });
        if (hits[0]) {
          const top = hits[0];
          const payload = {
            status: 'success',
            source: 'fabrication-catalog',
            fulfillmentType: 'custom_fabrication',
            product: {
              brand: 'Custom Fabrication',
              model: top.name,
              skuCode: top.sku_code,
              fabricationId: top.id,
              mainCategory: 'Custom Fabrication',
              subCategory: top.category,
              family: top.sub_category || top.category,
              description: `${top.name} (${top.computedMaterialSpec || top.description_template})`,
              price: top.computedRate,
              currency: top.computedCurrency || 'OMR',
              priceSource: 'parametric_fabrication',
              imageUrl: top.image_url || '',
              designBuildKind: top.design_build_kind || fabDetect.designBuildKind,
              shape: top.shape || fabDetect.shape,
              dimensionsMm: fabDetect.parsedDimsMm?.raw || (top.default_width_mm ? `${top.default_width_mm}x${top.default_depth_mm || 600}x${top.default_height_mm || 750}mm` : ''),
              materialSpec: top.computedMaterialSpec || '',
              workshopTrade: top.workshop_trade || 'Joinery',
              leadTimeDays: top.lead_time_days || 21,
              pricingBasis: top.pricingBasis || '',
              modelGlbUrl: top.model_glb_url || resolveProductGlbUrl({ itemType: top.design_build_kind || fabDetect.designBuildKind || 'cabinet' }).modelGlbUrl || undefined,
            },
          };
          results[rowId][tier] = payload;
          await setMatchCache(hash, 'mb_fab', tier, payload);
        }
      }));
      return;
    }

    // Standard / System Furniture: compute 1 shared canonical query embedding per row
    // The line's item (drawn by Design & Build, or read from its words) narrows every search to that item
    const lineItem = lineItemOf(row, rawDesc);
    if (lineItem.notFurniture) {
      for (const tier of activeTiers) {
        results[rowId][tier] = { status: 'no_match', message: `Not loose furniture (${itemTypeLabel(lineItem.itemType)})` };
      }
      return;
    }
    const archetype = classifyFurnishingCategory(rawDesc);
    const cacheMode = `mb_furniture_v3:${itemCacheTag(lineItem.itemType)}`; // v3: indoor lines, ready sets
    const tierCandidates = {};

    await Promise.all(activeTiers.map(async (tier) => {
      const allowedBrands = Array.isArray(brandsByTier[tier]) && brandsByTier[tier].length > 0
        ? brandsByTier[tier]
        : null;
      const hash = buildSpecHash({ description: rawDesc, mode: cacheMode, tier, brands: allowedBrands || [] });
      const cached = await getMatchCache(hash);
      if (cached?.product) {
        results[rowId][tier] = cached;
        return;
      }

      const queryEmbedding = await ensureQueryVec();
      let candidates = await searchProductsHybrid({
        queryText: rawDesc,
        queryEmbedding,
        tier,
        archetype,
        brandNames: allowedBrands,
        allowTierFallback,
        topK: 6,
        apiKey,
        itemType: lineItem.itemType,
        withSets: lineListsSetParts(rawDesc),
      });
      if (candidates.length === 0 && lineItem.itemType && !allowedBrands && !allowTierFallback) {
        candidates = await searchProductsHybrid({
          queryText: rawDesc,
          queryEmbedding,
          tier,
          archetype,
          brandNames: null,
          allowTierFallback: true,
          topK: 6,
          apiKey,
          itemType: lineItem.itemType,
          withSets: lineListsSetParts(rawDesc),
        });
      }
      if (candidates.length > 0) {
        // the drawn shape and seat count first (a round table for a round line, a 3-seater for 3 seats)
        const fit = (c) => (lineItem.shape && c.item_shape === lineItem.shape ? 0.15 : 0)
          + (lineItem.seats && Number(c.item_seats) === Number(lineItem.seats) ? 0.1 : 0);
        // a garden sofa is not offered for an indoor lounge when the tier has an indoor one
        const setting = keepIndoor(candidates, rawDesc, (c) => `${c.model} ${c.sub_category || ''} ${String(c.description || '').slice(0, 160)} ${c.official_url || ''}`);
        // a ready set (desk + pedestal + power) only for a line that lists those parts
        const pool = setsForLine(setting, rawDesc, { seats: lineItem.seats });
        tierCandidates[tier] = pool
          .map((c, k) => ({ c, k, score: Number(c.hybrid_score || 0) + fit(c) }))
          .sort((a, b) => (b.score - a.score) || (a.k - b.k))
          .map(({ c }) => c);
      } else {
        results[rowId][tier] = {
          status: 'no_match',
          message: lineItem.itemType ? missingNote(lineItem.itemType, tier) : `No ${tier} catalog candidates matched`,
        };
      }
    }));

    if (Object.keys(tierCandidates).length > 0) {
      furnitureNeedRerank.push({ rowId, description: rawDesc, archetype, lineItem, cacheMode, tierCandidates, brandsByTier });
    }
  }));

  // Single batched LLM rerank over all uncached furniture rows & tiers
  if (furnitureNeedRerank.length > 0) {
    const CHUNK = 8;
    for (let i = 0; i < furnitureNeedRerank.length; i += CHUNK) {
      const slice = furnitureNeedRerank.slice(i, i + CHUNK);
      const compactPromptPayload = slice.map((entry) => ({
        rowId: entry.rowId,
        description: entry.description.slice(0, 320),
        archetype: entry.archetype,
        item: itemTypeLabel(entry.lineItem.itemType) || undefined,
        shape: entry.lineItem.shape || undefined,
        seats: entry.lineItem.seats || undefined,
        tiers: Object.fromEntries(
          Object.entries(entry.tierCandidates).map(([t, list]) => [
            t,
            list.map((c, idx) => ({
              idx,
              brand: c.brand_name,
              model: c.model,
              item: itemTypeLabel(c.item_type) || undefined,
              shape: c.item_shape || undefined,
              seats: c.item_seats != null ? Number(c.item_seats) : undefined,
              subCat: c.sub_category || c.main_category,
              price: c.price,
              desc: String(c.description || '').slice(0, 140),
            })),
          ])
        ),
      }));

      let rerankedMap = new Map();
      try {
        const llmOut = await callUniversalMultimodalAI(
          BATCH_RERANK_SYSTEM,
          `Select best candidateIdx per tier for these items:\n${JSON.stringify(compactPromptPayload)}`,
          [],
          providerModel || GOOGLE_MODEL,
          true,
          'matching'
        );
        if (llmOut && Array.isArray(llmOut.selections)) {
          for (const sel of llmOut.selections) {
            rerankedMap.set(String(sel.rowId), sel.tiers || {});
          }
        }
      } catch (err) {
        console.warn('[MultiBudgetBatch] LLM rerank fell back to deterministic top hybrid score:', err.message);
      }

      for (const entry of slice) {
        const chosenByTier = rerankedMap.get(entry.rowId) || {};
        for (const [tier, list] of Object.entries(entry.tierCandidates)) {
          const pickedIdx = Number.isInteger(chosenByTier?.[tier]?.candidateIdx) && list[chosenByTier[tier].candidateIdx]
            ? chosenByTier[tier].candidateIdx
            : 0;
          const c = list[pickedIdx];
          const pickLogic = chosenByTier?.[tier]?.logic || `Hybrid retrieval score ${c.hybrid_score}`;
          const payload = {
            status: 'success',
            source: 'supabase-hybrid-batch',
            tierFallback: Boolean(c.tierFallback),
            // exact: the line's own item; near: the closest item the tier has, said so in the logic
            itemFit: c.itemFit || null,
            product: {
              // the brand database's own id, so other apps (Design & Build) can fetch its picture
              productId: c.product_id || null,
              brand: c.brand_name,
              brandLogo: c.brand_logo || '',
              model: c.model,
              family: c.family || '',
              mainCategory: c.main_category || 'Office Furniture',
              subCategory: c.sub_category || '',
              description: c.description || c.model,
              imageUrl: c.image_url || '',
              productUrl: c.official_url || '',
              websiteUrl: c.official_url || '',
              price: Number(c.price) || 0,
              currency: c.currency || 'OMR',
              priceSource: c.priceSource || 'category_benchmark',
              itemType: c.item_type || null,
              itemShape: c.item_shape || null,
              itemSeats: c.item_seats != null ? Number(c.item_seats) : null,
              modelGlbUrl: c.model_glb_url || c.modelGlbUrl || resolveProductGlbUrl(c).modelGlbUrl || undefined,
              logic: [
                c.tierFallback ? `Nearest available price tier (${c.brand_tier || tier}) for ${itemTypeLabel(entry.lineItem.itemType || c.item_type)}` : '',
                c.itemFit === 'near' ? closestNote(entry.lineItem.itemType, tier) : '',
                pickLogic,
              ].filter(Boolean).join('. '),
            },
          };
          results[entry.rowId][tier] = payload;
          const allowedBrands = Array.isArray(entry.brandsByTier?.[tier]) ? entry.brandsByTier[tier] : [];
          const hash = buildSpecHash({ description: entry.description, mode: entry.cacheMode, tier, brands: allowedBrands });
          await setMatchCache(hash, 'mb_furniture', tier, payload);
        }
      }
    }
  }

  return { status: 'success', results };
}
