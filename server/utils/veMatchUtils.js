/**
 * ┌─────────────────────────────────────────────────────────────────────────┐
 * │  Value Engineered Offer — Dedicated LLM Matching Utilities              │
 * └─────────────────────────────────────────────────────────────────────────┘
 */

import { callGoogle, callWithSchemaRetry, safeParseJSON, GOOGLE_MODEL, GROUNDING_MODEL, withRetry } from './llmUtils.js';
import axios from 'axios';
import { TAXONOMY } from './normalizer.js';

const ALLOWED_CATEGORIES = Object.keys(TAXONOMY).join(', ');
const ALLOWED_SUB_CATEGORIES = Object.values(TAXONOMY).flatMap(cat => Object.keys(cat)).join(', ');

// ──────────────────────────────────────────────────────────────────────────────
// STRICT JSON SCHEMAS
// ──────────────────────────────────────────────────────────────────────────────

const VE_MATCH_SCHEMA = {
  type: 'object',
  required: ['status', 'brand', 'model', 'mainCategory', 'subCategory', 'confidenceScore', 'evidence'],
  properties: {
    status: { type: 'string' },
    brand: { type: 'string' },
    model: { type: 'string' },
    family: { type: 'string' },
    mainCategory: { type: 'string' },
    subCategory: { type: 'string' },
    confidenceScore: { type: 'integer' },
    logic: { type: 'string' },
    evidence: {
      type: 'object',
      required: ['matchedKeywords', 'source'],
      properties: {
        matchedKeywords: { type: 'array', items: { type: 'string' } },
        source: { type: 'string' }
      }
    }
  }
};

const VE_DETAIL_SCHEMA = {
  type: 'object',
  required: ['brand', 'model', 'mainCategory', 'subCategory', 'imageUrl', 'websiteUrl', 'confidenceScore', 'evidence'],
  properties: {
    brand: { type: 'string' },
    brandLogo: { type: 'string' },
    model: { type: 'string' },
    family: { type: 'string' },
    mainCategory: { type: 'string' },
    subCategory: { type: 'string' },
    price: { type: 'number' },
    currency: { type: 'string' },
    imageUrl: { type: 'string' },
    websiteUrl: { type: 'string' },
    description: { type: 'string' },
    confidenceScore: { type: 'integer' },
    evidence: {
      type: 'object',
      required: ['sourceDomain'],
      properties: {
        sourceDomain: { type: 'string' },
        citationUrls: { type: 'array', items: { type: 'string' } }
      }
    }
  }
};

// ──────────────────────────────────────────────────────────────────────────────
// SYSTEM PROMPTS
// ──────────────────────────────────────────────────────────────────────────────

const VE_MATCH_SIMPLE_SYSTEM = (brand, modelList = []) => `You are an expert FF&E Product Matcher.
Your task is to deterministically select the single best-matching product model from "${brand}" for the provided specification and image metadata.

### 🏢 BRAND: ${brand}

${modelList.length > 0 ? `### 📦 KNOWN PRODUCT CATALOG:
The following models ARE available for this brand. When a valid match exists, return the EXACT full model string copied verbatim from this list (without the [Category / SubCategory] bracket), never a shortened family word:
- ${modelList.slice(0, 500).join('\n- ')}

### 🛡️ DETERMINISTIC RANKING & ANTI-COLLAPSE RULES (STRICT ORDER):
1. EXACT SERIES / MODEL MATCH: If the specification names a model/series from "${brand}" that exists in the list, select it directly.
2. ANTI-COLLAPSE GUARD: If the specification explicitly names a distinct model/series from "${brand}" (e.g. a specific chair/table collection name) that is genuinely NOT in this catalog list, return "status": "no_match" and "model": "NO_CATALOG_MATCH" so live discovery can fetch the exact model—DO NOT force an unrelated catalog model!
3. STRICT TYPOLOGY & SCALE LOCK: NEVER select [High Chairs / Bar Stools] for standard meeting, task, visitor, or dining chairs; NEVER select [Task / Swivel Staff Chairs] for cantilever/4-leg/visitor chairs; NEVER select [Coffee Tables] for conference tables; NEVER select [Armchairs] for multi-seat/modular sofas; for multi-person boardroom tables (8-16 pax, 2800+ mm), prefer full conference/boardroom table series over small café tables.
4. DETERMINISTIC TIE-BREAK: Among equally aligned candidates, pick the closest dimension/material match and break exact ties alphabetically by verbatim model name.` : ''}

### 🌍 GLOBAL CATEGORY MAPPING:
You MUST map to one of these Main Categories: ${ALLOWED_CATEGORIES}
Sub-Categories: ${ALLOWED_SUB_CATEGORIES}

Return ONLY valid JSON strictly matching the schema:
{ 
  "status": "success",
  "brand": "${brand}", 
  "model": "Exact Model Name (or NO_CATALOG_MATCH if a distinct named model is absent from catalog)",
  "family": "Collection Name",
  "mainCategory": "Main Category",
  "subCategory": "Sub-Category",
  "confidenceScore": 95,
  "logic": "Brief deterministic reasoning",
  "evidence": {
    "matchedKeywords": ["keyword1", "keyword2"],
    "source": "SPECIFICATION_TEXT"
  }
}`;

const VE_MATCH_ADVANCED_SYSTEM = (brand, category, modelList = []) => `You are an expert FF&E Product Matcher specialized in "${category}".
Your task is to deterministically select the single best-matching product model from "${brand}" within "${category}".

### 🏢 BRAND: ${brand}
### 🏷️ CATEGORY SCOPE: ${category}

${modelList.length > 0 ? `### 📦 KNOWN PRODUCT CATALOG:
The following models ARE available for this brand. When a valid match exists, return the EXACT full model string copied verbatim from this list (without the [Category / SubCategory] bracket), never a shortened family word:
- ${modelList.slice(0, 500).join('\n- ')}

### 🛡️ DETERMINISTIC RANKING & ANTI-COLLAPSE RULES (STRICT ORDER):
1. EXACT SERIES / MODEL MATCH: If the specification names a model/series from "${brand}" that exists in the list, select it directly.
2. ANTI-COLLAPSE GUARD: If the specification explicitly names a distinct model/series from "${brand}" that is genuinely NOT in this catalog list, return "status": "no_match" and "model": "NO_CATALOG_MATCH" so live web discovery can fetch the authentic model—DO NOT substitute an unrelated model!
3. STRICT TYPOLOGY & SCALE LOCK: NEVER select [High Chairs / Bar Stools] for standard meeting, task, visitor, or dining chairs; NEVER select [Task / Swivel Staff Chairs] for cantilever/4-leg/visitor chairs; NEVER select [Coffee Tables] for conference tables; NEVER select [Armchairs] for multi-seat/modular sofas; for multi-person boardroom tables (8-16 pax, 2800+ mm), prefer full conference/boardroom table series over small café tables.
4. DETERMINISTIC TIE-BREAK: Among equally aligned candidates, pick the closest dimension/material match and break exact ties alphabetically by verbatim model name.` : ''}

### 🌍 GLOBAL CATEGORY MAPPING:
You MUST map to one of these Main Categories: ${ALLOWED_CATEGORIES}
Sub-Categories: ${ALLOWED_SUB_CATEGORIES}

Return ONLY valid JSON strictly matching the schema:
{ 
  "status": "success",
  "brand": "${brand}", 
  "model": "Exact Model Name (or NO_CATALOG_MATCH if a distinct named model is absent from catalog)",
  "family": "Collection Name",
  "mainCategory": "Main Category",
  "subCategory": "Sub-Category",
  "confidenceScore": 95,
  "logic": "Brief deterministic reasoning",
  "evidence": {
    "matchedKeywords": ["keyword1", "keyword2"],
    "source": "SPECIFICATION_TEXT"
  }
}`;

/**
 * Stage 1: Identification (Simple Global Scope) with Schema Retry
 */
export async function veMatchSimple(description, brand, modelList = [], providerModel = null, imageEvidence = []) {
    return withRetry(async () => {
        const system = VE_MATCH_SIMPLE_SYSTEM(brand, modelList);
        let user = `Description: "${description}"`;
        if (imageEvidence && imageEvidence.length > 0) {
            user += `\nImage Metadata & OCR Context: ${JSON.stringify(imageEvidence)}`;
        }

        console.log(`  🤖 [VE Match Simple] Matching: ${description.substring(0, 50)}...`);

        try {
            const parsed = await callWithSchemaRetry(system, user, VE_MATCH_SCHEMA, 2, providerModel, 'matching', false);
            if (!parsed || parsed.model === 'FAILED') throw new Error('AI failed to match');
            if (parsed.status === 'no_match' || parsed.model === 'NO_CATALOG_MATCH') {
                return { status: 'no_match', ...parsed };
            }
            return { status: 'success', ...parsed };
        } catch (err) {
            console.error(`  ❌ [VE Match Simple] Failed for ${description}:`, err.message);
            throw err;
        }
    });
}

/**
 * Stage 1: Identification (Advanced Categorical Scope) with Schema Retry
 */
export async function veMatchAdvanced(description, brand, category, modelList = [], providerModel = null, imageEvidence = []) {
    return withRetry(async () => {
        const system = VE_MATCH_ADVANCED_SYSTEM(brand, category, modelList);
        let user = `Description: "${description}" within "${category}" scope.`;
        if (imageEvidence && imageEvidence.length > 0) {
            user += `\nImage Metadata & OCR Context: ${JSON.stringify(imageEvidence)}`;
        }

        console.log(`  🤖 [VE Match Advanced] Matching: ${description.substring(0, 50)}... in ${category}`);

        try {
            const parsed = await callWithSchemaRetry(system, user, VE_MATCH_SCHEMA, 2, providerModel, 'matching', false);
            if (!parsed || parsed.model === 'FAILED') throw new Error('AI failed to match');
            if (parsed.status === 'no_match' || parsed.model === 'NO_CATALOG_MATCH') {
                return { status: 'no_match', ...parsed };
            }
            return { status: 'success', ...parsed };
        } catch (err) {
            console.error(`  ❌ [VE Match Advanced] Failed for ${description}:`, err.message);
            throw err;
        }
    });
}

const VE_DETAIL_SYSTEM = (brand, model, directUrl = '') => {
  const isRetailMarketplace = /^(amazon|noon|ikea|home\s*centre|homecenter|homedepot)/i.test(String(brand || '').trim());
  return `You are an elite FF&E Architectural, Commercial Equipment & Marketplace Product Data Specialist.
Your job is to discover and extract exact product specifications${isRetailMarketplace ? ` from ${brand} (or authentic brand listings sold on ${brand})` : ' from official manufacturer websites (or architectural/commercial platforms like Architonic, Archello, Archiproducts, Bobrick, Nespresso, Bosch)'}.

Target Brand / Platform: ${brand}
Target Model / Product: ${model}
${directUrl ? `Reference / Catalog URL: ${directUrl}` : ''}

Strict Extraction Rules:
1. ${isRetailMarketplace
    ? `Find a real, commercially suitable product listing on ${brand} matching "${model}", keeping "${brand}" as the brand field and extracting the exact product title, direct product image URL, and listing/search URL.`
    : 'Extract authentic contract furniture, washroom equipment, or commercial appliance MANUFACTURERS (e.g. Narbutas, Sedus, B&T Design, Pedrali, Bobrick, Mediclinics, Franke, Dyson, Nespresso, Bosch, LG, Bunn, Fellowes). Ignore generic local trading companies.'}
2. Find a direct, high-resolution product image (JPG, PNG, WEBP).
3. Determine the standard contract category tree:
   - mainCategory: Must be one of ["Desk & Table", "Office Seating", "Furniture", "Storage", "Office Cubicle", "Partition Wall", "Acoustic Solutions", "Accessories", "Lighting"]
   - subCategory: Specific sub-category (e.g. "Lounge Chairs", "Conference Tables", "Executive Desks", "Sofas", "Task Chairs", "Washroom & Sanitary Accessories", "Pantry & Commercial Appliances", "General Accessories", "Cabinets")
   - family: Product collection/series name
4. Find the official brand logo URL (SVG or PNG).
5. Extract realistic commercial/retail price (number only) and currency ("OMR", "AED", "USD", "EUR", "GBP").
6. Provide a concise technical specification summary (materials, capacity/dimensions, finish details).
7. NEVER refuse or return conversational apologies. Output ONLY valid JSON matching the schema below.

Return ONLY valid JSON matching this exact structure:
{
  "brand": "${brand}",
  "brandLogo": "https://...",
  "model": "${model}",
  "family": "Collection Name",
  "mainCategory": "Accessories",
  "subCategory": "General Accessories",
  "imageUrl": "https://...",
  "websiteUrl": "${directUrl || 'https://...'}",
  "price": 0,
  "currency": "USD",
  "origin": "Country of Manufacture",
  "description": "Technical specifications, dimensions/capacity, materials and finish details...",
  "confidenceScore": 95,
  "evidence": {
    "sourceDomain": "${directUrl ? 'direct_url' : (isRetailMarketplace ? 'marketplace' : 'official_manufacturer')}",
    "citationUrls": ["https://..."]
  }
}`;
};

/**
 * Fetch product image + website URL + category taxonomy for a VE-matched item.
 */
export async function veGetProductDetails(brand, model, providerModel = null, directUrl = '', categoryHint = '', imageEvidence = []) {
    return withRetry(async () => {
        const system = VE_DETAIL_SYSTEM(brand, model, directUrl);
        let user = `Discover official manufacturer specifications, high-res image, and category hierarchy for: ${brand} ${model}${categoryHint ? ` (Category Hint: ${categoryHint})` : ''}${directUrl ? ` [Official Page: ${directUrl}]` : ''}`;
        if (imageEvidence && imageEvidence.length > 0) {
            user += `\nSpatial Image OCR Context: ${JSON.stringify(imageEvidence)}`;
        }

        console.log(`  🌐 [VE Details] Fetching live details & taxonomy for: ${brand} ${model}${directUrl ? ` (${directUrl})` : ''}`);

        try {
            const parsed = await callWithSchemaRetry(system, user, VE_DETAIL_SCHEMA, 2, providerModel, 'grounding', true);

            if (!parsed) throw new Error('Empty response from AI');

            parsed.brand = parsed.brand || brand;
            parsed.model = parsed.model || model;
            parsed.price = parseFloat(parsed.price) || 0;
            if (directUrl && (!parsed.websiteUrl || parsed.websiteUrl.length < 5)) {
                parsed.websiteUrl = directUrl;
            }
            // Claude's web search found pages but the answer named none: the first product-looking page
            const searchSources = Array.isArray(parsed._sources)
                ? parsed._sources.filter((s) => s && s.url).map((s) => ({ url: s.url, title: s.title || '' }))
                : [];
            const allowMarketplaceUrls = /^(amazon|noon|ikea|home\s*centre|homecenter|homedepot)/i.test(String(brand || '').trim());
            if ((!parsed.websiteUrl || parsed.websiteUrl.length < 5) && searchSources.length > 0) {
                const page = searchSources.map((s) => s.url).find((u) => /^https?:\/\/[^/]+\/.+/.test(u) && (allowMarketplaceUrls || !/(amazon|noon|ebay|aliexpress|pinterest)\./i.test(u)));
                if (page) parsed.websiteUrl = page;
            }

            return { status: 'success', product: { ...parsed, ...(searchSources.length > 0 ? { searchSources } : {}) } };
        } catch (err) {
            console.error(`  ❌ [VE Details] Failed for ${brand} ${model}:`, err.message);
            return { status: 'error', error_message: err.message };
        }
    });
}

/**
 * Map-Reduce Routing Agent (Bulletproofed with schema validation & retry)
 * Categorizes items into functional groups to optimize downstream AI matching.
 */
export async function veRouteCategories(items, providerModel = null) {
    return withRetry(async () => {
        const system = `You are a high-speed FF&E routing agent. Categorize the provided items.
CRITICAL: Output ONLY valid JSON exactly matching this structure, with no markdown:
{
  "desking": ["id1"],
  "seating": ["id2"],
  "softSeating": [],
  "beds": [],
  "accessories": []
}`;

        const itemsList = items.map(item => `ID: "${item.id}" | Desc: "${item.desc}"`).join('\n');
        const user = `Categorize these items:\n${itemsList}`;

        console.log(`  🚀 [VE Route] Sending ${items.length} items to AI Router...`);
        const result = await callGoogle(system, user, false, providerModel, 'matching');

        if (!result || typeof result !== 'object') throw new Error("Router returned non-object");
        if (result.desking === undefined && result.seating === undefined && result.softSeating === undefined && result.beds === undefined && result.accessories === undefined) {
            throw new Error("Router returned invalid schema, missing category arrays");
        }

        return {
            desking: Array.isArray(result.desking) ? result.desking.map(String) : [],
            seating: Array.isArray(result.seating) ? result.seating.map(String) : [],
            softSeating: Array.isArray(result.softSeating) ? result.softSeating.map(String) : [],
            beds: Array.isArray(result.beds) ? result.beds.map(String) : [],
            accessories: Array.isArray(result.accessories) ? result.accessories.map(String) : [],
            status: 'success'
        };
    }, 3, 2000).catch(err => {
        console.error(`  ❌ [VE Route] Categorization failed after retries:`, err.message);
        return { desking: [], seating: [], softSeating: [], beds: [], accessories: [], status: 'error', error_message: err.message };
    });
}