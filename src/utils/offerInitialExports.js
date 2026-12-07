/**
 * ┌──────────────────────────────────────────────────────────────────────────────┐
 * │  BOQFLOW — Unified Initial Offer Export Engine (Multi-Budget & Value Eng.)  │
 * └──────────────────────────────────────────────────────────────────────────────┘
 * Shared by BOTH MultiBudgetModal and ValueEngineeredModal for all 6 exports:
 *   1. Offer PDF            (Landscape Side-by-Side Comparison + 3-Tier Matrix)
 *   2. Offer Excel          (Styled ExcelJS + Exact Image Centering + Formulas)
 *   3. Presentation PPTX    (16:9 Side-by-Side Comparison Slides, Zero Overflow)
 *   4. Presentation PDF     (A4 Landscape Side-by-Side Cards, Zero Overlap)
 *   5. MAS PDF              (Formal Consultant Material Approval Sheet w/ Spec Diff)
 *   6. RFQ by Brand         (Factory-Ready Per-Brand Excel Pack / ZIP)
 */

import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { fixArabic, hasArabic, loadArabicFont } from './arabicPdfUtils.js';
import { getFullUrl, loadExportImageData, extractImageUrl } from './urlUtils.js';
import { getBrandColors, fixHex } from './themeConfig.js';
import {
    recategorizeBoqRows,
    resolveSectionDividerMeta,
    drawPdfCategoryDividerPage,
    addPptxCategoryDividerSlide
} from './boqGroupingUtils.js';
import { summarizeSetOption, hasSingleAlternative } from './furnitureSetUtils.js';
import { formatFinishSummary } from './officialBrandFinishes.js';
import { exportRfqByBrandFromTierRows } from './rfqExportUtils.js';

// ─────────────────────────────────────────────────────────────────────────────
// Shared Helpers
// ─────────────────────────────────────────────────────────────────────────────

const SLATE_TEXT = [30, 41, 59];
const MUTED_TEXT = [100, 116, 139];
const SOFT_BG = [248, 250, 252];
const BORDER_COL = [203, 213, 225];
const WHITE = [255, 255, 255];

const TIER_STYLES = {
    budgetary: { label: 'Budgetary', hex: '059669', rgb: [5, 150, 105], tintHex: 'ECFDF5', tintRgb: [236, 253, 245] },
    mid: { label: 'Mid-Range', hex: '2563EB', rgb: [37, 99, 235], tintHex: 'EFF6FF', tintRgb: [239, 246, 255] },
    high: { label: 'High-End', hex: '7C3AED', rgb: [124, 58, 237], tintHex: 'F5F3FF', tintRgb: [245, 243, 255] }
};

export function sanitizeFileSlug(str = '', fallback = 'Offer') {
    const clean = String(str || '')
        .replace(/[^a-zA-Z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 42);
    return clean || fallback;
}

export function calcFitSize(imgW, imgH, maxW, maxH) {
    if (!imgW || !imgH || imgW <= 0 || imgH <= 0) {
        return { w: Math.min(maxW, maxH), h: Math.min(maxW, maxH) };
    }
    const ratio = Math.min(maxW / imgW, maxH / imgH);
    return { w: imgW * ratio, h: imgH * ratio };
}

function parseNum(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
    const cleaned = String(v ?? '').replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
    return cleaned ? parseFloat(cleaned[0]) : 0;
}

function formatMoney(v, decimals = 2) {
    const num = Number.isFinite(v) ? v : parseNum(v);
    return num.toLocaleString('en-US', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals
    });
}

function formatQty(v) {
    const num = parseNum(v);
    if (!Number.isFinite(num)) return '0';
    return Number.isInteger(num) ? String(num) : num.toFixed(2).replace(/\.?0+$/, '');
}

function isSkippableRow(row) {
    if (!row || row.isTotalRow || row.isSubheaderRow) return true;
    const desc = String(row.description || '').trim();
    const bDesc = String(row.brandDesc || '').trim();
    const brand = String(row.selectedBrand || '').trim();
    const model = String(row.selectedModel || '').trim();
    if (!desc && !bDesc && !brand && !model) return true;
    // Skip pure column-header rows with no qty/unit/brand/model
    const hasData = String(row.qty || '').trim() || String(row.unit || '').trim() || brand || model || bDesc;
    if (!hasData && /^(item|description|desc|quantity|qty|unit|uom|rate|price|total|amount|s\.?n\.?|sr\.?no|subtotal|grand total)$/i.test(desc)) {
        return true;
    }
    return false;
}

function resolveBrandMeta(brandName, allBrands = []) {
    if (!brandName || !Array.isArray(allBrands)) return null;
    const target = String(brandName).trim().toLowerCase();
    return allBrands.find(b => b?.name && String(b.name).trim().toLowerCase() === target) || null;
}

function buildFinishText(itemObj, fallbackRow, getFinishes) {
    let list = Array.isArray(itemObj?.finishes) && itemObj.finishes.length > 0 ? itemObj.finishes : null;
    if (!list && typeof getFinishes === 'function') {
        try {
            const resolved = getFinishes(itemObj, fallbackRow);
            if (Array.isArray(resolved) && resolved.length > 0) list = resolved;
        } catch { /* ignore */ }
    }
    if (list && list.length > 0) {
        return formatFinishSummary(list);
    }
    return String(itemObj?.finishSummary || '').trim();
}

function buildProposedSpecBlock(entry, { includeFinishes = true, includeCategory = true } = {}) {
    const lines = [];
    const headerParts = [entry.brandName, entry.brandModel].filter(Boolean);
    if (headerParts.length > 0) {
        lines.push(headerParts.join(' — '));
    }
    if (includeCategory && entry.categoryPath) {
        lines.push(`[${entry.categoryPath}]`);
    }
    if (entry.brandDesc) {
        lines.push(entry.brandDesc);
    } else if (!entry.originalDesc && entry.label) {
        lines.push(entry.label);
    }
    if (includeFinishes && entry.finishSummary) {
        lines.push(`Finishes: ${entry.finishSummary}`);
    }
    return lines.join('\n').trim() || 'Pending Brand Selection';
}

function buildPdfTextHelper(doc, arabicLoaded) {
    const process = (t) => {
        const s = String(t ?? '');
        if (!s) return '';
        return hasArabic(s) ? fixArabic(s) : s;
    };
    const setFontFor = (text, style = 'normal') => {
        if (arabicLoaded && hasArabic(String(text || ''))) {
            doc.setFont('Almarai', style === 'bold' ? 'bold' : 'normal');
        } else {
            doc.setFont('helvetica', style);
        }
    };
    const splitAndCap = (text, maxWidth, maxLines) => {
        const raw = String(text ?? '').trim();
        if (!raw) return [];
        setFontFor(raw, 'normal');
        const processed = process(raw);
        const lines = doc.splitTextToSize(processed, maxWidth);
        if (maxLines && lines.length > maxLines) {
            const clipped = lines.slice(0, maxLines);
            const last = String(clipped[maxLines - 1] || '');
            clipped[maxLines - 1] = last.length > 3 ? `${last.slice(0, -3).trimEnd()}...` : `${last}...`;
            return clipped;
        }
        return lines;
    };
    return { process, setFontFor, splitAndCap };
}

function buildBrandPalette(company = {}) {
    const c = getBrandColors(company.accentColor, company.secondaryColor);
    return {
        primaryHex: c.primary,
        accentHex: c.accent,
        primaryRgb: c.primaryRgb,
        accentRgb: c.accentRgb,
        textRgb: SLATE_TEXT,
        lightTextRgb: MUTED_TEXT,
        lightBgRgb: SOFT_BG,
        borderRgb: BORDER_COL,
        // Compatibility shape for drawPdfCategoryDividerPage / addPptxCategoryDividerSlide
        pdfDividerColors: {
            primary: c.primaryRgb,
            accent: c.accentRgb,
            text: SLATE_TEXT,
            lightText: MUTED_TEXT,
            lightBg: SOFT_BG
        },
        pptxDividerColors: {
            primary: c.primary,
            accent: c.accent,
            text: '1E293B',
            lightText: '64748B',
            lightBg: 'F8FAFC'
        }
    };
}

function resolveProjectMeta(project = {}, company = {}, fallbackTitle = 'Commercial Proposal') {
    const todayStr = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    return {
        projectName: String(project?.projectName || '').trim() || fallbackTitle,
        projectNumber: String(project?.projectNumber || '').trim() || `BOQ-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}`,
        clientName: String(project?.clientName || '').trim() || 'Valued Client',
        clientLogo: String(project?.clientLogo || '').trim(),
        location: String(project?.locationZone || project?.projectLocation || '').trim() || '—',
        contractor: String(project?.contractor || '').trim() || String(company?.companyName || '').trim() || '—',
        consultant: String(project?.consultant || '').trim() || '—',
        revision: String(project?.revision || '').trim() || 'Rev 0',
        masReference: String(project?.masReference || '').trim() || 'MAS-001',
        issueDate: String(project?.issueDate || '').trim() || todayStr,
        originatorName: String(project?.originatorName || '').trim(),
        clientRepName: String(project?.clientRepName || '').trim(),
        vatPercent: parseNum(project?.vatPercent)
    };
}

function resolveCompanyLogos(company = {}) {
    const lightBgLogo = company?.logoOriginal || company?.logoBlue || company?.logoWhite || company?.logo?.base64 || '';
    const darkBgLogo = company?.logoWhite || company?.logoOriginal || company?.logoBlue || company?.logo?.whiteLogo || company?.logo?.base64 || '';
    return { lightBgLogo, darkBgLogo };
}

function resolveCurrencyAndVat(costingFactors = {}, project = {}) {
    const currency = String(costingFactors?.toCurrency || costingFactors?.currency || 'AED').trim() || 'AED';
    const vatRaw = costingFactors?.vat !== undefined && costingFactors?.vat !== null && costingFactors?.vat !== ''
        ? parseNum(costingFactors.vat)
        : (project?.vatPercent !== undefined && project?.vatPercent !== '' ? parseNum(project.vatPercent) : 5);
    return {
        currency,
        vatPercent: Number.isFinite(vatRaw) ? Math.max(0, vatRaw) : 5
    };
}

/**
 * Normalizes modal rows (from MultiBudgetModal or ValueEngineeredModal) into a
 * structured list of export entries with Original vs Brand comparison metadata,
 * Furniture Set expansion, optional alternatives, section grouping, and totals.
 */
export function prepareInitialExportModel({
    rows = [],
    allBrands = [],
    recategorizeMode = 'original',
    setExportMode = 'lump_sum',
    exportSetOptions = false,
    isConsolidated = false,
    includeComparison = true,
    costingFactors = {},
    project = {},
    getFinishes = null
} = {}) {
    let working = (Array.isArray(rows) ? rows : []).filter(r => !isSkippableRow(r));

    if (isConsolidated && recategorizeMode === 'item') {
        const map = {};
        working.forEach(r => {
            const scopeVal = String(r.scope || 'Furniture').trim().toLowerCase();
            const key = `${String(r.brandDesc || r.description || 'N/A').trim().toLowerCase()}::${scopeVal}`;
            if (!map[key]) {
                map[key] = { ...r, qty: 0, location: 'Consolidated' };
            }
            map[key].qty = parseNum(map[key].qty) + parseNum(r.qty);
            map[key].amount = (parseNum(map[key].qty) * parseNum(map[key].rate)).toFixed(2);
        });
        working = Object.values(map);
    }

    const grouped = recategorizeBoqRows(working, recategorizeMode);
    const entries = [];

    grouped.forEach((row, idx) => {
        const parentSn = String(row.sn || idx + 1);
        const qtyNum = parseNum(row.qty);
        const rateNum = parseNum(row.rate);
        const manualAmt = parseNum(row.amount);
        const amountNum = (rateNum > 0 && qtyNum > 0) ? (qtyNum * rateNum) : (manualAmt > 0 ? manualAmt : 0);

        const isSetRow = Boolean(row.setType && row.setType !== 'single' && Array.isArray(row.setItems) && row.setItems.length > 0);
        const refImg = extractImageUrl(row.imageRef) || (Array.isArray(row.imageRefs) ? extractImageUrl(row.imageRefs[0]) : '');
        const brandImg = (isSetRow && Array.isArray(row.brandImages) && extractImageUrl(row.brandImages[0]))
            || extractImageUrl(row.brandImage)
            || '';
        const brandMeta = resolveBrandMeta(row.selectedBrand, allBrands);
        const brandLogo = extractImageUrl(row.brandLogo) || extractImageUrl(brandMeta?.logo || brandMeta?.imageUrl);
        const catPath = [row.selectedMainCat, row.selectedSubCat].filter(Boolean).join(' › ');
        const finishSummary = buildFinishText(row, null, getFinishes);

        const parentEntry = {
            kind: 'item',
            sn: parentSn,
            code: String(row.code || '').trim(),
            location: String(row.location || '').trim(),
            scope: String(row.scope || '').trim(),
            refImage: refImg,
            originalDesc: String(row.description || '').trim(),
            brandName: String(row.selectedBrand || '').trim(),
            brandLogo,
            brandModel: String(row.selectedModel || '').trim(),
            brandModelUrl: String(row.selectedModelUrl || '').trim(),
            categoryPath: catPath,
            brandImage: brandImg,
            brandDesc: String(row.brandDesc || '').trim(),
            finishSummary,
            origin: String(row.origin || brandMeta?.origin || '').trim() || 'As per Manufacturer',
            warranty: String(row.warranty || '').trim() || '5 Years Standard Commercial Warranty',
            leadTime: String(row.leadTime || '').trim() || '6–8 Weeks (Subject to Confirmation)',
            qty: qtyNum,
            unit: String(row.unit || 'Nos').trim() || 'Nos',
            rate: rateNum,
            amount: amountNum,
            isSetRow,
            setItemsCount: isSetRow ? row.setItems.length : 0,
            sectionLabel: String(row.sectionLabel || '').trim(),
            sectionCategory: String(row.sectionCategory || '').trim(),
            sectionSubheader: String(row.sectionSubheader || '').trim(),
            submissionTitle: String(row.submissionTitle || '').trim(),
            rawRow: row
        };
        entries.push(parentEntry);

        // Furniture Set sub-components when user chooses "Set line + components (12.1, 12.2...)"
        if (isSetRow && setExportMode === 'include_sub_items') {
            row.setItems.forEach((sub, sIdx) => {
                if (!sub) return;
                const subBrandMeta = resolveBrandMeta(sub.selectedBrand || row.selectedBrand, allBrands);
                const subLogo = extractImageUrl(sub.brandLogo) || extractImageUrl(subBrandMeta?.logo || subBrandMeta?.imageUrl) || brandLogo;
                const subFinish = buildFinishText(sub, row, getFinishes);
                const subOrig = String(sub.description || sub.label || '').trim();
                const subBrandDesc = String(sub.brandDesc || '').trim();
                entries.push({
                    kind: 'subitem',
                    isSetSubItem: true,
                    sn: `${parentSn}.${sIdx + 1}`,
                    code: String(sub.code || row.code || '').trim(),
                    location: parentEntry.location,
                    scope: parentEntry.scope,
                    refImage: '',
                    originalDesc: subOrig ? `↳ ${subOrig}` : `↳ Set Component ${sIdx + 1}`,
                    brandName: String(sub.selectedBrand || row.selectedBrand || '').trim(),
                    brandLogo: subLogo,
                    brandModel: String(sub.selectedModel || '').trim(),
                    categoryPath: [sub.selectedMainCat, sub.selectedSubCat].filter(Boolean).join(' › '),
                    brandImage: extractImageUrl(sub.brandImage),
                    brandDesc: subBrandDesc || subOrig,
                    finishSummary: subFinish,
                    origin: String(subBrandMeta?.origin || parentEntry.origin || '').trim(),
                    warranty: parentEntry.warranty,
                    leadTime: parentEntry.leadTime,
                    qty: parseNum(sub.qty) || 1,
                    unit: String(sub.unit || 'Nos').trim() || 'Nos',
                    rate: parseNum(sub.rate),
                    amount: 0,
                    amountLabel: 'Included',
                    sectionLabel: parentEntry.sectionLabel,
                    sectionCategory: parentEntry.sectionCategory,
                    sectionSubheader: parentEntry.sectionSubheader,
                    submissionTitle: parentEntry.submissionTitle,
                    rawRow: sub
                });
            });
        }

        // Optional inactive alternative (Set option or Single alternative) — excluded from totals
        if (exportSetOptions) {
            const optionSummary = !isSetRow && row.setOption ? summarizeSetOption(row.setOption, row.qty) : null;
            if (optionSummary && optionSummary.matchedCount > 0) {
                const optionLines = row.setOption.items.map(it =>
                    `• ${it.qty || 1} ${it.unit || 'Nos'} × ${[it.selectedBrand, it.selectedModel].filter(Boolean).join(' — ') || it.label}`
                );
                entries.push({
                    kind: 'option',
                    isOptionRow: true,
                    sn: `${parentSn} (Opt)`,
                    location: parentEntry.location,
                    scope: parentEntry.scope,
                    refImage: '',
                    originalDesc: `Alternative Set Option for Item ${parentSn}`,
                    brandName: optionSummary.brands.join(' / '),
                    brandLogo: '',
                    brandModel: optionSummary.models.join(' + '),
                    categoryPath: `${optionSummary.typeLabel} (${optionSummary.itemCount} items)`,
                    brandImage: extractImageUrl(optionSummary.images?.[0]),
                    brandDesc: [optionSummary.label, ...optionLines].filter(Boolean).join('\n'),
                    finishSummary: '',
                    origin: 'As per Manufacturer',
                    warranty: parentEntry.warranty,
                    leadTime: parentEntry.leadTime,
                    qty: qtyNum || 1,
                    unit: 'Set',
                    rate: optionSummary.hasPrice ? optionSummary.ratePerSet : 0,
                    amount: 0,
                    amountLabel: 'Optional',
                    sectionLabel: parentEntry.sectionLabel,
                    sectionCategory: parentEntry.sectionCategory,
                    sectionSubheader: parentEntry.sectionSubheader,
                    submissionTitle: parentEntry.submissionTitle
                });
            } else if (isSetRow && hasSingleAlternative(row)) {
                const alt = row.singleAlt;
                entries.push({
                    kind: 'option',
                    isOptionRow: true,
                    sn: `${parentSn} (Opt)`,
                    location: parentEntry.location,
                    scope: parentEntry.scope,
                    refImage: '',
                    originalDesc: `Alternative Single Item for Item ${parentSn}`,
                    brandName: String(alt.selectedBrand || '').trim(),
                    brandLogo: '',
                    brandModel: String(alt.selectedModel || '').trim(),
                    categoryPath: [alt.selectedMainCat, alt.selectedSubCat].filter(Boolean).join(' › '),
                    brandImage: extractImageUrl(alt.brandImage),
                    brandDesc: String(alt.brandDesc || [alt.selectedBrand, alt.selectedModel].filter(Boolean).join(' — ')).trim(),
                    finishSummary: '',
                    origin: 'As per Manufacturer',
                    warranty: parentEntry.warranty,
                    leadTime: parentEntry.leadTime,
                    qty: qtyNum || 1,
                    unit: parentEntry.unit,
                    rate: parseNum(alt.rate),
                    amount: 0,
                    amountLabel: 'Optional',
                    sectionLabel: parentEntry.sectionLabel,
                    sectionCategory: parentEntry.sectionCategory,
                    sectionSubheader: parentEntry.sectionSubheader,
                    submissionTitle: parentEntry.submissionTitle
                });
            }
        }
    });

    const primaryItems = entries.filter(e => e.kind === 'item');
    const subtotal = primaryItems.reduce((sum, e) => sum + (Number.isFinite(e.amount) ? e.amount : 0), 0);
    const { currency, vatPercent } = resolveCurrencyAndVat(costingFactors, project);
    const vatAmount = subtotal * (vatPercent / 100);
    const grandTotal = subtotal + vatAmount;

    const hasOriginalText = entries.some(e => Boolean(e.originalDesc));
    const hasRefImages = entries.some(e => Boolean(e.refImage));
    const hasLocation = entries.some(e => Boolean(e.location) && !/^general\s*area$/i.test(e.location));
    const hasScope = entries.some(e => Boolean(e.scope));
    const showComparison = includeComparison !== false && (hasOriginalText || hasRefImages);

    return {
        entries,
        primaryItems,
        subtotal,
        vatPercent,
        vatAmount,
        grandTotal,
        currency,
        hasOriginalText,
        hasRefImages,
        hasLocation,
        hasScope,
        showComparison,
        recategorizeMode
    };
}

/**
 * Aligns Budgetary / Mid-Range / High-End tiers into a 3-Tier Comparison Matrix
 * when exporting directly from Multi-Budget's Comparison View tab.
 */
export function buildMultiTierComparisonModel(tierData = {}, {
    allBrands = [],
    recategorizeMode = 'original',
    costingFactors = {},
    project = {}
} = {}) {
    const tiers = ['budgetary', 'mid', 'high'];
    const rawByTier = {
        budgetary: (tierData?.budgetary?.rows || []).filter(r => !isSkippableRow(r)),
        mid: (tierData?.mid?.rows || []).filter(r => !isSkippableRow(r)),
        high: (tierData?.high?.rows || []).filter(r => !isSkippableRow(r))
    };

    const baseRaw = rawByTier.mid.length > 0
        ? rawByTier.mid
        : (rawByTier.budgetary.length > 0 ? rawByTier.budgetary : rawByTier.high);

    const groupedBase = recategorizeBoqRows(baseRaw, recategorizeMode);
    const indexById = {};
    tiers.forEach(t => {
        const m = new Map();
        rawByTier[t].forEach((r, idx) => {
            if (r?.id !== undefined && r?.id !== null) m.set(String(r.id), r);
            m.set(`__idx_${idx}`, r);
        });
        indexById[t] = m;
    });

    const totals = {
        budgetary: { subtotal: 0, vat: 0, grandTotal: 0 },
        mid: { subtotal: 0, vat: 0, grandTotal: 0 },
        high: { subtotal: 0, vat: 0, grandTotal: 0 }
    };

    const rows = groupedBase.map((baseRow, idx) => {
        const origIdx = baseRaw.findIndex(r => String(r.id) === String(baseRow.id));
        const lookupIdx = origIdx !== -1 ? origIdx : idx;
        const perTier = {};

        tiers.forEach(t => {
            const match = indexById[t].get(String(baseRow.id)) || indexById[t].get(`__idx_${lookupIdx}`) || null;
            if (!match) {
                perTier[t] = null;
                return;
            }
            const qty = parseNum(match.qty);
            const rate = parseNum(match.rate);
            const amt = (rate > 0 && qty > 0) ? qty * rate : parseNum(match.amount);
            totals[t].subtotal += amt;
            const bMeta = resolveBrandMeta(match.selectedBrand, allBrands);
            perTier[t] = {
                brandName: String(match.selectedBrand || '').trim(),
                brandLogo: extractImageUrl(match.brandLogo) || extractImageUrl(bMeta?.logo || bMeta?.imageUrl),
                brandModel: String(match.selectedModel || '').trim(),
                brandImage: extractImageUrl(match.brandImage) || (Array.isArray(match.brandImages) ? extractImageUrl(match.brandImages[0]) : ''),
                brandDesc: String(match.brandDesc || '').trim(),
                categoryPath: [match.selectedMainCat, match.selectedSubCat].filter(Boolean).join(' › '),
                qty,
                unit: String(match.unit || 'Nos').trim() || 'Nos',
                rate,
                amount: amt
            };
        });

        return {
            sn: String(baseRow.sn || idx + 1),
            location: String(baseRow.location || '').trim(),
            scope: String(baseRow.scope || '').trim(),
            refImage: extractImageUrl(baseRow.imageRef) || (Array.isArray(baseRow.imageRefs) ? extractImageUrl(baseRow.imageRefs[0]) : ''),
            originalDesc: String(baseRow.description || '').trim(),
            qty: parseNum(baseRow.qty),
            unit: String(baseRow.unit || 'Nos').trim() || 'Nos',
            sectionLabel: String(baseRow.sectionLabel || '').trim(),
            sectionCategory: String(baseRow.sectionCategory || '').trim(),
            sectionSubheader: String(baseRow.sectionSubheader || '').trim(),
            tiers: perTier
        };
    });

    const { currency, vatPercent } = resolveCurrencyAndVat(costingFactors, project);
    tiers.forEach(t => {
        totals[t].vat = totals[t].subtotal * (vatPercent / 100);
        totals[t].grandTotal = totals[t].subtotal + totals[t].vat;
    });

    return {
        rows,
        totals,
        currency,
        vatPercent,
        hasRefImages: rows.some(r => Boolean(r.refImage)),
        recategorizeMode
    };
}

/**
 * Loads all unique image URLs needed for an export in bounded parallel batches.
 */
async function preloadImagesBatch(urls = [], { maxWidth = 520, format = 'image/jpeg', quality = 0.85, concurrency = 6 } = {}, cache = new Map()) {
    const unique = Array.from(new Set(urls.filter(Boolean)));
    const results = new Map();
    for (let i = 0; i < unique.length; i += concurrency) {
        const chunk = unique.slice(i, i + concurrency);
        const loaded = await Promise.all(
            chunk.map(u => loadExportImageData(getFullUrl(u), { maxWidth, format, quality }, cache).catch(() => null))
        );
        chunk.forEach((u, idx) => {
            if (loaded[idx]) results.set(u, loaded[idx]);
        });
    }
    return results;
}

async function loadBrandAndClientLogos(company = {}, project = {}, cache = new Map()) {
    const { lightBgLogo, darkBgLogo } = resolveCompanyLogos(company);
    const clientLogoUrl = String(project?.clientLogo || '').trim();
    const [lightLogoData, darkLogoData, clientLogoData] = await Promise.all([
        lightBgLogo ? loadExportImageData(lightBgLogo, { format: 'image/png', maxWidth: 420 }, cache).catch(() => null) : null,
        darkBgLogo ? loadExportImageData(darkBgLogo, { format: 'image/png', maxWidth: 420 }, cache).catch(() => null) : null,
        clientLogoUrl ? loadExportImageData(clientLogoUrl, { format: 'image/png', maxWidth: 420 }, cache).catch(() => null) : null
    ]);
    return { lightLogoData, darkLogoData, clientLogoData };
}

function getBestSingleTierRows(tierData = {}, fallbackRows = []) {
    if (Array.isArray(fallbackRows) && fallbackRows.length > 0) return fallbackRows;
    for (const k of ['mid', 'budgetary', 'high']) {
        if (Array.isArray(tierData?.[k]?.rows) && tierData[k].rows.length > 0) {
            return tierData[k].rows;
        }
    }
    return [];
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. OFFER PDF (Single-Tier / VE Comparison Offer + 3-Tier Comparison Matrix)
// ─────────────────────────────────────────────────────────────────────────────

export async function exportInitialOfferPdf({
    rows = [],
    allBrands = [],
    title = 'Commercial & Technical Offer',
    subtitle = '',
    filename = 'Offer.pdf',
    project = {},
    company = {},
    costingFactors = {},
    recategorizeMode = 'original',
    setExportMode = 'lump_sum',
    exportSetOptions = false,
    isConsolidated = false,
    includeComparison = true,
    isComparisonMatrix = false,
    tierData = null,
    getFinishes = null
} = {}) {
    if (isComparisonMatrix && tierData) {
        return exportThreeTierComparisonPdf({
            tierData, allBrands, title, filename, project, company, costingFactors, recategorizeMode
        });
    }

    const model = prepareInitialExportModel({
        rows, allBrands, recategorizeMode, setExportMode, exportSetOptions,
        isConsolidated, includeComparison, costingFactors, project, getFinishes
    });

    if (model.entries.length === 0) {
        alert('No items to export.');
        return { ok: false, count: 0 };
    }

    const palette = buildBrandPalette(company);
    const meta = resolveProjectMeta(project, company, title);
    const orientation = model.showComparison ? 'landscape' : 'portrait';
    const doc = new jsPDF({ orientation, unit: 'mm', format: 'a4' });
    const arabicLoaded = await loadArabicFont(doc);
    const tx = buildPdfTextHelper(doc, arabicLoaded);

    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const marginX = 10;
    const usableW = pageW - marginX * 2;

    const imgCache = new Map();
    const { darkLogoData, clientLogoData } = await loadBrandAndClientLogos(company, project, imgCache);

    const photoUrls = [];
    const logoUrls = [];
    model.entries.forEach(e => {
        if (model.showComparison && e.refImage) photoUrls.push(e.refImage);
        if (e.brandImage) photoUrls.push(e.brandImage);
        if (e.brandLogo) logoUrls.push(e.brandLogo);
    });
    const [photoMap, brandLogoMap] = await Promise.all([
        preloadImagesBatch(photoUrls, { maxWidth: 420, format: 'image/jpeg', quality: 0.85 }, imgCache),
        preloadImagesBatch(logoUrls, { maxWidth: 220, format: 'image/png', quality: 0.9 }, imgCache)
    ]);

    // ── Header Banner ──
    doc.setFillColor(...palette.primaryRgb);
    doc.rect(0, 0, pageW, 24, 'F');
    doc.setFillColor(...palette.accentRgb);
    doc.rect(0, 24, pageW, 1.5, 'F');

    let leftTitleX = marginX;
    if (clientLogoData?.dataUrl) {
        try {
            const fit = calcFitSize(clientLogoData.width, clientLogoData.height, 34, 15);
            doc.setFillColor(255, 255, 255);
            doc.roundedRect(marginX, 4.5, fit.w + 3, 15.5, 1.5, 1.5, 'F');
            doc.addImage(clientLogoData.dataUrl, 'PNG', marginX + 1.5, 4.5 + (15.5 - fit.h) / 2, fit.w, fit.h);
            leftTitleX = marginX + fit.w + 8;
        } catch { /* non-fatal */ }
    }

    if (darkLogoData?.dataUrl) {
        try {
            const fit = calcFitSize(darkLogoData.width, darkLogoData.height, 42, 15);
            doc.addImage(darkLogoData.dataUrl, 'PNG', pageW - marginX - fit.w, (24 - fit.h) / 2, fit.w, fit.h);
        } catch { /* non-fatal */ }
    }

    doc.setTextColor(255, 255, 255);
    tx.setFontFor(title, 'bold');
    doc.setFontSize(13.5);
    doc.text(tx.process(title.toUpperCase()), leftTitleX, 11.5);

    const subText = subtitle || (model.showComparison
        ? 'Technical & Commercial Proposal — Original BOQ Specification vs. Selected Brand Comparison'
        : 'Commercial & Technical BOQ Proposal');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(226, 232, 240);
    doc.text(tx.process(subText), leftTitleX, 18.2);

    // ── Project Metadata Strip ──
    const metaY = 28.5;
    const metaH = 15;
    doc.setFillColor(...SOFT_BG);
    doc.setDrawColor(...BORDER_COL);
    doc.setLineWidth(0.25);
    doc.roundedRect(marginX, metaY, usableW, metaH, 1.5, 1.5, 'FD');

    const col4W = usableW / 4;
    const metaCells = [
        ['PROJECT', meta.projectName, 0, 0],
        ['CLIENT', meta.clientName, 1, 0],
        ['REF / REV', `${meta.projectNumber} · ${meta.revision}`, 2, 0],
        ['DATE / CURRENCY', `${meta.issueDate} · ${model.currency}`, 3, 0],
        ['LOCATION', meta.location, 0, 1],
        ['PREPARED BY', company?.companyName || meta.contractor || 'BOQ FLOW', 1, 1],
        ['LINE ITEMS', `${model.primaryItems.length} Main Items${model.showComparison ? ' (Side-by-Side Comparison)' : ''}`, 2, 1],
        ['GRAND TOTAL', `${model.currency} ${formatMoney(model.grandTotal)}`, 3, 1]
    ];

    metaCells.forEach(([lbl, val, cIdx, rIdx]) => {
        const cx = marginX + cIdx * col4W + 2.5;
        const cy = metaY + 4.3 + rIdx * 6.8;
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(6.2);
        doc.setTextColor(...MUTED_TEXT);
        doc.text(lbl, cx, cy);

        const isTotalCell = lbl === 'GRAND TOTAL';
        tx.setFontFor(val, isTotalCell ? 'bold' : 'normal');
        doc.setFontSize(isTotalCell ? 8 : 7.4);
        doc.setTextColor(...(isTotalCell ? palette.primaryRgb : SLATE_TEXT));
        const maxValW = col4W - 5;
        const truncated = doc.splitTextToSize(tx.process(val), maxValW)[0] || '';
        doc.text(truncated, cx, cy + 3.1);
    });

    // ── Dynamic Table Columns ──
    const showLocScope = model.showComparison && (model.hasLocation || model.hasScope);
    const showRefCol = model.showComparison && model.hasRefImages;

    const cols = [];
    cols.push({ key: 'sn', label: 'Sr.', width: 10, halign: 'center' });
    if (showLocScope) cols.push({ key: 'locScope', label: 'Loc / Scope', width: 22, halign: 'left' });
    if (showRefCol) cols.push({ key: 'refImg', label: 'Ref Img', width: 22, halign: 'center' });
    if (model.showComparison) cols.push({ key: 'origDesc', label: 'Original BOQ Specification', width: 0, halign: 'left', flex: 0.48 });
    cols.push({ key: 'brandImg', label: 'Brand Img', width: model.showComparison ? 23 : 24, halign: 'center' });
    cols.push({ key: 'brandDesc', label: model.showComparison ? 'Selected Brand & Specification' : 'Product Specification', width: 0, halign: 'left', flex: model.showComparison ? 0.52 : 1.0 });
    cols.push({ key: 'qty', label: 'Qty', width: 12, halign: 'center' });
    cols.push({ key: 'unit', label: 'Unit', width: 12, halign: 'center' });
    cols.push({ key: 'rate', label: `Rate\n(${model.currency})`, width: 19, halign: 'right' });
    cols.push({ key: 'amount', label: `Amount\n(${model.currency})`, width: 22, halign: 'right' });

    const fixedSum = cols.reduce((acc, c) => acc + c.width, 0);
    const flexPool = Math.max(40, usableW - fixedSum);
    cols.forEach(c => {
        if (c.flex) c.width = Math.floor(flexPool * c.flex * 10) / 10;
    });

    const refColIdx = cols.findIndex(c => c.key === 'refImg');
    const brandColIdx = cols.findIndex(c => c.key === 'brandImg');

    // Build table rows + visual metadata index
    const tableBody = [];
    const rowRenderMeta = [];
    let lastSection = '';

    model.entries.forEach(entry => {
        if (entry.sectionLabel && entry.sectionLabel !== lastSection) {
            lastSection = entry.sectionLabel;
            tableBody.push([{
                content: tx.process(entry.sectionLabel.toUpperCase()),
                colSpan: cols.length,
                styles: {
                    fillColor: [226, 232, 240],
                    textColor: palette.primaryRgb,
                    fontStyle: 'bold',
                    fontSize: 7.8,
                    halign: 'left',
                    cellPadding: { top: 2.2, bottom: 2.2, left: 3, right: 3 }
                }
            }]);
            rowRenderMeta.push({ isSection: true });
        }

        const proposedText = buildProposedSpecBlock(entry);
        const origText = entry.originalDesc || '—';
        const locScopeText = [entry.location, entry.scope].filter(Boolean).join('\n') || '—';
        const amountCellVal = entry.amountLabel
            ? entry.amountLabel
            : formatMoney(entry.amount);
        const rateCellVal = entry.rate > 0 ? formatMoney(entry.rate) : '0.00';

        const rowCells = cols.map(c => {
            switch (c.key) {
                case 'sn': return tx.process(entry.sn);
                case 'locScope': return tx.process(locScopeText);
                case 'refImg': return '';
                case 'origDesc': return tx.process(origText);
                case 'brandImg': return '';
                case 'brandDesc': return tx.process(proposedText);
                case 'qty': return formatQty(entry.qty);
                case 'unit': return tx.process(entry.unit);
                case 'rate': return rateCellVal;
                case 'amount': return amountCellVal;
                default: return '';
            }
        });

        tableBody.push(rowCells);
        rowRenderMeta.push({
            isSection: false,
            entry,
            refImgData: (showRefCol && entry.refImage) ? (photoMap.get(entry.refImage) || null) : null,
            brandImgData: entry.brandImage ? (photoMap.get(entry.brandImage) || null) : null,
            brandLogoData: entry.brandLogo ? (brandLogoMap.get(entry.brandLogo) || null) : null
        });
    });

    const columnStyles = {};
    cols.forEach((c, idx) => {
        columnStyles[idx] = {
            cellWidth: c.width,
            halign: c.halign,
            valign: 'middle'
        };
    });

    autoTable(doc, {
        startY: metaY + metaH + 4,
        margin: { left: marginX, right: marginX, top: 14, bottom: 16 },
        head: [cols.map(c => c.label)],
        body: tableBody,
        theme: 'grid',
        styles: {
            font: arabicLoaded ? 'Almarai' : 'helvetica',
            fontSize: model.showComparison ? 7.3 : 7.8,
            textColor: SLATE_TEXT,
            lineColor: BORDER_COL,
            lineWidth: 0.2,
            cellPadding: { top: 2.2, bottom: 2.2, left: 2.2, right: 2.2 },
            overflow: 'linebreak',
            valign: 'middle'
        },
        headStyles: {
            fillColor: palette.primaryRgb,
            textColor: WHITE,
            fontStyle: 'bold',
            fontSize: 7.4,
            halign: 'center',
            valign: 'middle',
            minCellHeight: 8.5
        },
        columnStyles,
        didParseCell: (data) => {
            if (data.section !== 'body') return;
            const metaInfo = rowRenderMeta[data.row.index];
            if (!metaInfo || metaInfo.isSection) return;
            const { entry, refImgData, brandImgData } = metaInfo;

            if (refImgData || brandImgData) {
                data.cell.styles.minCellHeight = 20;
            } else {
                data.cell.styles.minCellHeight = 10;
            }

            if (entry.isOptionRow) {
                data.cell.styles.fillColor = [255, 251, 235];
                data.cell.styles.textColor = [146, 64, 14];
                if (!arabicLoaded) data.cell.styles.fontStyle = 'italic';
            } else if (entry.isSetSubItem) {
                data.cell.styles.fillColor = [248, 250, 252];
                data.cell.styles.textColor = [71, 85, 105];
            } else if (data.row.index % 2 === 1) {
                data.cell.styles.fillColor = [250, 251, 253];
            }

            const colKey = cols[data.column.index]?.key;
            if (colKey === 'amount' && !entry.isOptionRow && !entry.isSetSubItem) {
                data.cell.styles.fontStyle = 'bold';
                data.cell.styles.textColor = palette.primaryRgb;
            }
        },
        didDrawCell: (data) => {
            if (data.section !== 'body') return;
            const metaInfo = rowRenderMeta[data.row.index];
            if (!metaInfo || metaInfo.isSection) return;

            const drawCenteredImg = (imgData, pad = 1.6) => {
                if (!imgData?.dataUrl) return;
                const availW = Math.max(4, data.cell.width - pad * 2);
                const availH = Math.max(4, data.cell.height - pad * 2);
                const fit = calcFitSize(imgData.width, imgData.height, availW, availH);
                const x = data.cell.x + (data.cell.width - fit.w) / 2;
                const y = data.cell.y + (data.cell.height - fit.h) / 2;
                try {
                    doc.addImage(imgData.dataUrl, 'JPEG', x, y, fit.w, fit.h);
                } catch { /* non-fatal */ }
            };

            if (data.column.index === refColIdx) {
                if (metaInfo.refImgData) {
                    drawCenteredImg(metaInfo.refImgData, 1.5);
                } else {
                    doc.setFont('helvetica', 'normal');
                    doc.setFontSize(6.2);
                    doc.setTextColor(180, 188, 200);
                    doc.text('—', data.cell.x + data.cell.width / 2, data.cell.y + data.cell.height / 2 + 1, { align: 'center' });
                }
            }

            if (data.column.index === brandColIdx) {
                if (metaInfo.brandImgData) {
                    drawCenteredImg(metaInfo.brandImgData, 1.5);
                    if (metaInfo.brandLogoData?.dataUrl) {
                        try {
                            const lFit = calcFitSize(metaInfo.brandLogoData.width, metaInfo.brandLogoData.height, 8.5, 4.2);
                            const lx = data.cell.x + data.cell.width - lFit.w - 1.2;
                            const ly = data.cell.y + 1.0;
                            doc.setFillColor(255, 255, 255);
                            doc.roundedRect(lx - 0.5, ly - 0.3, lFit.w + 1, lFit.h + 0.6, 0.5, 0.5, 'F');
                            doc.addImage(metaInfo.brandLogoData.dataUrl, 'PNG', lx, ly, lFit.w, lFit.h);
                        } catch { /* non-fatal */ }
                    }
                } else if (metaInfo.brandLogoData?.dataUrl) {
                    try {
                        const lFit = calcFitSize(metaInfo.brandLogoData.width, metaInfo.brandLogoData.height, data.cell.width - 4, 9);
                        doc.addImage(metaInfo.brandLogoData.dataUrl, 'PNG', data.cell.x + (data.cell.width - lFit.w) / 2, data.cell.y + (data.cell.height - lFit.h) / 2, lFit.w, lFit.h);
                    } catch { /* non-fatal */ }
                } else {
                    doc.setFont('helvetica', 'normal');
                    doc.setFontSize(6.2);
                    doc.setTextColor(180, 188, 200);
                    doc.text('—', data.cell.x + data.cell.width / 2, data.cell.y + data.cell.height / 2 + 1, { align: 'center' });
                }
            }
        }
    });

    // ── Financial Summary Box + Signatures ──
    let finalY = (doc.lastAutoTable?.finalY || 60) + 6;
    if (finalY + 42 > pageH - 14) {
        doc.addPage();
        finalY = 18;
    }

    const summaryW = 86;
    const summaryX = pageW - marginX - summaryW;

    // Left notes box
    const notesW = usableW - summaryW - 6;
    doc.setFillColor(...SOFT_BG);
    doc.setDrawColor(...BORDER_COL);
    doc.setLineWidth(0.25);
    doc.roundedRect(marginX, finalY, notesW, 28, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(...palette.primaryRgb);
    doc.text('COMMERCIAL NOTES & COMPLIANCE', marginX + 3, finalY + 5.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(...MUTED_TEXT);
    const noteLines = [
        '• Proposed brand models & official finishes are matched to original BOQ design intent.',
        '• Set sub-items marked "Included" and alternatives marked "Optional" are excluded from totals.',
        `• Prices are in ${model.currency}; delivery, warranty, and final finishes subject to MAS approval.`
    ];
    noteLines.forEach((nl, i) => doc.text(nl, marginX + 3, finalY + 11.2 + i * 5));

    // Right totals box
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(...palette.primaryRgb);
    doc.setLineWidth(0.35);
    doc.roundedRect(summaryX, finalY, summaryW, 28, 1.5, 1.5, 'FD');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(...SLATE_TEXT);
    doc.text('Subtotal:', summaryX + 4, finalY + 7);
    doc.text(`${model.currency} ${formatMoney(model.subtotal)}`, summaryX + summaryW - 4, finalY + 7, { align: 'right' });

    doc.text(`VAT (${model.vatPercent}%):`, summaryX + 4, finalY + 13.5);
    doc.text(`${model.currency} ${formatMoney(model.vatAmount)}`, summaryX + summaryW - 4, finalY + 13.5, { align: 'right' });

    doc.setFillColor(...palette.primaryRgb);
    doc.rect(summaryX, finalY + 18, summaryW, 10, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(255, 255, 255);
    doc.text('GRAND TOTAL:', summaryX + 4, finalY + 24.4);
    doc.text(`${model.currency} ${formatMoney(model.grandTotal)}`, summaryX + summaryW - 4, finalY + 24.4, { align: 'right' });

    // Corporate Footer on every page
    const totalPages = doc.internal.getNumberOfPages();
    const footRight = company?.website || company?.companyName || 'BOQ FLOW';
    for (let p = 1; p <= totalPages; p++) {
        doc.setPage(p);
        doc.setFillColor(...SOFT_BG);
        doc.rect(0, pageH - 10, pageW, 10, 'F');
        doc.setDrawColor(...BORDER_COL);
        doc.setLineWidth(0.2);
        doc.line(0, pageH - 10, pageW, pageH - 10);

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7);
        doc.setTextColor(...MUTED_TEXT);
        tx.setFontFor(meta.projectName, 'normal');
        doc.text(tx.process(`${meta.projectName} · ${meta.projectNumber} (${meta.revision})`), marginX, pageH - 3.8);
        tx.setFontFor(footRight, 'normal');
        doc.text(`${tx.process(footRight)}  |  Page ${p} of ${totalPages}`, pageW - marginX, pageH - 3.8, { align: 'right' });
    }

    doc.save(filename);
    return { ok: true, count: model.primaryItems.length, filename };
}

/**
 * 3-Tier Comparison PDF exported directly from Multi-Budget's Comparison View.
 */
async function exportThreeTierComparisonPdf({
    tierData, allBrands, title, filename, project, company, costingFactors, recategorizeMode
}) {
    const matrix = buildMultiTierComparisonModel(tierData, { allBrands, recategorizeMode, costingFactors, project });
    if (matrix.rows.length === 0) {
        alert('No tier data available to compare.');
        return { ok: false, count: 0 };
    }

    const palette = buildBrandPalette(company);
    const meta = resolveProjectMeta(project, company, title || '3-Tier Multi-Budget Comparison');
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const arabicLoaded = await loadArabicFont(doc);
    const tx = buildPdfTextHelper(doc, arabicLoaded);
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const marginX = 10;
    const usableW = pageW - marginX * 2;

    const imgCache = new Map();
    const { darkLogoData } = await loadBrandAndClientLogos(company, project, imgCache);

    // Header banner
    doc.setFillColor(...palette.primaryRgb);
    doc.rect(0, 0, pageW, 24, 'F');
    doc.setFillColor(...palette.accentRgb);
    doc.rect(0, 24, pageW, 1.5, 'F');
    if (darkLogoData?.dataUrl) {
        try {
            const fit = calcFitSize(darkLogoData.width, darkLogoData.height, 40, 15);
            doc.addImage(darkLogoData.dataUrl, 'PNG', pageW - marginX - fit.w, (24 - fit.h) / 2, fit.w, fit.h);
        } catch { /* ignore */ }
    }
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13.5);
    doc.text(tx.process('MULTI-BUDGET 3-TIER COMPARISON MATRIX'), marginX, 11.5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(226, 232, 240);
    doc.text(tx.process(`${meta.projectName}  |  Client: ${meta.clientName}  |  Ref: ${meta.projectNumber} (${meta.revision})  |  Currency: ${matrix.currency}`), marginX, 18.2);

    const body = [];
    let lastSection = '';
    matrix.rows.forEach(r => {
        if (r.sectionLabel && r.sectionLabel !== lastSection) {
            lastSection = r.sectionLabel;
            body.push([{
                content: tx.process(r.sectionLabel.toUpperCase()),
                colSpan: 6,
                styles: { fillColor: [226, 232, 240], textColor: palette.primaryRgb, fontStyle: 'bold', fontSize: 7.8 }
            }]);
        }
        const fmtTier = (t) => {
            if (!t) return '—';
            const head = [t.brandName, t.brandModel].filter(Boolean).join(' — ');
            const desc = t.brandDesc ? t.brandDesc.slice(0, 120) + (t.brandDesc.length > 120 ? '...' : '') : '';
            const price = `Rate: ${formatMoney(t.rate)} | Total: ${formatMoney(t.amount)}`;
            return tx.process([head || 'Unmatched', desc, price].filter(Boolean).join('\n'));
        };
        body.push([
            tx.process(r.sn),
            tx.process(r.originalDesc || '—'),
            `${formatQty(r.qty)} ${r.unit}`,
            fmtTier(r.tiers.budgetary),
            fmtTier(r.tiers.mid),
            fmtTier(r.tiers.high)
        ]);
    });

    autoTable(doc, {
        startY: 30,
        margin: { left: marginX, right: marginX, bottom: 16 },
        head: [[
            'Sr.',
            'Original BOQ Specification',
            'Qty',
            `Budgetary (${matrix.currency})`,
            `Mid-Range (${matrix.currency})`,
            `High-End (${matrix.currency})`
        ]],
        body,
        theme: 'grid',
        styles: {
            font: arabicLoaded ? 'Almarai' : 'helvetica',
            fontSize: 7.2,
            textColor: SLATE_TEXT,
            lineColor: BORDER_COL,
            lineWidth: 0.2,
            cellPadding: 2.2,
            valign: 'top'
        },
        headStyles: { fillColor: palette.primaryRgb, textColor: WHITE, fontStyle: 'bold', fontSize: 7.6, halign: 'center' },
        columnStyles: {
            0: { cellWidth: 11, halign: 'center' },
            1: { cellWidth: 68 },
            2: { cellWidth: 17, halign: 'center' },
            3: { cellWidth: 60 },
            4: { cellWidth: 60 },
            5: { cellWidth: usableW - 216 }
        }
    });

    // Executive 3-Tier Totals table
    let y = (doc.lastAutoTable?.finalY || 60) + 6;
    if (y + 36 > pageH - 14) { doc.addPage(); y = 18; }
    const bBase = matrix.totals.budgetary.grandTotal || 0;
    const pctVsBud = (v) => bBase > 0 ? `${(((v - bBase) / bBase) * 100) >= 0 ? '+' : ''}${(((v - bBase) / bBase) * 100).toFixed(1)}%` : 'Baseline';

    autoTable(doc, {
        startY: y,
        margin: { left: marginX, right: marginX },
        head: [['Financial Tier Summary', `Budgetary (${matrix.currency})`, `Mid-Range (${matrix.currency})`, `High-End (${matrix.currency})`]],
        body: [
            ['Subtotal (Excl. VAT)', formatMoney(matrix.totals.budgetary.subtotal), formatMoney(matrix.totals.mid.subtotal), formatMoney(matrix.totals.high.subtotal)],
            [`VAT (${matrix.vatPercent}%)`, formatMoney(matrix.totals.budgetary.vat), formatMoney(matrix.totals.mid.vat), formatMoney(matrix.totals.high.vat)],
            ['GRAND TOTAL', formatMoney(matrix.totals.budgetary.grandTotal), formatMoney(matrix.totals.mid.grandTotal), formatMoney(matrix.totals.high.grandTotal)],
            ['Variance vs. Budgetary', 'Baseline', pctVsBud(matrix.totals.mid.grandTotal), pctVsBud(matrix.totals.high.grandTotal)]
        ],
        theme: 'grid',
        headStyles: { fillColor: palette.primaryRgb, textColor: WHITE, fontStyle: 'bold', fontSize: 8.5, halign: 'center' },
        styles: { fontSize: 8.2, halign: 'right', cellPadding: 2.8 },
        columnStyles: { 0: { halign: 'left', fontStyle: 'bold' } },
        didParseCell: (data) => {
            if (data.section === 'body' && data.row.index === 2) {
                data.cell.styles.fillColor = [241, 245, 249];
                data.cell.styles.fontStyle = 'bold';
                data.cell.styles.textColor = palette.primaryRgb;
            }
        }
    });

    const pages = doc.internal.getNumberOfPages();
    for (let p = 1; p <= pages; p++) {
        doc.setPage(p);
        doc.setFontSize(7);
        doc.setTextColor(...MUTED_TEXT);
        doc.text(`${company?.website || company?.companyName || 'BOQ FLOW'}  |  Page ${p} of ${pages}`, pageW - marginX, pageH - 4, { align: 'right' });
    }

    doc.save(filename || 'MultiBudget_3Tier_Comparison.pdf');
    return { ok: true, count: matrix.rows.length, filename };
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. OFFER EXCEL (Styled Comparison Workbook + Exact Image Centering + 3-Tier)
// ─────────────────────────────────────────────────────────────────────────────

function excelColLetter(colNum1Based) {
    let n = colNum1Based;
    let s = '';
    while (n > 0) {
        const rem = (n - 1) % 26;
        s = String.fromCharCode(65 + rem) + s;
        n = Math.floor((n - 1) / 26);
    }
    return s;
}

async function populateOfferWorksheet(workbook, ws, model, {
    title, meta, company, palette, lightLogoData, clientLogoData, photoMap
}) {
    const showLoc = model.hasLocation;
    const showScope = model.hasScope;
    const showRefImg = model.showComparison && model.hasRefImages;

    const colDefs = [
        { key: 'sn', header: 'SL', width: 7, align: 'center' }
    ];
    if (showLoc) colDefs.push({ key: 'location', header: 'Location', width: 16, align: 'left' });
    if (showScope) colDefs.push({ key: 'scope', header: 'Scope', width: 12, align: 'center' });
    if (showRefImg) colDefs.push({ key: 'refImg', header: 'Ref Image', width: 15, align: 'center' });
    if (model.showComparison) colDefs.push({ key: 'origDesc', header: 'Original BOQ Description', width: 38, align: 'left' });
    colDefs.push({ key: 'brand', header: 'Proposed Brand', width: 17, align: 'left' });
    colDefs.push({ key: 'model', header: 'Model / Series', width: 22, align: 'left' });
    colDefs.push({ key: 'brandImg', header: 'Brand Image', width: 16, align: 'center' });
    colDefs.push({ key: 'brandDesc', header: model.showComparison ? 'Selected Brand Specification & Finishes' : 'Product Specification & Finishes', width: 42, align: 'left' });
    colDefs.push({ key: 'qty', header: 'Qty', width: 9, align: 'center' });
    colDefs.push({ key: 'unit', header: 'Unit', width: 9, align: 'center' });
    colDefs.push({ key: 'rate', header: `Unit Rate (${model.currency})`, width: 15, align: 'right' });
    colDefs.push({ key: 'amount', header: `Total (${model.currency})`, width: 17, align: 'right' });

    const totalCols = colDefs.length;
    const lastColLet = excelColLetter(totalCols);
    ws.columns = colDefs.map(c => ({ key: c.key, width: c.width }));

    // Row 1-2: Branded Header Banner
    const titleEndCol = Math.max(4, totalCols - 2);
    ws.mergeCells(1, 1, 1, titleEndCol);
    ws.mergeCells(2, 1, 2, titleEndCol);
    ws.mergeCells(1, titleEndCol + 1, 2, totalCols);
    ws.getRow(1).height = 28;
    ws.getRow(2).height = 20;

    const c1 = ws.getCell(1, 1);
    c1.value = `${title.toUpperCase()}`;
    c1.font = { name: 'Calibri', bold: true, size: 14, color: { argb: 'FFFFFF' } };
    c1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: palette.primaryHex } };
    c1.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

    const c2 = ws.getCell(2, 1);
    c2.value = `${company?.companyName || 'BOQ FLOW'}  |  ${model.showComparison ? 'Original BOQ vs. Selected Brand Comparison' : 'Commercial Offer'}  |  Ref: ${meta.projectNumber} (${meta.revision})`;
    c2.font = { name: 'Calibri', italic: true, size: 9.5, color: { argb: 'E2E8F0' } };
    c2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: palette.primaryHex } };
    c2.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

    for (let r = 1; r <= 2; r++) {
        for (let c = titleEndCol + 1; c <= totalCols; c++) {
            ws.getCell(r, c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF' } };
        }
    }

    if (lightLogoData?.dataUrl) {
        try {
            const logoId = workbook.addImage({ base64: lightLogoData.dataUrl.split(',')[1], extension: 'png' });
            const fit = calcFitSize(lightLogoData.width, lightLogoData.height, 145, 42);
            ws.addImage(logoId, {
                tl: { col: titleEndCol + 0.15, row: 0.12 },
                ext: { width: fit.w, height: fit.h }
            });
        } catch { /* non-fatal */ }
    }

    // Row 3 spacer + Rows 4-5 Project Metadata Block
    ws.getRow(3).height = 6;
    const midSplit = Math.max(4, Math.floor(totalCols / 2));
    const metaPairs = [
        ['Project Name:', meta.projectName, 'Client:', meta.clientName],
        ['Location / Zone:', meta.location, 'Date / Currency:', `${meta.issueDate}  |  ${model.currency}`]
    ];
    metaPairs.forEach((mp, idx) => {
        const rNum = 4 + idx;
        const row = ws.getRow(rNum);
        row.height = 19;
        ws.mergeCells(rNum, 1, rNum, 2);
        ws.mergeCells(rNum, 3, rNum, midSplit);
        ws.mergeCells(rNum, midSplit + 1, rNum, midSplit + 2);
        ws.mergeCells(rNum, midSplit + 3, rNum, totalCols);

        const cells = [
            [1, mp[0], true], [3, mp[1], false],
            [midSplit + 1, mp[2], true], [midSplit + 3, mp[3], false]
        ];
        cells.forEach(([col, val, isLbl]) => {
            const cell = row.getCell(col);
            cell.value = val;
            cell.font = { name: 'Calibri', bold: isLbl || (idx === 0 && col === 3), size: 9.5, color: { argb: isLbl ? palette.primaryHex : '0F172A' } };
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: isLbl ? 'F1F5F9' : 'FFFFFF' } };
            cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 0.5 };
        });
        for (let c = 1; c <= totalCols; c++) {
            row.getCell(c).border = {
                top: { style: 'thin', color: { argb: 'CBD5E1' } },
                bottom: { style: 'thin', color: { argb: 'CBD5E1' } },
                left: { style: 'thin', color: { argb: 'CBD5E1' } },
                right: { style: 'thin', color: { argb: 'CBD5E1' } }
            };
        }
    });

    ws.getRow(6).height = 6;

    // Row 7: Table Header (frozen!)
    const headerRowNum = 7;
    ws.views = [{ state: 'frozen', ySplit: headerRowNum }];
    const hRow = ws.getRow(headerRowNum);
    hRow.height = 28;
    colDefs.forEach((cd, idx) => {
        const cell = hRow.getCell(idx + 1);
        cell.value = cd.header;
        cell.font = { name: 'Calibri', bold: true, size: 10, color: { argb: 'FFFFFF' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: palette.primaryHex } };
        cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        cell.border = {
            top: { style: 'thin', color: { argb: '0F172A' } },
            bottom: { style: 'medium', color: { argb: '0F172A' } },
            left: { style: 'thin', color: { argb: '334155' } },
            right: { style: 'thin', color: { argb: '334155' } }
        };
    });

    const refColIdx = colDefs.findIndex(c => c.key === 'refImg');
    const brandImgColIdx = colDefs.findIndex(c => c.key === 'brandImg');
    const qtyColIdx = colDefs.findIndex(c => c.key === 'qty');
    const rateColIdx = colDefs.findIndex(c => c.key === 'rate');
    const amtColIdx = colDefs.findIndex(c => c.key === 'amount');
    const qtyColLet = excelColLetter(qtyColIdx + 1);
    const rateColLet = excelColLetter(rateColIdx + 1);
    const amtColLet = excelColLetter(amtColIdx + 1);

    const firstDataRow = headerRowNum + 1;
    let curRow = firstDataRow;
    let lastSection = '';

    model.entries.forEach((entry, idx) => {
        if (entry.sectionLabel && entry.sectionLabel !== lastSection) {
            lastSection = entry.sectionLabel;
            ws.mergeCells(curRow, 1, curRow, totalCols);
            const secRow = ws.getRow(curRow);
            secRow.height = 22;
            const sc = secRow.getCell(1);
            sc.value = entry.sectionLabel.toUpperCase();
            sc.font = { name: 'Calibri', bold: true, size: 10, color: { argb: palette.primaryHex } };
            sc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'E2E8F0' } };
            sc.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
            for (let c = 1; c <= totalCols; c++) {
                secRow.getCell(c).border = {
                    top: { style: 'thin', color: { argb: '94A3B8' } },
                    bottom: { style: 'thin', color: { argb: '94A3B8' } }
                };
            }
            curRow++;
        }

        const r = ws.getRow(curRow);
        const refImgData = (showRefImg && entry.refImage) ? (photoMap.get(entry.refImage) || null) : null;
        const brandImgData = entry.brandImage ? (photoMap.get(entry.brandImage) || null) : null;
        const brandSpecFull = [
            entry.categoryPath ? `[${entry.categoryPath}]` : '',
            entry.brandDesc || (!entry.originalDesc ? '—' : ''),
            entry.finishSummary ? `Finishes: ${entry.finishSummary}` : ''
        ].filter(Boolean).join('\n');

        colDefs.forEach((cd, cIdx) => {
            const cell = r.getCell(cIdx + 1);
            switch (cd.key) {
                case 'sn': cell.value = entry.sn; break;
                case 'location': cell.value = entry.location || ''; break;
                case 'scope': cell.value = entry.scope || ''; break;
                case 'refImg': cell.value = ''; break;
                case 'origDesc': cell.value = entry.originalDesc || ''; break;
                case 'brand': cell.value = entry.brandName || ''; break;
                case 'model': cell.value = entry.brandModel || ''; break;
                case 'brandImg': cell.value = ''; break;
                case 'brandDesc': cell.value = brandSpecFull; break;
                case 'qty': cell.value = entry.qty; break;
                case 'unit': cell.value = entry.unit; break;
                case 'rate': cell.value = entry.rate; break;
                case 'amount':
                    if (entry.amountLabel) {
                        cell.value = entry.amountLabel;
                    } else if (entry.rate > 0 && entry.qty > 0) {
                        cell.value = { formula: `${qtyColLet}${curRow}*${rateColLet}${curRow}` };
                    } else {
                        cell.value = entry.amount || 0;
                    }
                    break;
            }
        });

        // Compute exact row height so neither wrapped text nor embedded photos clip
        const countLines = (text, colW) => {
            const s = String(text || '');
            if (!s) return 1;
            const charsPerLine = Math.max(18, Math.floor((colW || 30) * 0.92));
            return s.split('\n').reduce((acc, seg) => acc + Math.max(1, Math.ceil(seg.length / charsPerLine)), 0);
        };
        const maxLines = Math.max(
            countLines(entry.originalDesc, 38),
            countLines(brandSpecFull, 42),
            countLines(entry.brandModel, 22)
        );
        const textH = maxLines * 14.5 + 12;
        const hasAnyImg = Boolean(refImgData || brandImgData);
        const rowH = Math.max(hasAnyImg ? 78 : 26, Math.min(220, textH));
        r.height = rowH;

        const rowFill = entry.isOptionRow
            ? 'FFFBEB'
            : (entry.isSetSubItem ? 'F8FAFC' : (idx % 2 === 1 ? 'F8FAFC' : 'FFFFFF'));

        colDefs.forEach((cd, cIdx) => {
            const cell = r.getCell(cIdx + 1);
            const isAmt = cd.key === 'amount';
            const isRate = cd.key === 'rate';
            cell.font = {
                name: 'Calibri',
                size: 9.5,
                bold: (cd.key === 'brand' || (isAmt && !entry.amountLabel)),
                italic: Boolean(entry.isOptionRow),
                color: {
                    argb: entry.isOptionRow ? '92400E'
                        : (isAmt && !entry.amountLabel ? palette.primaryHex : '0F172A')
                }
            };
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowFill } };
            cell.alignment = {
                vertical: 'middle',
                horizontal: cd.align,
                wrapText: true
            };
            if ((isRate || (isAmt && !entry.amountLabel))) {
                cell.numFmt = '#,##0.00';
            }
            cell.border = {
                top: { style: 'thin', color: { argb: 'CBD5E1' } },
                bottom: { style: 'thin', color: { argb: 'CBD5E1' } },
                left: { style: 'thin', color: { argb: 'CBD5E1' } },
                right: { style: 'thin', color: { argb: 'CBD5E1' } }
            };
        });

        // Embed images centered using EXACT actual row height (pts -> px = rowH * 1.333)
        const embedCentered = (imgData, colIndex0, colWidthChars) => {
            if (!imgData?.dataUrl || colIndex0 < 0) return;
            try {
                const imgId = workbook.addImage({
                    base64: imgData.dataUrl.split(',')[1],
                    extension: 'jpeg'
                });
                const cellPxW = Math.max(60, colWidthChars * 7.2);
                const cellPxH = Math.max(60, rowH * 1.333);
                const fit = calcFitSize(imgData.width, imgData.height, cellPxW - 10, Math.min(92, cellPxH - 10));
                const xFrac = Math.max(0.04, ((cellPxW - fit.w) / 2) / cellPxW);
                const yFrac = Math.max(0.04, ((cellPxH - fit.h) / 2) / cellPxH);
                ws.addImage(imgId, {
                    tl: { col: colIndex0 + xFrac, row: (curRow - 1) + yFrac },
                    ext: { width: Math.round(fit.w), height: Math.round(fit.h) },
                    editAs: 'oneCell'
                });
            } catch { /* non-fatal */ }
        };

        if (refImgData) embedCentered(refImgData, refColIdx, colDefs[refColIdx].width);
        if (brandImgData) embedCentered(brandImgData, brandImgColIdx, colDefs[brandImgColIdx].width);

        curRow++;
    });

    const lastDataRow = Math.max(firstDataRow, curRow - 1);

    // Financial Summary Rows (Excel SUM skips text cells like "Included" & "Optional" automatically!)
    const subRowNum = curRow + 1;
    const vatRowNum = subRowNum + 1;
    const grandRowNum = subRowNum + 2;
    const labelStartCol = Math.max(1, totalCols - 3);
    const labelEndCol = totalCols - 1;

    const writeTotalRow = (rNum, label, formulaStr, isGrand = false) => {
        const r = ws.getRow(rNum);
        r.height = isGrand ? 26 : 21;
        if (labelStartCol < labelEndCol) {
            ws.mergeCells(rNum, labelStartCol, rNum, labelEndCol);
        }
        const lblCell = r.getCell(labelStartCol);
        lblCell.value = label;
        lblCell.font = { name: 'Calibri', bold: true, size: isGrand ? 11 : 10, color: { argb: isGrand ? 'FFFFFF' : '0F172A' } };
        lblCell.alignment = { vertical: 'middle', horizontal: 'right', indent: 1 };

        const valCell = r.getCell(totalCols);
        valCell.value = { formula: formulaStr };
        valCell.numFmt = '#,##0.00';
        valCell.font = { name: 'Calibri', bold: true, size: isGrand ? 11 : 10, color: { argb: isGrand ? 'FFFFFF' : palette.primaryHex } };
        valCell.alignment = { vertical: 'middle', horizontal: 'right' };

        for (let c = labelStartCol; c <= totalCols; c++) {
            const cell = r.getCell(c);
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: isGrand ? palette.primaryHex : 'F1F5F9' } };
            cell.border = {
                top: { style: isGrand ? 'medium' : 'thin', color: { argb: isGrand ? '0F172A' : 'CBD5E1' } },
                bottom: { style: isGrand ? 'medium' : 'thin', color: { argb: isGrand ? '0F172A' : 'CBD5E1' } },
                left: { style: 'thin', color: { argb: 'CBD5E1' } },
                right: { style: 'thin', color: { argb: 'CBD5E1' } }
            };
        }
    };

    writeTotalRow(subRowNum, `SUBTOTAL (${model.currency})`, `SUM(${amtColLet}${firstDataRow}:${amtColLet}${lastDataRow})`, false);
    writeTotalRow(vatRowNum, `VAT (${model.vatPercent}%)`, `${amtColLet}${subRowNum}*${(model.vatPercent / 100).toFixed(4)}`, false);
    writeTotalRow(grandRowNum, `GRAND TOTAL (${model.currency})`, `${amtColLet}${subRowNum}+${amtColLet}${vatRowNum}`, true);

    ws.pageSetup = {
        orientation: 'landscape',
        paperSize: 9,
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
        printTitlesRow: `1:${headerRowNum}`
    };
    return { lastColLet, grandRowNum };
}

export async function exportInitialOfferExcel({
    rows = [],
    allBrands = [],
    title = 'Commercial & Technical Offer',
    sheetName = 'BOQ Offer',
    filename = 'Offer.xlsx',
    project = {},
    company = {},
    costingFactors = {},
    recategorizeMode = 'original',
    setExportMode = 'lump_sum',
    exportSetOptions = false,
    isConsolidated = false,
    includeComparison = true,
    isComparisonMatrix = false,
    tierData = null,
    getFinishes = null
} = {}) {
    const ExcelJS = (await import('exceljs')).default;
    const { saveAs } = await import('file-saver');
    const palette = buildBrandPalette(company);
    const meta = resolveProjectMeta(project, company, title);
    const imgCache = new Map();
    const { lightLogoData, clientLogoData } = await loadBrandAndClientLogos(company, project, imgCache);

    if (isComparisonMatrix && tierData) {
        const matrix = buildMultiTierComparisonModel(tierData, { allBrands, recategorizeMode, costingFactors, project });
        if (matrix.rows.length === 0) {
            alert('No tier data available to compare.');
            return { ok: false, count: 0 };
        }

        const wb = new ExcelJS.Workbook();
        wb.creator = company?.companyName || 'BOQ FLOW';
        wb.created = new Date();

        // Sheet 1: 3-Tier Comparison Matrix
        const ws = wb.addWorksheet('3-Tier Comparison', {
            views: [{ state: 'frozen', ySplit: 6 }],
            pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
        });

        ws.columns = [
            { width: 7 }, { width: 38 }, { width: 8 }, { width: 8 },
            { width: 22 }, { width: 13 }, { width: 15 },
            { width: 22 }, { width: 13 }, { width: 15 },
            { width: 22 }, { width: 13 }, { width: 15 }
        ];

        ws.mergeCells('A1:M1');
        ws.getRow(1).height = 28;
        const b1 = ws.getCell('A1');
        b1.value = `MULTI-BUDGET 3-TIER COMPARISON — ${meta.projectName.toUpperCase()}`;
        b1.font = { name: 'Calibri', bold: true, size: 14, color: { argb: 'FFFFFF' } };
        b1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: palette.primaryHex } };
        b1.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };

        ws.mergeCells('A2:M2');
        ws.getRow(2).height = 19;
        const b2 = ws.getCell('A2');
        b2.value = `Client: ${meta.clientName}  |  Ref: ${meta.projectNumber} (${meta.revision})  |  Currency: ${matrix.currency}  |  Date: ${meta.issueDate}`;
        b2.font = { name: 'Calibri', italic: true, size: 9.5, color: { argb: '475569' } };

        // Grouped tier band headers (Row 5)
        ws.getRow(4).height = 6;
        ws.mergeCells('A5:D5');
        ws.mergeCells('E5:G5');
        ws.mergeCells('H5:J5');
        ws.mergeCells('K5:M5');
        const bandRow = ws.getRow(5);
        bandRow.height = 22;
        [
            [1, 'ORIGINAL BOQ SPECIFICATION', palette.primaryHex],
            [5, 'BUDGETARY TIER', TIER_STYLES.budgetary.hex],
            [8, 'MID-RANGE TIER', TIER_STYLES.mid.hex],
            [11, 'HIGH-END TIER', TIER_STYLES.high.hex]
        ].forEach(([c, lbl, bg]) => {
            const cell = bandRow.getCell(c);
            cell.value = lbl;
            cell.font = { bold: true, size: 10, color: { argb: 'FFFFFF' } };
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
            cell.alignment = { vertical: 'middle', horizontal: 'center' };
        });

        const hRow = ws.getRow(6);
        hRow.height = 24;
        [
            'SL', 'Original BOQ Description', 'Qty', 'Unit',
            'Brand & Model', 'Rate', 'Amount',
            'Brand & Model', 'Rate', 'Amount',
            'Brand & Model', 'Rate', 'Amount'
        ].forEach((h, i) => {
            const c = hRow.getCell(i + 1);
            c.value = h;
            c.font = { bold: true, size: 9.5, color: { argb: 'FFFFFF' } };
            c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: '1E293B' } };
            c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        });

        let rNum = 7;
        let lastSec = '';
        matrix.rows.forEach((row, idx) => {
            if (row.sectionLabel && row.sectionLabel !== lastSec) {
                lastSec = row.sectionLabel;
                ws.mergeCells(rNum, 1, rNum, 13);
                const sr = ws.getRow(rNum);
                sr.height = 20;
                sr.getCell(1).value = row.sectionLabel.toUpperCase();
                sr.getCell(1).font = { bold: true, size: 9.5, color: { argb: palette.primaryHex } };
                sr.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'E2E8F0' } };
                rNum++;
            }
            const r = ws.getRow(rNum);
            const fmtBM = (t) => t ? ([t.brandName, t.brandModel].filter(Boolean).join(' — ') || t.brandDesc?.slice(0, 60) || '—') : '—';
            r.getCell(1).value = row.sn;
            r.getCell(2).value = row.originalDesc;
            r.getCell(3).value = row.qty;
            r.getCell(4).value = row.unit;

            r.getCell(5).value = fmtBM(row.tiers.budgetary);
            r.getCell(6).value = row.tiers.budgetary?.rate || 0;
            r.getCell(7).value = { formula: `C${rNum}*F${rNum}` };

            r.getCell(8).value = fmtBM(row.tiers.mid);
            r.getCell(9).value = row.tiers.mid?.rate || 0;
            r.getCell(10).value = { formula: `C${rNum}*I${rNum}` };

            r.getCell(11).value = fmtBM(row.tiers.high);
            r.getCell(12).value = row.tiers.high?.rate || 0;
            r.getCell(13).value = { formula: `C${rNum}*L${rNum}` };

            const lines = Math.max(2, Math.ceil(String(row.originalDesc || '').length / 36));
            r.height = Math.max(26, Math.min(130, lines * 14 + 8));

            for (let c = 1; c <= 13; c++) {
                const cell = r.getCell(c);
                const isMoney = [6, 7, 9, 10, 12, 13].includes(c);
                const isAmt = [7, 10, 13].includes(c);
                cell.font = { name: 'Calibri', size: 9.5, bold: isAmt, color: { argb: isAmt ? palette.primaryHex : '0F172A' } };
                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: idx % 2 === 1 ? 'F8FAFC' : 'FFFFFF' } };
                cell.alignment = { vertical: 'middle', horizontal: isMoney ? 'right' : ([1, 3, 4].includes(c) ? 'center' : 'left'), wrapText: true };
                if (isMoney) cell.numFmt = '#,##0.00';
                cell.border = {
                    top: { style: 'thin', color: { argb: 'CBD5E1' } },
                    bottom: { style: 'thin', color: { argb: 'CBD5E1' } },
                    left: { style: 'thin', color: { argb: 'CBD5E1' } },
                    right: { style: 'thin', color: { argb: 'CBD5E1' } }
                };
            }
            rNum++;
        });

        const lastR = Math.max(7, rNum - 1);
        const subR = lastR + 1;
        const vatR = lastR + 2;
        const totR = lastR + 3;
        [
            [subR, 'SUBTOTAL', false, (col) => `SUM(${col}7:${col}${lastR})`],
            [vatR, `VAT (${matrix.vatPercent}%)`, false, (col) => `${col}${subR}*${(matrix.vatPercent / 100).toFixed(4)}`],
            [totR, `GRAND TOTAL (${matrix.currency})`, true, (col) => `${col}${subR}+${col}${vatR}`]
        ].forEach(([rn, lbl, isGrand, fn]) => {
            const tr = ws.getRow(rn);
            tr.height = isGrand ? 26 : 21;
            ws.mergeCells(rn, 1, rn, 4);
            tr.getCell(1).value = lbl;
            ['G', 'J', 'M'].forEach(col => {
                const c = tr.getCell(col);
                c.value = { formula: fn(col) };
                c.numFmt = '#,##0.00';
            });
            for (let c = 1; c <= 13; c++) {
                const cell = tr.getCell(c);
                cell.font = { bold: true, size: isGrand ? 10.5 : 9.5, color: { argb: isGrand ? 'FFFFFF' : '0F172A' } };
                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: isGrand ? palette.primaryHex : 'E2E8F0' } };
                cell.alignment = { vertical: 'middle', horizontal: [7, 10, 13].includes(c) ? 'right' : 'left', indent: c === 1 ? 1 : 0 };
            }
        });

        // Also include individual tier tabs
        for (const tKey of ['budgetary', 'mid', 'high']) {
            const tRows = tierData?.[tKey]?.rows || [];
            if (!tRows.length) continue;
            const tModel = prepareInitialExportModel({
                rows: tRows, allBrands, recategorizeMode, setExportMode, exportSetOptions,
                includeComparison: true, costingFactors, project, getFinishes
            });
            if (!tModel.entries.length) continue;
            const photoUrls = [];
            tModel.entries.forEach(e => {
                if (e.refImage) photoUrls.push(e.refImage);
                if (e.brandImage) photoUrls.push(e.brandImage);
            });
            const photoMap = await preloadImagesBatch(photoUrls, { maxWidth: 420, format: 'image/jpeg', quality: 0.85 }, imgCache);
            const tWs = wb.addWorksheet(`${TIER_STYLES[tKey].label} Offer`);
            await populateOfferWorksheet(wb, tWs, tModel, {
                title: `${TIER_STYLES[tKey].label} Tier Commercial Offer`,
                meta, company, palette, lightLogoData, clientLogoData, photoMap
            });
        }

        const buffer = await wb.xlsx.writeBuffer();
        saveAs(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), filename || 'MultiBudget_3Tier_Comparison.xlsx');
        return { ok: true, count: matrix.rows.length, filename };
    }

    // Standard single-tier or VE Excel export
    const model = prepareInitialExportModel({
        rows, allBrands, recategorizeMode, setExportMode, exportSetOptions,
        isConsolidated, includeComparison, costingFactors, project, getFinishes
    });
    if (model.entries.length === 0) {
        alert('No items to export.');
        return { ok: false, count: 0 };
    }

    const photoUrls = [];
    model.entries.forEach(e => {
        if (model.showComparison && e.refImage) photoUrls.push(e.refImage);
        if (e.brandImage) photoUrls.push(e.brandImage);
    });
    const photoMap = await preloadImagesBatch(photoUrls, { maxWidth: 420, format: 'image/jpeg', quality: 0.85 }, imgCache);

    const wb = new ExcelJS.Workbook();
    wb.creator = company?.companyName || 'BOQ FLOW';
    wb.created = new Date();
    const safeSheet = String(sheetName || 'BOQ Offer').replace(/[\\/*?:[\]]/g, ' ').trim().slice(0, 31) || 'BOQ Offer';
    const ws = wb.addWorksheet(safeSheet);
    await populateOfferWorksheet(wb, ws, model, {
        title, meta, company, palette, lightLogoData, clientLogoData, photoMap
    });

    const buffer = await wb.xlsx.writeBuffer();
    saveAs(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), filename);
    return { ok: true, count: model.primaryItems.length, filename };
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. PRESENTATION PPTX (16:9 Side-by-Side Comparison Slides, Zero Overflow)
// ─────────────────────────────────────────────────────────────────────────────

export async function exportInitialPresentationPptx({
    rows = [],
    allBrands = [],
    title = 'Technical & Design Proposal',
    subtitle = '',
    filename = 'Presentation.pptx',
    project = {},
    company = {},
    costingFactors = {},
    recategorizeMode = 'original',
    setExportMode = 'lump_sum',
    exportSetOptions = false,
    isConsolidated = false,
    includeComparison = true,
    isComparisonMatrix = false,
    tierData = null,
    getFinishes = null
} = {}) {
    const PptxGenJS = (await import('pptxgenjs')).default;
    const pres = new PptxGenJS();
    pres.layout = 'LAYOUT_16x9';

    const palette = buildBrandPalette(company);
    const meta = resolveProjectMeta(project, company, title);
    const imgCache = new Map();
    const { darkLogoData, clientLogoData } = await loadBrandAndClientLogos(company, project, imgCache);

    pres.defineSlideMaster({
        title: 'BOQ_INITIAL_MASTER',
        background: { color: 'FFFFFF' }
    });

    const drawSlideChrome = (slide, headerTitle, headerSub = '', slideNum = '') => {
        // Header bar (0..0.68")
        slide.addShape('rect', { x: 0, y: 0, w: 10, h: 0.66, fill: { color: palette.primaryHex } });
        slide.addShape('rect', { x: 0, y: 0.66, w: 10, h: 0.05, fill: { color: palette.accentHex } });

        slide.addText(headerTitle, {
            x: 0.35, y: 0.08, w: 7.5, h: 0.32,
            fontSize: 13.5, bold: true, color: 'FFFFFF', valign: 'middle'
        });
        if (headerSub) {
            slide.addText(headerSub, {
                x: 0.35, y: 0.38, w: 7.5, h: 0.22,
                fontSize: 8.5, color: 'E2E8F0', valign: 'middle'
            });
        }
        if (darkLogoData?.dataUrl) {
            try {
                const fit = calcFitSize(darkLogoData.width, darkLogoData.height, 1.55 * 96, 0.44 * 96);
                const wIn = fit.w / 96;
                const hIn = fit.h / 96;
                slide.addImage({
                    data: darkLogoData.dataUrl,
                    x: 9.68 - wIn, y: (0.66 - hIn) / 2, w: wIn, h: hIn
                });
            } catch { /* non-fatal */ }
        }

        // Footer bar (5.20..5.625")
        slide.addShape('rect', { x: 0, y: 5.22, w: 10, h: 0.405, fill: { color: 'F8FAFC' } });
        slide.addShape('rect', { x: 0, y: 5.21, w: 10, h: 0.015, fill: { color: 'E2E8F0' } });
        slide.addText(`${meta.projectName}  ·  ${meta.projectNumber} (${meta.revision})`, {
            x: 0.35, y: 5.28, w: 5.5, h: 0.25, fontSize: 8, color: '64748B'
        });
        const footRight = `${company?.website || company?.companyName || 'BOQ FLOW'}${slideNum ? `   |   ${slideNum}` : ''}`;
        slide.addText(footRight, {
            x: 5.9, y: 5.28, w: 3.75, h: 0.25, fontSize: 8, color: '64748B', align: 'right'
        });
    };

    const drawCoverSlide = (kpiItems = []) => {
        const s = pres.addSlide({ masterName: 'BOQ_INITIAL_MASTER' });
        s.addShape('rect', { x: 0, y: 0, w: 10, h: 5.625, fill: { color: palette.primaryHex } });
        s.addShape('rect', { x: 0, y: 0, w: 0.22, h: 5.625, fill: { color: palette.accentHex } });
        s.addShape('rect', { x: 0.22, y: 4.95, w: 9.78, h: 0.675, fill: { color: '0A2945' } });

        if (darkLogoData?.dataUrl) {
            try {
                const fit = calcFitSize(darkLogoData.width, darkLogoData.height, 2.3 * 96, 0.72 * 96);
                s.addImage({ data: darkLogoData.dataUrl, x: 0.65, y: 0.42, w: fit.w / 96, h: fit.h / 96 });
            } catch { /* non-fatal */ }
        }
        if (clientLogoData?.dataUrl) {
            try {
                const fit = calcFitSize(clientLogoData.width, clientLogoData.height, 1.8 * 96, 0.65 * 96);
                const wIn = fit.w / 96;
                const hIn = fit.h / 96;
                s.addShape('roundRect', { x: 9.45 - wIn - 0.16, y: 0.36, w: wIn + 0.16, h: hIn + 0.12, fill: { color: 'FFFFFF' }, rectRadius: 0.08 });
                s.addImage({ data: clientLogoData.dataUrl, x: 9.45 - wIn - 0.08, y: 0.42, w: wIn, h: hIn });
            } catch { /* non-fatal */ }
        }

        s.addText(title.toUpperCase(), {
            x: 0.65, y: 1.55, w: 8.7, h: 0.85, fontSize: 28, bold: true, color: 'FFFFFF'
        });
        s.addShape('rect', { x: 0.65, y: 2.45, w: 2.2, h: 0.06, fill: { color: palette.accentHex } });
        s.addText(subtitle || meta.projectName, {
            x: 0.65, y: 2.65, w: 8.7, h: 0.55, fontSize: 16, color: 'F8FAFC'
        });

        s.addText(`Client: ${meta.clientName}   |   Location: ${meta.location}   |   Ref: ${meta.projectNumber} (${meta.revision})   |   Date: ${meta.issueDate}`, {
            x: 0.65, y: 3.30, w: 8.7, h: 0.36, fontSize: 10.5, color: 'CBD5E1'
        });

        // KPI pills
        if (kpiItems.length > 0) {
            const cardW = Math.min(2.65, (8.7 - (kpiItems.length - 1) * 0.22) / kpiItems.length);
            kpiItems.forEach((kpi, idx) => {
                const cx = 0.65 + idx * (cardW + 0.22);
                s.addShape('roundRect', {
                    x: cx, y: 3.88, w: cardW, h: 0.82,
                    fill: { color: '163A5F' }, line: { color: palette.accentHex, width: 0.9 }, rectRadius: 0.08
                });
                s.addText(kpi.label.toUpperCase(), {
                    x: cx + 0.12, y: 3.96, w: cardW - 0.24, h: 0.22, fontSize: 8, bold: true, color: 'CBD5E1'
                });
                s.addText(kpi.value, {
                    x: cx + 0.12, y: 4.20, w: cardW - 0.24, h: 0.38, fontSize: 13.5, bold: true, color: 'FFFFFF'
                });
            });
        }

        s.addText(`${company?.companyName || 'BOQ FLOW'}  ${company?.website ? `·  ${company.website}` : ''}`, {
            x: 0.65, y: 5.14, w: 8.7, h: 0.3, fontSize: 9.5, color: 'CBD5E1'
        });
    };

    // ── 3-Tier Comparison PPTX Mode ──
    if (isComparisonMatrix && tierData) {
        const matrix = buildMultiTierComparisonModel(tierData, { allBrands, recategorizeMode, costingFactors, project });
        if (matrix.rows.length === 0) {
            alert('No tier data available to export.');
            return { ok: false, count: 0 };
        }

        const photoUrls = [];
        const logoUrls = [];
        matrix.rows.forEach(r => {
            ['budgetary', 'mid', 'high'].forEach(k => {
                if (r.tiers[k]?.brandImage) photoUrls.push(r.tiers[k].brandImage);
                if (r.tiers[k]?.brandLogo) logoUrls.push(r.tiers[k].brandLogo);
            });
        });
        const [photoMap, logoMap] = await Promise.all([
            preloadImagesBatch(photoUrls, { maxWidth: 480, format: 'image/jpeg', quality: 0.85 }, imgCache),
            preloadImagesBatch(logoUrls, { maxWidth: 240, format: 'image/png', quality: 0.9 }, imgCache)
        ]);

        drawCoverSlide([
            { label: 'Budgetary Total', value: `${matrix.currency} ${formatMoney(matrix.totals.budgetary.grandTotal)}` },
            { label: 'Mid-Range Total', value: `${matrix.currency} ${formatMoney(matrix.totals.mid.grandTotal)}` },
            { label: 'High-End Total', value: `${matrix.currency} ${formatMoney(matrix.totals.high.grandTotal)}` }
        ]);

        matrix.rows.forEach((row, idx) => {
            const s = pres.addSlide({ masterName: 'BOQ_INITIAL_MASTER' });
            const itemTitle = (row.originalDesc || `Item ${row.sn}`).split('\n')[0].slice(0, 62);
            drawSlideChrome(s, `Item ${row.sn} — ${itemTitle}`, `3-Tier Brand Comparison  |  Qty: ${formatQty(row.qty)} ${row.unit}${row.location ? `  |  ${row.location}` : ''}`, `${idx + 1} / ${matrix.rows.length}`);

            // Top Original Spec strip (y: 0.78 .. 1.38)
            s.addShape('roundRect', { x: 0.32, y: 0.78, w: 9.36, h: 0.58, fill: { color: 'F1F5F9' }, line: { color: 'CBD5E1', width: 0.6 }, rectRadius: 0.06 });
            s.addText('ORIGINAL BOQ SPEC:', { x: 0.44, y: 0.83, w: 1.7, h: 0.22, fontSize: 7.5, bold: true, color: palette.primaryHex });
            s.addText(String(row.originalDesc || '—').slice(0, 220), {
                x: 0.44, y: 1.00, w: 9.12, h: 0.34, fontSize: 8.2, color: '334155', valign: 'top'
            });

            // 3 Tier Cards (y: 1.46 .. 5.08)
            const cardW = 2.98;
            const gap = 0.21;
            ['budgetary', 'mid', 'high'].forEach((tKey, tIdx) => {
                const ts = TIER_STYLES[tKey];
                const td = row.tiers[tKey];
                const cx = 0.32 + tIdx * (cardW + gap);
                const cy = 1.46;
                const ch = 3.62;

                s.addShape('roundRect', { x: cx, y: cy, w: cardW, h: ch, fill: { color: 'FFFFFF' }, line: { color: 'CBD5E1', width: 0.8 }, rectRadius: 0.08 });
                s.addShape('rect', { x: cx, y: cy, w: cardW, h: 0.34, fill: { color: ts.hex } });
                s.addText(ts.label.toUpperCase(), { x: cx + 0.12, y: cy + 0.04, w: 1.6, h: 0.26, fontSize: 9.5, bold: true, color: 'FFFFFF', valign: 'middle' });

                const bLogo = td?.brandLogo ? logoMap.get(td.brandLogo) : null;
                if (bLogo?.dataUrl) {
                    try {
                        const fit = calcFitSize(bLogo.width, bLogo.height, 0.9 * 96, 0.24 * 96);
                        const wIn = fit.w / 96;
                        const hIn = fit.h / 96;
                        s.addShape('roundRect', { x: cx + cardW - wIn - 0.12, y: cy + 0.04, w: wIn + 0.08, h: 0.26, fill: { color: 'FFFFFF' }, rectRadius: 0.04 });
                        s.addImage({ data: bLogo.dataUrl, x: cx + cardW - wIn - 0.08, y: cy + (0.34 - hIn) / 2, w: wIn, h: hIn });
                    } catch { /* ignore */ }
                }

                // Image container (cy + 0.42, h: 1.45)
                s.addShape('rect', { x: cx + 0.12, y: cy + 0.42, w: cardW - 0.24, h: 1.44, fill: { color: 'F8FAFC' }, line: { color: 'E2E8F0', width: 0.5 } });
                const bPhoto = td?.brandImage ? photoMap.get(td.brandImage) : null;
                if (bPhoto?.dataUrl) {
                    try {
                        const fit = calcFitSize(bPhoto.width, bPhoto.height, (cardW - 0.36) * 96, 1.32 * 96);
                        const wIn = fit.w / 96;
                        const hIn = fit.h / 96;
                        s.addImage({
                            data: bPhoto.dataUrl,
                            x: cx + 0.12 + ((cardW - 0.24) - wIn) / 2,
                            y: cy + 0.42 + (1.44 - hIn) / 2,
                            w: wIn, h: hIn
                        });
                    } catch { /* ignore */ }
                } else {
                    s.addText('No Image', { x: cx + 0.12, y: cy + 0.95, w: cardW - 0.24, h: 0.3, fontSize: 8.5, color: '94A3B8', align: 'center' });
                }

                // Brand & Model + Description
                const bm = td ? ([td.brandName, td.brandModel].filter(Boolean).join(' — ') || 'Not Selected') : 'Not Selected';
                s.addText(bm.slice(0, 58), { x: cx + 0.12, y: cy + 1.92, w: cardW - 0.24, h: 0.34, fontSize: 9.2, bold: true, color: palette.primaryHex });
                const descSnippet = String(td?.brandDesc || 'Pending selection').slice(0, 145);
                s.addText(descSnippet, { x: cx + 0.12, y: cy + 2.26, w: cardW - 0.24, h: 0.86, fontSize: 7.8, color: '475569', valign: 'top' });

                // Rate / Total footer bar inside card
                s.addShape('rect', { x: cx + 0.08, y: cy + ch - 0.42, w: cardW - 0.16, h: 0.34, fill: { color: ts.tintHex } });
                s.addText(`Rate: ${matrix.currency} ${formatMoney(td?.rate || 0)}  |  Tot: ${formatMoney(td?.amount || 0)}`, {
                    x: cx + 0.12, y: cy + ch - 0.40, w: cardW - 0.24, h: 0.30, fontSize: 8.2, bold: true, color: ts.hex, align: 'center', valign: 'middle'
                });
            });
        });

        // Summary Slide
        const sumSlide = pres.addSlide({ masterName: 'BOQ_INITIAL_MASTER' });
        drawSlideChrome(sumSlide, 'Executive Financial Comparison', `${matrix.rows.length} Line Items  |  Currency: ${matrix.currency}`);
        sumSlide.addTable([
            [
                { text: 'Financial Metric', options: { bold: true, fill: { color: palette.primaryHex }, color: 'FFFFFF' } },
                { text: `Budgetary (${matrix.currency})`, options: { bold: true, fill: { color: TIER_STYLES.budgetary.hex }, color: 'FFFFFF', align: 'right' } },
                { text: `Mid-Range (${matrix.currency})`, options: { bold: true, fill: { color: TIER_STYLES.mid.hex }, color: 'FFFFFF', align: 'right' } },
                { text: `High-End (${matrix.currency})`, options: { bold: true, fill: { color: TIER_STYLES.high.hex }, color: 'FFFFFF', align: 'right' } }
            ],
            ['Subtotal (Excl. VAT)', { text: formatMoney(matrix.totals.budgetary.subtotal), options: { align: 'right' } }, { text: formatMoney(matrix.totals.mid.subtotal), options: { align: 'right' } }, { text: formatMoney(matrix.totals.high.subtotal), options: { align: 'right' } }],
            [`VAT (${matrix.vatPercent}%)`, { text: formatMoney(matrix.totals.budgetary.vat), options: { align: 'right' } }, { text: formatMoney(matrix.totals.mid.vat), options: { align: 'right' } }, { text: formatMoney(matrix.totals.high.vat), options: { align: 'right' } }],
            [
                { text: 'GRAND TOTAL', options: { bold: true, fill: { color: 'F1F5F9' }, color: palette.primaryHex } },
                { text: formatMoney(matrix.totals.budgetary.grandTotal), options: { bold: true, fill: { color: 'F1F5F9' }, color: TIER_STYLES.budgetary.hex, align: 'right' } },
                { text: formatMoney(matrix.totals.mid.grandTotal), options: { bold: true, fill: { color: 'F1F5F9' }, color: TIER_STYLES.mid.hex, align: 'right' } },
                { text: formatMoney(matrix.totals.high.grandTotal), options: { bold: true, fill: { color: 'F1F5F9' }, color: TIER_STYLES.high.hex, align: 'right' } }
            ]
        ], {
            x: 0.6, y: 1.5, w: 8.8, rowH: 0.56, fontSize: 11.5, border: { pt: 0.8, color: 'CBD5E1' }
        });

        await pres.writeFile({ fileName: filename || 'MultiBudget_3Tier_Comparison.pptx' });
        return { ok: true, count: matrix.rows.length, filename };
    }

    // ── Single-Tier / VE Comparison Presentation Mode ──
    const model = prepareInitialExportModel({
        rows, allBrands, recategorizeMode, setExportMode, exportSetOptions,
        isConsolidated, includeComparison, costingFactors, project, getFinishes
    });
    if (model.entries.length === 0) {
        alert('No items to export.');
        return { ok: false, count: 0 };
    }

    const slideEntries = model.entries.filter(e => e.kind === 'item' || e.kind === 'subitem');
    const photoUrls = [];
    const logoUrls = [];
    slideEntries.forEach(e => {
        if (model.showComparison && e.refImage) photoUrls.push(e.refImage);
        if (e.brandImage) photoUrls.push(e.brandImage);
        if (e.brandLogo) logoUrls.push(e.brandLogo);
    });
    const [photoMap, logoMap] = await Promise.all([
        preloadImagesBatch(photoUrls, { maxWidth: 640, format: 'image/jpeg', quality: 0.88 }, imgCache),
        preloadImagesBatch(logoUrls, { maxWidth: 260, format: 'image/png', quality: 0.9 }, imgCache)
    ]);

    const uniqueBrands = new Set(model.primaryItems.map(e => e.brandName).filter(Boolean));
    drawCoverSlide([
        { label: 'Total Scope', value: `${model.primaryItems.length} Line Items` },
        { label: 'Proposed Brands', value: `${uniqueBrands.size || 1} Brand${uniqueBrands.size === 1 ? '' : 's'}` },
        { label: 'Commercial Value', value: `${model.currency} ${formatMoney(model.grandTotal)}` }
    ]);

    let lastSection = '';
    const sectionCounts = new Map();
    slideEntries.forEach(e => {
        if (e.sectionLabel) sectionCounts.set(e.sectionLabel, (sectionCounts.get(e.sectionLabel) || 0) + 1);
    });

    slideEntries.forEach((entry, idx) => {
        if (recategorizeMode !== 'original' && entry.sectionLabel && entry.sectionLabel !== lastSection) {
            lastSection = entry.sectionLabel;
            const secMeta = resolveSectionDividerMeta(entry);
            addPptxCategoryDividerSlide(pres, {
                masterName: 'BOQ_INITIAL_MASTER',
                categoryTitle: secMeta.categoryTitle,
                subheaderTitle: secMeta.subheaderTitle,
                itemCount: sectionCounts.get(entry.sectionLabel) || 1,
                colors: palette.pptxDividerColors,
                drawSlideDecorations: (sl) => drawSlideChrome(sl, 'SECTION CATEGORY', secMeta.categoryTitle),
                logoData: darkLogoData,
                calcFitSize,
                projectName: meta.projectName
            });
        }

        const slide = pres.addSlide({ masterName: 'BOQ_INITIAL_MASTER' });
        const rawTitle = (entry.originalDesc || entry.brandModel || entry.brandDesc || `Item ${entry.sn}`).split('\n')[0].trim();
        const shortTitle = rawTitle.length > 62 ? `${rawTitle.slice(0, 59)}...` : rawTitle;
        const subMeta = [
            entry.location ? `Location: ${entry.location}` : '',
            entry.scope ? `Scope: ${entry.scope}` : '',
            entry.categoryPath || ''
        ].filter(Boolean).join('  ·  ');

        drawSlideChrome(slide, `Item ${entry.sn} — ${shortTitle}`, subMeta, `${idx + 1} / ${slideEntries.length}`);

        const refPhoto = (model.showComparison && entry.refImage) ? photoMap.get(entry.refImage) : null;
        const brandPhoto = entry.brandImage ? photoMap.get(entry.brandImage) : null;
        const brandLogo = entry.brandLogo ? logoMap.get(entry.brandLogo) : null;

        if (model.showComparison) {
            // ═══ TWO-COLUMN COMPARISON LAYOUT (Strictly y = 0.82" to 5.04") ═══
            // LEFT CARD: Original BOQ Requirement
            const lX = 0.32, lY = 0.82, lW = 4.52, lH = 4.22;
            slide.addShape('roundRect', { x: lX, y: lY, w: lW, h: lH, fill: { color: 'FFFFFF' }, line: { color: 'CBD5E1', width: 0.9 }, rectRadius: 0.08 });
            slide.addShape('rect', { x: lX, y: lY, w: lW, h: 0.36, fill: { color: '334155' } });
            slide.addText('ORIGINAL BOQ SPECIFICATION', {
                x: lX + 0.14, y: lY + 0.04, w: 2.9, h: 0.28, fontSize: 9.2, bold: true, color: 'FFFFFF', valign: 'middle'
            });
            slide.addText(`QTY: ${formatQty(entry.qty)} ${entry.unit}`, {
                x: lX + lW - 1.45, y: lY + 0.05, w: 1.32, h: 0.26, fontSize: 8.2, bold: true, color: 'FDE68A', align: 'right', valign: 'middle'
            });

            let lCurY = lY + 0.46;
            if (refPhoto?.dataUrl) {
                const imgBoxH = 1.52;
                slide.addShape('rect', { x: lX + 0.14, y: lCurY, w: lW - 0.28, h: imgBoxH, fill: { color: 'F8FAFC' }, line: { color: 'E2E8F0', width: 0.6 } });
                try {
                    const fit = calcFitSize(refPhoto.width, refPhoto.height, (lW - 0.42) * 96, (imgBoxH - 0.12) * 96);
                    const wIn = fit.w / 96;
                    const hIn = fit.h / 96;
                    slide.addImage({
                        data: refPhoto.dataUrl,
                        x: lX + 0.14 + ((lW - 0.28) - wIn) / 2,
                        y: lCurY + (imgBoxH - hIn) / 2,
                        w: wIn, h: hIn
                    });
                } catch { /* non-fatal */ }
                lCurY += imgBoxH + 0.12;
            }

            const origDescAvailH = (lY + lH - 0.44) - lCurY;
            const origText = String(entry.originalDesc || 'As per BOQ schedule').slice(0, refPhoto ? 440 : 780);
            const origFontSz = origText.length > 420 ? 8.5 : (origText.length > 240 ? 9.5 : 10.5);
            slide.addText(origText, {
                x: lX + 0.16, y: lCurY, w: lW - 0.32, h: Math.max(0.9, origDescAvailH),
                fontSize: origFontSz, color: '1E293B', valign: 'top'
            });

            // Left Card bottom strip
            slide.addShape('rect', { x: lX + 0.08, y: lY + lH - 0.38, w: lW - 0.16, h: 0.30, fill: { color: 'F1F5F9' } });
            slide.addText(`BOQ Ref: ${entry.sn}${entry.code ? `  |  Code: ${entry.code}` : ''}${entry.location ? `  |  ${entry.location}` : ''}`, {
                x: lX + 0.16, y: lY + lH - 0.36, w: lW - 0.32, h: 0.26, fontSize: 8, color: '475569', valign: 'middle'
            });

            // RIGHT CARD: Proposed Brand Equivalent
            const rX = 5.02, rY = 0.82, rW = 4.66, rH = 4.22;
            slide.addShape('roundRect', { x: rX, y: rY, w: rW, h: rH, fill: { color: 'FFFFFF' }, line: { color: palette.primaryHex, width: 1.1 }, rectRadius: 0.08 });
            slide.addShape('rect', { x: rX, y: rY, w: rW, h: 0.44, fill: { color: palette.primaryHex } });

            const brandHeaderTitle = [entry.brandName || 'Selected Brand', entry.brandModel].filter(Boolean).join(' — ');
            slide.addText(brandHeaderTitle.slice(0, 48), {
                x: rX + 0.14, y: rY + 0.04, w: brandLogo ? rW - 1.35 : rW - 0.28, h: 0.36,
                fontSize: 10, bold: true, color: 'FFFFFF', valign: 'middle'
            });

            if (brandLogo?.dataUrl) {
                try {
                    const fit = calcFitSize(brandLogo.width, brandLogo.height, 1.02 * 96, 0.28 * 96);
                    const wIn = fit.w / 96;
                    const hIn = fit.h / 96;
                    slide.addShape('roundRect', { x: rX + rW - wIn - 0.16, y: rY + 0.06, w: wIn + 0.10, h: 0.32, fill: { color: 'FFFFFF' }, rectRadius: 0.05 });
                    slide.addImage({
                        data: brandLogo.dataUrl,
                        x: rX + rW - wIn - 0.11, y: rY + (0.44 - hIn) / 2, w: wIn, h: hIn
                    });
                } catch { /* non-fatal */ }
            }

            // Proposed Product Image Frame (rY + 0.52, h: 1.72)
            const pBoxY = rY + 0.52;
            const pBoxH = 1.72;
            slide.addShape('rect', { x: rX + 0.14, y: pBoxY, w: rW - 0.28, h: pBoxH, fill: { color: 'F8FAFC' }, line: { color: 'E2E8F0', width: 0.6 } });
            if (brandPhoto?.dataUrl) {
                try {
                    const fit = calcFitSize(brandPhoto.width, brandPhoto.height, (rW - 0.42) * 96, (pBoxH - 0.12) * 96);
                    const wIn = fit.w / 96;
                    const hIn = fit.h / 96;
                    slide.addImage({
                        data: brandPhoto.dataUrl,
                        x: rX + 0.14 + ((rW - 0.28) - wIn) / 2,
                        y: pBoxY + (pBoxH - hIn) / 2,
                        w: wIn, h: hIn
                    });
                } catch { /* non-fatal */ }
            } else {
                slide.addText('Product Image Pending', { x: rX + 0.14, y: pBoxY + 0.68, w: rW - 0.28, h: 0.32, fontSize: 9, color: '94A3B8', align: 'center' });
            }

            // Brand Description + Official Finishes (rY + 2.32 .. rY + 3.68)
            const bDescY = pBoxY + pBoxH + 0.08;
            const finishH = entry.finishSummary ? 0.34 : 0;
            const bDescH = (rY + rH - 0.48 - finishH) - bDescY;
            const bDescText = String(entry.brandDesc || 'Proposed manufacturer specification pending.').slice(0, 400);
            slide.addText(bDescText, {
                x: rX + 0.16, y: bDescY, w: rW - 0.32, h: Math.max(0.65, bDescH),
                fontSize: bDescText.length > 260 ? 8.3 : 9.2, color: '334155', valign: 'top'
            });

            if (entry.finishSummary) {
                const finY = rY + rH - 0.44 - finishH;
                slide.addShape('roundRect', { x: rX + 0.14, y: finY, w: rW - 0.28, h: 0.28, fill: { color: 'FEF3C7' }, line: { color: 'F59E0B', width: 0.5 }, rectRadius: 0.04 });
                slide.addText(`Finishes: ${entry.finishSummary.slice(0, 88)}`, {
                    x: rX + 0.20, y: finY + 0.02, w: rW - 0.40, h: 0.24, fontSize: 7.8, bold: true, color: '92400E', valign: 'middle'
                });
            }

            // Right Card bottom commercial bar
            slide.addShape('rect', { x: rX + 0.08, y: rY + rH - 0.38, w: rW - 0.16, h: 0.30, fill: { color: 'EFF6FF' } });
            const rateStr = entry.rate > 0 ? `${model.currency} ${formatMoney(entry.rate)} / ${entry.unit}` : 'Rate TBD';
            const totStr = entry.amountLabel || (entry.amount > 0 ? `${model.currency} ${formatMoney(entry.amount)}` : '—');
            slide.addText(`${rateStr}   |   Total: ${totStr}   |   ${entry.origin}`, {
                x: rX + 0.14, y: rY + rH - 0.36, w: rW - 0.28, h: 0.26, fontSize: 8, bold: true, color: palette.primaryHex, valign: 'middle'
            });
        } else {
            // ═══ BRAND-ONLY SHOWCASE LAYOUT (Zero Overflow) ═══
            slide.addShape('roundRect', { x: 0.35, y: 0.88, w: 4.55, h: 4.10, fill: { color: 'F8FAFC' }, line: { color: 'CBD5E1', width: 0.8 }, rectRadius: 0.08 });
            if (brandPhoto?.dataUrl) {
                try {
                    const fit = calcFitSize(brandPhoto.width, brandPhoto.height, 4.25 * 96, 3.75 * 96);
                    slide.addImage({
                        data: brandPhoto.dataUrl,
                        x: 0.35 + (4.55 - fit.w / 96) / 2,
                        y: 0.88 + (4.10 - fit.h / 96) / 2,
                        w: fit.w / 96, h: fit.h / 96
                    });
                } catch { /* ignore */ }
            }
            if (brandLogo?.dataUrl) {
                try {
                    const fit = calcFitSize(brandLogo.width, brandLogo.height, 1.3 * 96, 0.38 * 96);
                    const wIn = fit.w / 96, hIn = fit.h / 96;
                    slide.addShape('roundRect', { x: 0.48, y: 1.00, w: wIn + 0.14, h: hIn + 0.10, fill: { color: 'FFFFFF' }, line: { color: 'E2E8F0', width: 0.6 }, rectRadius: 0.05 });
                    slide.addImage({ data: brandLogo.dataUrl, x: 0.55, y: 1.05, w: wIn, h: hIn });
                } catch { /* ignore */ }
            }

            slide.addText([entry.brandName, entry.brandModel].filter(Boolean).join(' — ') || 'Product Specification', {
                x: 5.15, y: 0.90, w: 4.5, h: 0.45, fontSize: 15, bold: true, color: palette.primaryHex
            });
            slide.addText(String(entry.brandDesc || entry.originalDesc || '').slice(0, 620), {
                x: 5.15, y: 1.42, w: 4.5, h: 2.35, fontSize: 10, color: '334155', valign: 'top'
            });
            if (entry.finishSummary) {
                slide.addText(`Official Finishes: ${entry.finishSummary}`, {
                    x: 5.15, y: 3.85, w: 4.5, h: 0.38, fontSize: 9, bold: true, color: '92400E'
                });
            }
            slide.addShape('roundRect', { x: 5.15, y: 4.30, w: 4.5, h: 0.68, fill: { color: 'F1F5F9' }, line: { color: 'CBD5E1', width: 0.6 }, rectRadius: 0.06 });
            slide.addText(`Qty: ${formatQty(entry.qty)} ${entry.unit}   |   Rate: ${model.currency} ${formatMoney(entry.rate)}   |   Total: ${entry.amountLabel || `${model.currency} ${formatMoney(entry.amount)}`}`, {
                x: 5.25, y: 4.36, w: 4.3, h: 0.56, fontSize: 9.5, bold: true, color: palette.primaryHex, valign: 'middle'
            });
        }
    });

    // Final Financial Summary Slide
    const sumSlide = pres.addSlide({ masterName: 'BOQ_INITIAL_MASTER' });
    drawSlideChrome(sumSlide, 'Executive Commercial Summary', `${model.primaryItems.length} Main Line Items  |  Currency: ${model.currency}`);
    sumSlide.addTable([
        [
            { text: 'Commercial Summary', options: { bold: true, fill: { color: palette.primaryHex }, color: 'FFFFFF' } },
            { text: `Amount (${model.currency})`, options: { bold: true, fill: { color: palette.primaryHex }, color: 'FFFFFF', align: 'right' } }
        ],
        ['Total Main BOQ Line Items', { text: `${model.primaryItems.length} Items`, options: { align: 'right' } }],
        ['Subtotal (Excl. VAT)', { text: `${model.currency} ${formatMoney(model.subtotal)}`, options: { align: 'right' } }],
        [`VAT (${model.vatPercent}%)`, { text: `${model.currency} ${formatMoney(model.vatAmount)}`, options: { align: 'right' } }],
        [
            { text: 'GRAND TOTAL', options: { bold: true, fill: { color: palette.primaryHex }, color: 'FFFFFF' } },
            { text: `${model.currency} ${formatMoney(model.grandTotal)}`, options: { bold: true, fill: { color: palette.primaryHex }, color: 'FFFFFF', align: 'right' } }
        ]
    ], {
        x: 1.2, y: 1.45, w: 7.6, rowH: 0.58, fontSize: 12.5, border: { pt: 0.8, color: 'CBD5E1' }
    });

    await pres.writeFile({ fileName: filename });
    return { ok: true, count: slideEntries.length, filename };
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. PRESENTATION PDF (A4 Landscape Side-by-Side Comparison — Zero Overlap!)
// ─────────────────────────────────────────────────────────────────────────────

export async function exportInitialPresentationPdf({
    rows = [],
    allBrands = [],
    title = 'Technical & Design Proposal',
    subtitle = '',
    filename = 'Presentation.pdf',
    project = {},
    company = {},
    costingFactors = {},
    recategorizeMode = 'original',
    setExportMode = 'lump_sum',
    exportSetOptions = false,
    isConsolidated = false,
    includeComparison = true,
    isComparisonMatrix = false,
    tierData = null,
    getFinishes = null
} = {}) {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const arabicLoaded = await loadArabicFont(doc);
    const tx = buildPdfTextHelper(doc, arabicLoaded);
    const pageW = doc.internal.pageSize.getWidth(); // 297
    const pageH = doc.internal.pageSize.getHeight(); // 210
    const palette = buildBrandPalette(company);
    const meta = resolveProjectMeta(project, company, title);
    const imgCache = new Map();
    const { darkLogoData, clientLogoData } = await loadBrandAndClientLogos(company, project, imgCache);

    const drawPageHeaderFooter = (headTitle, headSub = '', pageLabel = '') => {
        // Sleek 24mm header bar (fixes the old 55mm vs rightY=28 overlap bug completely!)
        doc.setFillColor(...palette.primaryRgb);
        doc.rect(0, 0, pageW, 24, 'F');
        doc.setFillColor(...palette.accentRgb);
        doc.rect(0, 24, pageW, 1.5, 'F');

        doc.setTextColor(255, 255, 255);
        tx.setFontFor(headTitle, 'bold');
        doc.setFontSize(13);
        const titleLine = doc.splitTextToSize(tx.process(headTitle), pageW - 72)[0] || '';
        doc.text(titleLine, 12, 11);

        if (headSub) {
            tx.setFontFor(headSub, 'normal');
            doc.setFontSize(8.2);
            doc.setTextColor(226, 232, 240);
            const subLine = doc.splitTextToSize(tx.process(headSub), pageW - 72)[0] || '';
            doc.text(subLine, 12, 18.2);
        }

        if (darkLogoData?.dataUrl) {
            try {
                const fit = calcFitSize(darkLogoData.width, darkLogoData.height, 44, 15);
                doc.addImage(darkLogoData.dataUrl, 'PNG', pageW - 12 - fit.w, (24 - fit.h) / 2, fit.w, fit.h);
            } catch { /* non-fatal */ }
        }

        // Clean 10mm footer bar (y = 200..210mm)
        doc.setFillColor(...SOFT_BG);
        doc.rect(0, pageH - 10, pageW, 10, 'F');
        doc.setDrawColor(...BORDER_COL);
        doc.setLineWidth(0.2);
        doc.line(0, pageH - 10, pageW, pageH - 10);

        tx.setFontFor(meta.projectName, 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(...MUTED_TEXT);
        doc.text(tx.process(`${meta.projectName} · ${meta.projectNumber} (${meta.revision})`), 12, pageH - 3.6);
        const rightStr = `${company?.website || company?.companyName || 'BOQ FLOW'}${pageLabel ? `  |  ${pageLabel}` : ''}`;
        tx.setFontFor(rightStr, 'normal');
        doc.text(tx.process(rightStr), pageW - 12, pageH - 3.6, { align: 'right' });
    };

    const drawCoverPage = (kpis = []) => {
        doc.setFillColor(...palette.primaryRgb);
        doc.rect(0, 0, pageW, pageH, 'F');
        doc.setFillColor(...palette.accentRgb);
        doc.rect(0, 0, 7, pageH, 'F');

        if (darkLogoData?.dataUrl) {
            try {
                const fit = calcFitSize(darkLogoData.width, darkLogoData.height, 68, 22);
                doc.addImage(darkLogoData.dataUrl, 'PNG', 20, 16, fit.w, fit.h);
            } catch { /* non-fatal */ }
        }
        if (clientLogoData?.dataUrl) {
            try {
                const fit = calcFitSize(clientLogoData.width, clientLogoData.height, 54, 20);
                doc.setFillColor(255, 255, 255);
                doc.roundedRect(pageW - 20 - fit.w - 4, 14, fit.w + 8, fit.h + 4, 2, 2, 'F');
                doc.addImage(clientLogoData.dataUrl, 'PNG', pageW - 20 - fit.w, 16, fit.w, fit.h);
            } catch { /* non-fatal */ }
        }

        doc.setTextColor(255, 255, 255);
        tx.setFontFor(title, 'bold');
        doc.setFontSize(26);
        doc.text(tx.process(title.toUpperCase()), 20, 68);

        doc.setFillColor(...palette.accentRgb);
        doc.rect(20, 75, 65, 2, 'F');

        tx.setFontFor(subtitle || meta.projectName, 'normal');
        doc.setFontSize(15);
        doc.setTextColor(241, 245, 249);
        doc.text(tx.process(subtitle || meta.projectName), 20, 90);

        doc.setFontSize(10);
        doc.setTextColor(203, 213, 225);
        tx.setFontFor(meta.clientName, 'normal');
        doc.text(tx.process(`Client: ${meta.clientName}   |   Location: ${meta.location}   |   Ref: ${meta.projectNumber} (${meta.revision})   |   Date: ${meta.issueDate}`), 20, 104);

        if (kpis.length > 0) {
            const boxW = Math.min(82, (pageW - 40 - (kpis.length - 1) * 8) / kpis.length);
            kpis.forEach((k, i) => {
                const bx = 20 + i * (boxW + 8);
                doc.setFillColor(22, 58, 95);
                doc.setDrawColor(...palette.accentRgb);
                doc.setLineWidth(0.5);
                doc.roundedRect(bx, 124, boxW, 28, 2.5, 2.5, 'FD');
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(8);
                doc.setTextColor(203, 213, 225);
                doc.text(k.label.toUpperCase(), bx + 5, 133);
                doc.setFontSize(13.5);
                doc.setTextColor(255, 255, 255);
                doc.text(tx.process(k.value), bx + 5, 145);
            });
        }

        doc.setFontSize(9.5);
        doc.setTextColor(203, 213, 225);
        doc.text(tx.process(`${company?.companyName || 'BOQ FLOW'}${company?.website ? `  ·  ${company.website}` : ''}`), 20, pageH - 14);
    };

    // ── 3-Tier Comparison PDF Presentation Mode ──
    if (isComparisonMatrix && tierData) {
        const matrix = buildMultiTierComparisonModel(tierData, { allBrands, recategorizeMode, costingFactors, project });
        if (matrix.rows.length === 0) {
            alert('No tier data available to export.');
            return { ok: false, count: 0 };
        }

        const photoUrls = [];
        const logoUrls = [];
        matrix.rows.forEach(r => {
            ['budgetary', 'mid', 'high'].forEach(k => {
                if (r.tiers[k]?.brandImage) photoUrls.push(r.tiers[k].brandImage);
                if (r.tiers[k]?.brandLogo) logoUrls.push(r.tiers[k].brandLogo);
            });
        });
        const [photoMap, logoMap] = await Promise.all([
            preloadImagesBatch(photoUrls, { maxWidth: 480, format: 'image/jpeg', quality: 0.85 }, imgCache),
            preloadImagesBatch(logoUrls, { maxWidth: 220, format: 'image/png', quality: 0.9 }, imgCache)
        ]);

        drawCoverPage([
            { label: 'Budgetary Total', value: `${matrix.currency} ${formatMoney(matrix.totals.budgetary.grandTotal)}` },
            { label: 'Mid-Range Total', value: `${matrix.currency} ${formatMoney(matrix.totals.mid.grandTotal)}` },
            { label: 'High-End Total', value: `${matrix.currency} ${formatMoney(matrix.totals.high.grandTotal)}` }
        ]);

        matrix.rows.forEach((row, idx) => {
            doc.addPage();
            const itemTitle = (row.originalDesc || `Item ${row.sn}`).split('\n')[0].slice(0, 70);
            drawPageHeaderFooter(`Item ${row.sn} — ${itemTitle}`, `3-Tier Brand Comparison  |  Qty: ${formatQty(row.qty)} ${row.unit}${row.location ? `  |  ${row.location}` : ''}`, `Item ${idx + 1} of ${matrix.rows.length}`);

            // Top Original BOQ Spec bar (y = 30..50mm)
            doc.setFillColor(...SOFT_BG);
            doc.setDrawColor(...BORDER_COL);
            doc.setLineWidth(0.25);
            doc.roundedRect(12, 30, pageW - 24, 21, 2, 2, 'FD');
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(7.5);
            doc.setTextColor(...palette.primaryRgb);
            doc.text('ORIGINAL BOQ SPECIFICATION', 16, 35.5);
            doc.setFontSize(8.2);
            doc.setTextColor(...SLATE_TEXT);
            const origLines = tx.splitAndCap(row.originalDesc || '—', pageW - 32, 3);
            doc.text(origLines, 16, 40.5);

            // 3 Tier Cards (y = 55..194mm, height 139mm)
            const cardW = 87;
            const gap = 6;
            ['budgetary', 'mid', 'high'].forEach((tKey, tIdx) => {
                const ts = TIER_STYLES[tKey];
                const td = row.tiers[tKey];
                const cx = 12 + tIdx * (cardW + gap);
                const cy = 55;
                const ch = 139;

                doc.setFillColor(255, 255, 255);
                doc.setDrawColor(...BORDER_COL);
                doc.setLineWidth(0.3);
                doc.roundedRect(cx, cy, cardW, ch, 2, 2, 'FD');

                doc.setFillColor(...ts.rgb);
                doc.rect(cx, cy, cardW, 11, 'F');
                doc.setTextColor(255, 255, 255);
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(9.5);
                doc.text(ts.label.toUpperCase(), cx + 4, cy + 7.2);

                const bLogo = td?.brandLogo ? logoMap.get(td.brandLogo) : null;
                if (bLogo?.dataUrl) {
                    try {
                        const fit = calcFitSize(bLogo.width, bLogo.height, 24, 7);
                        doc.setFillColor(255, 255, 255);
                        doc.roundedRect(cx + cardW - fit.w - 4, cy + 1.5, fit.w + 2.5, 8, 1, 1, 'F');
                        doc.addImage(bLogo.dataUrl, 'PNG', cx + cardW - fit.w - 2.8, cy + (11 - fit.h) / 2, fit.w, fit.h);
                    } catch { /* ignore */ }
                }

                // Product image box (cy + 14, h = 56mm)
                doc.setFillColor(...SOFT_BG);
                doc.setDrawColor(226, 232, 240);
                doc.rect(cx + 4, cy + 14, cardW - 8, 56, 'FD');
                const bPhoto = td?.brandImage ? photoMap.get(td.brandImage) : null;
                if (bPhoto?.dataUrl) {
                    try {
                        const fit = calcFitSize(bPhoto.width, bPhoto.height, cardW - 12, 52);
                        doc.addImage(bPhoto.dataUrl, 'JPEG', cx + 4 + ((cardW - 8) - fit.w) / 2, cy + 14 + (56 - fit.h) / 2, fit.w, fit.h);
                    } catch { /* ignore */ }
                } else {
                    doc.setFont('helvetica', 'normal');
                    doc.setFontSize(8);
                    doc.setTextColor(148, 163, 184);
                    doc.text('No Image', cx + cardW / 2, cy + 44, { align: 'center' });
                }

                // Brand & Model + Description (y: cy+76 .. cy+121)
                const bmText = td ? ([td.brandName, td.brandModel].filter(Boolean).join(' — ') || 'Not Selected') : 'Not Selected';
                tx.setFontFor(bmText, 'bold');
                doc.setFontSize(9);
                doc.setTextColor(...palette.primaryRgb);
                const bmLines = tx.splitAndCap(bmText, cardW - 8, 2);
                doc.text(bmLines, cx + 4, cy + 76);

                doc.setFontSize(7.8);
                doc.setTextColor(71, 85, 105);
                const dLines = tx.splitAndCap(td?.brandDesc || 'Pending selection', cardW - 8, 7);
                doc.text(dLines, cx + 4, cy + 78 + bmLines.length * 4.5);

                // Footer price strip inside card (cy + 124 .. cy + 136)
                doc.setFillColor(...ts.tintRgb);
                doc.rect(cx + 2, cy + ch - 13, cardW - 4, 11, 'F');
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(8);
                doc.setTextColor(...ts.rgb);
                doc.text(`Rate: ${matrix.currency} ${formatMoney(td?.rate || 0)}  |  Tot: ${formatMoney(td?.amount || 0)}`, cx + cardW / 2, cy + ch - 6, { align: 'center' });
            });
        });

        doc.save(filename || 'MultiBudget_3Tier_Presentation.pdf');
        return { ok: true, count: matrix.rows.length, filename };
    }

    // ── Single-Tier / VE Comparison Presentation PDF Mode ──
    const model = prepareInitialExportModel({
        rows, allBrands, recategorizeMode, setExportMode, exportSetOptions,
        isConsolidated, includeComparison, costingFactors, project, getFinishes
    });
    if (model.entries.length === 0) {
        alert('No items to export.');
        return { ok: false, count: 0 };
    }

    const slideEntries = model.entries.filter(e => e.kind === 'item' || e.kind === 'subitem');
    const photoUrls = [];
    const logoUrls = [];
    slideEntries.forEach(e => {
        if (model.showComparison && e.refImage) photoUrls.push(e.refImage);
        if (e.brandImage) photoUrls.push(e.brandImage);
        if (e.brandLogo) logoUrls.push(e.brandLogo);
    });
    const [photoMap, logoMap] = await Promise.all([
        preloadImagesBatch(photoUrls, { maxWidth: 640, format: 'image/jpeg', quality: 0.88 }, imgCache),
        preloadImagesBatch(logoUrls, { maxWidth: 260, format: 'image/png', quality: 0.9 }, imgCache)
    ]);

    const uniqueBrands = new Set(model.primaryItems.map(e => e.brandName).filter(Boolean));
    drawCoverPage([
        { label: 'Total Scope', value: `${model.primaryItems.length} Line Items` },
        { label: 'Proposed Brands', value: `${uniqueBrands.size || 1} Brand${uniqueBrands.size === 1 ? '' : 's'}` },
        { label: 'Commercial Value', value: `${model.currency} ${formatMoney(model.grandTotal)}` }
    ]);

    let lastSection = '';
    const sectionCounts = new Map();
    slideEntries.forEach(e => {
        if (e.sectionLabel) sectionCounts.set(e.sectionLabel, (sectionCounts.get(e.sectionLabel) || 0) + 1);
    });

    slideEntries.forEach((entry, idx) => {
        if (recategorizeMode !== 'original' && entry.sectionLabel && entry.sectionLabel !== lastSection) {
            lastSection = entry.sectionLabel;
            const secMeta = resolveSectionDividerMeta(entry);
            doc.addPage();
            drawPdfCategoryDividerPage(doc, {
                categoryTitle: secMeta.categoryTitle,
                subheaderTitle: secMeta.subheaderTitle,
                itemCount: sectionCounts.get(entry.sectionLabel) || 1,
                submissionType: title,
                project,
                companyName: company?.companyName || '',
                colors: palette.pdfDividerColors,
                headerLogoData: darkLogoData,
                clientLogoData,
                calcFitSize,
                processText: tx.process
            });
        }

        doc.addPage();
        const rawTitle = (entry.originalDesc || entry.brandModel || entry.brandDesc || `Item ${entry.sn}`).split('\n')[0].trim();
        const subMeta = [
            entry.location ? `Location: ${entry.location}` : '',
            entry.scope ? `Scope: ${entry.scope}` : '',
            entry.categoryPath || ''
        ].filter(Boolean).join('  ·  ');

        drawPageHeaderFooter(`Item ${entry.sn} — ${rawTitle}`, subMeta, `Item ${idx + 1} of ${slideEntries.length}`);

        const refPhoto = (model.showComparison && entry.refImage) ? photoMap.get(entry.refImage) : null;
        const brandPhoto = entry.brandImage ? photoMap.get(entry.brandImage) : null;
        const brandLogo = entry.brandLogo ? logoMap.get(entry.brandLogo) : null;

        // Strictly bounded content area: y = 31mm .. 194mm (height = 163mm)
        const cardY = 31;
        const cardH = 163;

        if (model.showComparison) {
            // LEFT CARD: Original BOQ Requirement (x = 12, w = 132)
            const lX = 12, lW = 132;
            doc.setFillColor(255, 255, 255);
            doc.setDrawColor(...BORDER_COL);
            doc.setLineWidth(0.3);
            doc.roundedRect(lX, cardY, lW, cardH, 2, 2, 'FD');

            doc.setFillColor(51, 65, 85);
            doc.rect(lX, cardY, lW, 11, 'F');
            doc.setTextColor(255, 255, 255);
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(9);
            doc.text('ORIGINAL BOQ SPECIFICATION', lX + 4, cardY + 7.2);
            doc.setTextColor(253, 230, 138);
            doc.text(`QTY: ${formatQty(entry.qty)} ${entry.unit}`, lX + lW - 4, cardY + 7.2, { align: 'right' });

            let lCurY = cardY + 15;
            if (refPhoto?.dataUrl) {
                const refBoxH = 58;
                doc.setFillColor(...SOFT_BG);
                doc.setDrawColor(226, 232, 240);
                doc.rect(lX + 5, lCurY, lW - 10, refBoxH, 'FD');
                try {
                    const fit = calcFitSize(refPhoto.width, refPhoto.height, lW - 14, refBoxH - 4);
                    doc.addImage(refPhoto.dataUrl, 'JPEG', lX + 5 + ((lW - 10) - fit.w) / 2, lCurY + (refBoxH - fit.h) / 2, fit.w, fit.h);
                } catch { /* non-fatal */ }
                lCurY += refBoxH + 6;
            }

            const availH = (cardY + cardH - 15) - lCurY;
            const maxLines = Math.max(4, Math.floor(availH / 4.4));
            doc.setFontSize(8.8);
            doc.setTextColor(...SLATE_TEXT);
            const origLines = tx.splitAndCap(entry.originalDesc || 'As per BOQ schedule', lW - 10, maxLines);
            doc.text(origLines, lX + 5, lCurY + 3);

            // Bottom strip inside Left Card
            doc.setFillColor(241, 245, 249);
            doc.rect(lX + 2, cardY + cardH - 12, lW - 4, 10, 'F');
            doc.setFontSize(7.6);
            doc.setTextColor(71, 85, 105);
            tx.setFontFor(entry.location || entry.sn, 'normal');
            doc.text(tx.process(`BOQ Ref: ${entry.sn}${entry.code ? `  |  Code: ${entry.code}` : ''}${entry.location ? `  |  ${entry.location}` : ''}`), lX + 5, cardY + cardH - 5.5);

            // RIGHT CARD: Proposed Brand Equivalent (x = 150, w = 135)
            const rX = 150, rW = 135;
            doc.setFillColor(255, 255, 255);
            doc.setDrawColor(...palette.primaryRgb);
            doc.setLineWidth(0.45);
            doc.roundedRect(rX, cardY, rW, cardH, 2, 2, 'FD');

            doc.setFillColor(...palette.primaryRgb);
            doc.rect(rX, cardY, rW, 13, 'F');
            const bmTitle = [entry.brandName || 'Selected Brand', entry.brandModel].filter(Boolean).join(' — ');
            tx.setFontFor(bmTitle, 'bold');
            doc.setFontSize(9.5);
            doc.setTextColor(255, 255, 255);
            const bmClipped = doc.splitTextToSize(tx.process(bmTitle), brandLogo ? rW - 38 : rW - 10)[0] || '';
            doc.text(bmClipped, rX + 4, cardY + 8.2);

            if (brandLogo?.dataUrl) {
                try {
                    const fit = calcFitSize(brandLogo.width, brandLogo.height, 28, 8.5);
                    doc.setFillColor(255, 255, 255);
                    doc.roundedRect(rX + rW - fit.w - 4.5, cardY + 1.8, fit.w + 3, 9.4, 1.2, 1.2, 'F');
                    doc.addImage(brandLogo.dataUrl, 'PNG', rX + rW - fit.w - 3, cardY + (13 - fit.h) / 2, fit.w, fit.h);
                } catch { /* non-fatal */ }
            }

            // Proposed Product Image (cardY + 16, h = 64mm)
            const pY = cardY + 16;
            const pH = 64;
            doc.setFillColor(...SOFT_BG);
            doc.setDrawColor(226, 232, 240);
            doc.rect(rX + 5, pY, rW - 10, pH, 'FD');
            if (brandPhoto?.dataUrl) {
                try {
                    const fit = calcFitSize(brandPhoto.width, brandPhoto.height, rW - 14, pH - 4);
                    doc.addImage(brandPhoto.dataUrl, 'JPEG', rX + 5 + ((rW - 10) - fit.w) / 2, pY + (pH - fit.h) / 2, fit.w, fit.h);
                } catch { /* non-fatal */ }
            } else {
                doc.setFont('helvetica', 'normal');
                doc.setFontSize(8.5);
                doc.setTextColor(148, 163, 184);
                doc.text('Product Image Pending', rX + rW / 2, pY + pH / 2, { align: 'center' });
            }

            // Selected Brand Spec text (strictly capped above finishes + commercial bar!)
            const specStartY = pY + pH + 5;
            const finStripH = entry.finishSummary ? 11 : 0;
            const specMaxH = (cardY + cardH - 14 - finStripH) - specStartY;
            const specMaxLines = Math.max(3, Math.floor(specMaxH / 4.2));
            doc.setFontSize(8.4);
            doc.setTextColor(...SLATE_TEXT);
            const brandLines = tx.splitAndCap(entry.brandDesc || 'Proposed brand technical specification pending.', rW - 10, specMaxLines);
            doc.text(brandLines, rX + 5, specStartY + 2.5);

            if (entry.finishSummary) {
                const finY = cardY + cardH - 13 - finStripH;
                doc.setFillColor(254, 243, 199);
                doc.setDrawColor(245, 158, 11);
                doc.setLineWidth(0.2);
                doc.roundedRect(rX + 4, finY, rW - 8, 9, 1, 1, 'FD');
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(7.4);
                doc.setTextColor(146, 64, 14);
                const finClip = doc.splitTextToSize(tx.process(`Finishes: ${entry.finishSummary}`), rW - 12)[0] || '';
                doc.text(finClip, rX + 6, finY + 5.8);
            }

            // Commercial footer bar inside Right Card
            doc.setFillColor(239, 246, 255);
            doc.rect(rX + 2, cardY + cardH - 12, rW - 4, 10, 'F');
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(7.8);
            doc.setTextColor(...palette.primaryRgb);
            const rateTxt = entry.rate > 0 ? `${model.currency} ${formatMoney(entry.rate)}/${entry.unit}` : 'Rate TBD';
            const totTxt = entry.amountLabel || (entry.amount > 0 ? `${model.currency} ${formatMoney(entry.amount)}` : '—');
            doc.text(tx.process(`${rateTxt}  |  Total: ${totTxt}  |  ${entry.origin}`), rX + 5, cardY + cardH - 5.5);
        } else {
            // Brand-Only Presentation Page (Left Large Photo, Right Spec Details)
            doc.setFillColor(...SOFT_BG);
            doc.setDrawColor(...BORDER_COL);
            doc.roundedRect(12, cardY, 130, cardH, 2, 2, 'FD');
            if (brandPhoto?.dataUrl) {
                try {
                    const fit = calcFitSize(brandPhoto.width, brandPhoto.height, 120, cardH - 16);
                    doc.addImage(brandPhoto.dataUrl, 'JPEG', 12 + (130 - fit.w) / 2, cardY + (cardH - fit.h) / 2, fit.w, fit.h);
                } catch { /* non-fatal */ }
            }
            if (brandLogo?.dataUrl) {
                try {
                    const fit = calcFitSize(brandLogo.width, brandLogo.height, 34, 11);
                    doc.setFillColor(255, 255, 255);
                    doc.roundedRect(16, cardY + 4, fit.w + 4, fit.h + 3, 1.5, 1.5, 'F');
                    doc.addImage(brandLogo.dataUrl, 'PNG', 18, cardY + 5.5, fit.w, fit.h);
                } catch { /* non-fatal */ }
            }

            const rX = 150, rW = 135;
            const bmTitle = [entry.brandName, entry.brandModel].filter(Boolean).join(' — ') || 'Product Details';
            tx.setFontFor(bmTitle, 'bold');
            doc.setFontSize(13.5);
            doc.setTextColor(...palette.primaryRgb);
            const bmLines = tx.splitAndCap(bmTitle, rW, 2);
            doc.text(bmLines, rX, cardY + 8);

            doc.setFontSize(9.5);
            doc.setTextColor(...SLATE_TEXT);
            const specLines = tx.splitAndCap(entry.brandDesc || entry.originalDesc || '', rW, 18);
            doc.text(specLines, rX, cardY + 22);

            if (entry.finishSummary) {
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(8.5);
                doc.setTextColor(146, 64, 14);
                doc.text(tx.splitAndCap(`Official Finishes: ${entry.finishSummary}`, rW, 2), rX, cardY + cardH - 32);
            }

            doc.setFillColor(241, 245, 249);
            doc.roundedRect(rX, cardY + cardH - 20, rW, 18, 2, 2, 'F');
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(9);
            doc.setTextColor(...palette.primaryRgb);
            doc.text(`Qty: ${formatQty(entry.qty)} ${entry.unit}  |  Rate: ${model.currency} ${formatMoney(entry.rate)}`, rX + 5, cardY + cardH - 12);
            doc.text(`Total: ${entry.amountLabel || `${model.currency} ${formatMoney(entry.amount)}`}  |  Origin: ${entry.origin}`, rX + 5, cardY + cardH - 5.5);
        }
    });

    // Final Commercial Summary Page
    doc.addPage();
    drawPageHeaderFooter('Executive Commercial Summary', `${model.primaryItems.length} Main Line Items  |  Currency: ${model.currency}`, 'Summary');
    autoTable(doc, {
        startY: 42,
        margin: { left: 28, right: 28 },
        head: [['Commercial Summary', `Value (${model.currency})`]],
        body: [
            ['Total Main Line Items', `${model.primaryItems.length} Items`],
            ['Subtotal (Excl. VAT)', `${model.currency} ${formatMoney(model.subtotal)}`],
            [`VAT (${model.vatPercent}%)`, `${model.currency} ${formatMoney(model.vatAmount)}`],
            ['GRAND TOTAL', `${model.currency} ${formatMoney(model.grandTotal)}`]
        ],
        theme: 'grid',
        headStyles: { fillColor: palette.primaryRgb, textColor: WHITE, fontStyle: 'bold', fontSize: 11, cellPadding: 4 },
        styles: { fontSize: 10.5, cellPadding: 4 },
        columnStyles: { 0: { fontStyle: 'bold' }, 1: { halign: 'right' } },
        didParseCell: (d) => {
            if (d.section === 'body' && d.row.index === 3) {
                d.cell.styles.fillColor = [241, 245, 249];
                d.cell.styles.fontStyle = 'bold';
                d.cell.styles.textColor = palette.primaryRgb;
            }
        }
    });

    doc.save(filename);
    return { ok: true, count: slideEntries.length, filename };
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. MAS — MATERIAL APPROVAL SHEET PDF (Formal Submittal w/ Spec Comparison)
// ─────────────────────────────────────────────────────────────────────────────

export async function exportInitialMasPdf({
    rows = [],
    allBrands = [],
    title = 'Material Approval Sheet (MAS)',
    filename = 'MAS.pdf',
    project = {},
    company = {},
    costingFactors = {},
    recategorizeMode = 'original',
    setExportMode = 'lump_sum',
    exportSetOptions = false,
    isConsolidated = false,
    includeComparison = true,
    isComparisonMatrix = false,
    tierData = null,
    getFinishes = null
} = {}) {
    const effectiveRows = (isComparisonMatrix && tierData) ? getBestSingleTierRows(tierData, rows) : rows;
    const model = prepareInitialExportModel({
        rows: effectiveRows, allBrands, recategorizeMode, setExportMode, exportSetOptions,
        isConsolidated, includeComparison, costingFactors, project, getFinishes
    });

    const masItems = model.entries.filter(e => e.kind === 'item' || e.kind === 'subitem');
    if (masItems.length === 0) {
        alert('No items to export for Material Approval Sheet.');
        return { ok: false, count: 0 };
    }

    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const arabicLoaded = await loadArabicFont(doc);
    const tx = buildPdfTextHelper(doc, arabicLoaded);
    const pageW = doc.internal.pageSize.getWidth(); // 210
    const pageH = doc.internal.pageSize.getHeight(); // 297
    const marginX = 12;
    const usableW = pageW - marginX * 2;
    const palette = buildBrandPalette(company);
    const meta = resolveProjectMeta(project, company, title);

    const imgCache = new Map();
    const { lightLogoData, darkLogoData, clientLogoData } = await loadBrandAndClientLogos(company, project, imgCache);

    const photoUrls = [];
    const logoUrls = [];
    masItems.forEach(e => {
        if (model.showComparison && e.refImage) photoUrls.push(e.refImage);
        if (e.brandImage) photoUrls.push(e.brandImage);
        if (e.brandLogo) logoUrls.push(e.brandLogo);
    });
    const [photoMap, logoMap] = await Promise.all([
        preloadImagesBatch(photoUrls, { maxWidth: 640, format: 'image/jpeg', quality: 0.88 }, imgCache),
        preloadImagesBatch(logoUrls, { maxWidth: 260, format: 'image/png', quality: 0.9 }, imgCache)
    ]);

    const sectionCounts = new Map();
    masItems.forEach(e => {
        if (e.sectionLabel) sectionCounts.set(e.sectionLabel, (sectionCounts.get(e.sectionLabel) || 0) + 1);
    });

    let lastSection = '';
    let firstPageUsed = false;

    masItems.forEach((entry, idx) => {
        if (recategorizeMode !== 'original' && entry.sectionLabel && entry.sectionLabel !== lastSection) {
            lastSection = entry.sectionLabel;
            const secMeta = resolveSectionDividerMeta(entry);
            if (firstPageUsed) doc.addPage();
            firstPageUsed = true;
            drawPdfCategoryDividerPage(doc, {
                categoryTitle: secMeta.categoryTitle,
                subheaderTitle: secMeta.subheaderTitle,
                itemCount: sectionCounts.get(entry.sectionLabel) || 1,
                submissionType: 'MATERIAL APPROVAL SHEET (MAS)',
                project,
                companyName: company?.companyName || '',
                colors: palette.pdfDividerColors,
                headerLogoData: darkLogoData,
                clientLogoData,
                calcFitSize,
                processText: tx.process
            });
        }

        if (firstPageUsed) doc.addPage();
        firstPageUsed = true;

        // ── MAS Corporate Header (y = 0..24mm) ──
        doc.setFillColor(255, 255, 255);
        doc.rect(0, 0, pageW, 24, 'F');
        doc.setFillColor(...palette.primaryRgb);
        doc.rect(0, 24, pageW, 1.8, 'F');
        doc.setFillColor(...palette.accentRgb);
        doc.rect(0, 25.8, pageW, 0.8, 'F');

        if (lightLogoData?.dataUrl) {
            try {
                const fit = calcFitSize(lightLogoData.width, lightLogoData.height, 42, 16);
                doc.addImage(lightLogoData.dataUrl, 'PNG', marginX, (24 - fit.h) / 2, fit.w, fit.h);
            } catch { /* non-fatal */ }
        }
        if (clientLogoData?.dataUrl) {
            try {
                const fit = calcFitSize(clientLogoData.width, clientLogoData.height, 42, 16);
                doc.addImage(clientLogoData.dataUrl, 'PNG', pageW - marginX - fit.w, (24 - fit.h) / 2, fit.w, fit.h);
            } catch { /* non-fatal */ }
        }

        doc.setTextColor(...palette.primaryRgb);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(13);
        doc.text('MATERIAL APPROVAL SHEET (MAS)', pageW / 2, 11.5, { align: 'center' });
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.2);
        doc.setTextColor(...MUTED_TEXT);
        doc.text(tx.process(`${meta.masReference}  |  ${meta.revision}  |  Item ${idx + 1} of ${masItems.length}`), pageW / 2, 18.2, { align: 'center' });

        // ── Project Metadata Strip (y = 29..47mm) ──
        autoTable(doc, {
            startY: 29,
            margin: { left: marginX, right: marginX },
            body: [
                ['Project Name', tx.process(meta.projectName), 'Date', meta.issueDate],
                ['Client', tx.process(meta.clientName), 'Project Ref / Rev', tx.process(`${meta.projectNumber} (${meta.revision})`)],
                ['Contractor / Supplier', tx.process(meta.contractor), 'Consultant', tx.process(meta.consultant)],
                ['Location / Area', tx.process(entry.location || meta.location), 'BOQ Item / Scope', tx.process(`Item ${entry.sn}${entry.scope ? ` · ${entry.scope}` : ''}`)]
            ],
            theme: 'grid',
            styles: {
                font: arabicLoaded ? 'Almarai' : 'helvetica',
                fontSize: 7.4,
                cellPadding: { top: 1.5, bottom: 1.5, left: 2.2, right: 2.2 },
                lineColor: BORDER_COL,
                lineWidth: 0.2,
                textColor: SLATE_TEXT
            },
            columnStyles: {
                0: { cellWidth: 32, fillColor: SOFT_BG, fontStyle: 'bold', textColor: palette.primaryRgb },
                1: { cellWidth: 66 },
                2: { cellWidth: 30, fillColor: SOFT_BG, fontStyle: 'bold', textColor: palette.primaryRgb },
                3: { cellWidth: usableW - 128 }
            }
        });

        // ── Visual Reference vs. Proposed Image Panel ──
        const visY = (doc.lastAutoTable?.finalY || 50) + 4;
        const visH = 60;
        const refPhoto = (model.showComparison && entry.refImage) ? photoMap.get(entry.refImage) : null;
        const brandPhoto = entry.brandImage ? photoMap.get(entry.brandImage) : null;
        const brandLogo = entry.brandLogo ? logoMap.get(entry.brandLogo) : null;

        if (refPhoto?.dataUrl) {
            // Side-by-side Reference vs Proposed
            const halfW = (usableW - 4) / 2;

            // Left: BOQ Reference Image
            doc.setFillColor(...SOFT_BG);
            doc.setDrawColor(...BORDER_COL);
            doc.setLineWidth(0.25);
            doc.roundedRect(marginX, visY, halfW, visH, 1.5, 1.5, 'FD');
            doc.setFillColor(51, 65, 85);
            doc.rect(marginX, visY, halfW, 7, 'F');
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(7.2);
            doc.setTextColor(255, 255, 255);
            doc.text('ORIGINAL BOQ REFERENCE IMAGE', marginX + halfW / 2, visY + 4.8, { align: 'center' });
            try {
                const fit = calcFitSize(refPhoto.width, refPhoto.height, halfW - 6, visH - 11);
                doc.addImage(refPhoto.dataUrl, 'JPEG', marginX + (halfW - fit.w) / 2, visY + 8 + ((visH - 9) - fit.h) / 2, fit.w, fit.h);
            } catch { /* non-fatal */ }

            // Right: Proposed Brand Image
            const rx = marginX + halfW + 4;
            doc.setFillColor(255, 255, 255);
            doc.setDrawColor(...palette.primaryRgb);
            doc.setLineWidth(0.35);
            doc.roundedRect(rx, visY, halfW, visH, 1.5, 1.5, 'FD');
            doc.setFillColor(...palette.primaryRgb);
            doc.rect(rx, visY, halfW, 7, 'F');
            doc.setTextColor(255, 255, 255);
            doc.text(tx.process(`PROPOSED: ${(entry.brandName || 'SELECTED BRAND').toUpperCase()}`), rx + halfW / 2, visY + 4.8, { align: 'center' });

            if (brandPhoto?.dataUrl) {
                try {
                    const fit = calcFitSize(brandPhoto.width, brandPhoto.height, halfW - 6, visH - 11);
                    doc.addImage(brandPhoto.dataUrl, 'JPEG', rx + (halfW - fit.w) / 2, visY + 8 + ((visH - 9) - fit.h) / 2, fit.w, fit.h);
                } catch { /* non-fatal */ }
            }
            if (brandLogo?.dataUrl) {
                try {
                    const fit = calcFitSize(brandLogo.width, brandLogo.height, 22, 8);
                    doc.setFillColor(255, 255, 255);
                    doc.roundedRect(rx + halfW - fit.w - 3, visY + 8.5, fit.w + 2, fit.h + 1.5, 1, 1, 'F');
                    doc.addImage(brandLogo.dataUrl, 'PNG', rx + halfW - fit.w - 2, visY + 9.2, fit.w, fit.h);
                } catch { /* non-fatal */ }
            }
        } else {
            // Single Centered Proposed Visual Frame with Brand Logo Badge
            doc.setFillColor(255, 255, 255);
            doc.setDrawColor(...palette.primaryRgb);
            doc.setLineWidth(0.35);
            doc.roundedRect(marginX, visY, usableW, visH, 1.5, 1.5, 'FD');
            doc.setFillColor(...palette.primaryRgb);
            doc.rect(marginX, visY, usableW, 7.5, 'F');
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(7.6);
            doc.setTextColor(255, 255, 255);
            const bannerLbl = `PROPOSED PRODUCT VISUAL — ${[entry.brandName, entry.brandModel].filter(Boolean).join(' · ') || 'SUBMITTED ITEM'}`;
            doc.text(tx.process(bannerLbl.toUpperCase()), marginX + 4, visY + 5.1);

            if (brandPhoto?.dataUrl) {
                try {
                    const fit = calcFitSize(brandPhoto.width, brandPhoto.height, usableW - 50, visH - 12);
                    doc.addImage(brandPhoto.dataUrl, 'JPEG', marginX + (usableW - fit.w) / 2, visY + 8.5 + ((visH - 10) - fit.h) / 2, fit.w, fit.h);
                } catch { /* non-fatal */ }
            } else {
                doc.setFont('helvetica', 'normal');
                doc.setFontSize(8.5);
                doc.setTextColor(148, 163, 184);
                doc.text('Product Photograph / Cut Sheet Pending', pageW / 2, visY + visH / 2 + 2, { align: 'center' });
            }

            if (brandLogo?.dataUrl) {
                try {
                    const fit = calcFitSize(brandLogo.width, brandLogo.height, 30, 10);
                    doc.setFillColor(255, 255, 255);
                    doc.setDrawColor(...BORDER_COL);
                    doc.roundedRect(marginX + usableW - fit.w - 5, visY + 9.5, fit.w + 3, fit.h + 2, 1, 1, 'FD');
                    doc.addImage(brandLogo.dataUrl, 'PNG', marginX + usableW - fit.w - 3.5, visY + 10.5, fit.w, fit.h);
                } catch { /* non-fatal */ }
            }
        }

        // ── Technical Compliance & Comparison Table ──
        const specRows = [];
        if (model.showComparison) {
            specRows.push(['Original BOQ Specification\n(Specified)', tx.process(entry.originalDesc || 'As per BOQ schedule')]);
        }
        specRows.push(['Proposed Brand & Model\n(Submitted)', tx.process([entry.brandName, entry.brandModel].filter(Boolean).join(' — ') || 'Pending Brand Selection')]);
        if (entry.categoryPath) {
            specRows.push(['Category / Trade', tx.process(entry.categoryPath)]);
        }
        specRows.push(['Proposed Technical Spec\n(Submitted)', tx.process(entry.brandDesc || 'As per manufacturer technical datasheet')]);
        if (entry.finishSummary) {
            specRows.push(['Official Finishes / Palette', tx.process(entry.finishSummary)]);
        }
        specRows.push(['Quantity & Unit', `${formatQty(entry.qty)} ${tx.process(entry.unit)}${entry.rate > 0 ? `   (Unit Rate: ${model.currency} ${formatMoney(entry.rate)})` : ''}`]);
        specRows.push(['Origin / Warranty / Lead Time', tx.process(`${entry.origin}  |  ${entry.warranty}  |  ${entry.leadTime}`)]);

        autoTable(doc, {
            startY: visY + visH + 4,
            margin: { left: marginX, right: marginX, bottom: 16 },
            head: [['TECHNICAL COMPLIANCE PARAMETER', 'SPECIFIED VS. SUBMITTED DETAILS']],
            body: specRows,
            theme: 'grid',
            styles: {
                font: arabicLoaded ? 'Almarai' : 'helvetica',
                fontSize: 7.8,
                cellPadding: { top: 2.0, bottom: 2.0, left: 2.8, right: 2.8 },
                lineColor: BORDER_COL,
                lineWidth: 0.2,
                textColor: SLATE_TEXT,
                valign: 'top'
            },
            headStyles: {
                fillColor: palette.primaryRgb,
                textColor: WHITE,
                fontStyle: 'bold',
                fontSize: 8
            },
            columnStyles: {
                0: { cellWidth: 52, fillColor: SOFT_BG, fontStyle: 'bold', textColor: palette.primaryRgb },
                1: { cellWidth: usableW - 52 }
            },
            didParseCell: (d) => {
                if (d.section === 'body' && d.column.index === 1 && model.showComparison && d.row.index === 0) {
                    d.cell.styles.fillColor = [248, 250, 252];
                }
            }
        });

        // ── Consultant Review & Approval Stamp Box ──
        let appY = (doc.lastAutoTable?.finalY || 210) + 5;
        if (appY + 40 > pageH - 13) {
            doc.addPage();
            appY = 20;
        }

        doc.setFillColor(...SOFT_BG);
        doc.setDrawColor(...palette.primaryRgb);
        doc.setLineWidth(0.3);
        doc.roundedRect(marginX, appY, usableW, 38, 1.5, 1.5, 'FD');

        doc.setFillColor(...palette.primaryRgb);
        doc.rect(marginX, appY, usableW, 6.5, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.6);
        doc.setTextColor(255, 255, 255);
        doc.text('CONSULTANT / CLIENT REVIEW STATUS & APPROVAL SIGNATURES', marginX + 3, appY + 4.5);

        // Status checkboxes row
        const statuses = ['[  ] A - Approved', '[  ] B - Approved w/ Comments', '[  ] C - Revise & Resubmit', '[  ] D - Rejected'];
        const stW = (usableW - 6) / 4;
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7);
        doc.setTextColor(...SLATE_TEXT);
        statuses.forEach((st, i) => {
            doc.text(st, marginX + 3 + i * stW, appY + 12.2);
        });

        // 3 Signature cells
        const sigW = (usableW - 12) / 3;
        const sigLabels = ['Submitted By (Contractor)', 'Reviewed By (Consultant)', 'Approved By (Client / PM)'];
        sigLabels.forEach((lbl, i) => {
            const sx = marginX + 3 + i * (sigW + 3);
            doc.setFillColor(255, 255, 255);
            doc.setDrawColor(...BORDER_COL);
            doc.setLineWidth(0.2);
            doc.rect(sx, appY + 15.5, sigW, 20, 'FD');
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(6.8);
            doc.setTextColor(...palette.primaryRgb);
            doc.text(lbl, sx + 2, appY + 19.5);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(6.5);
            doc.setTextColor(...MUTED_TEXT);
            doc.text('Name: _______________________', sx + 2, appY + 25.5);
            doc.text('Sign & Date: _________________', sx + 2, appY + 32.5);
        });
    });

    // Footer on every MAS page
    const totalPages = doc.internal.getNumberOfPages();
    const footCompany = company?.website || company?.companyName || 'BOQ FLOW';
    for (let p = 1; p <= totalPages; p++) {
        doc.setPage(p);
        doc.setFillColor(...SOFT_BG);
        doc.rect(0, pageH - 10, pageW, 10, 'F');
        doc.setDrawColor(...BORDER_COL);
        doc.setLineWidth(0.2);
        doc.line(0, pageH - 10, pageW, pageH - 10);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7);
        doc.setTextColor(...MUTED_TEXT);
        doc.text('For Material Approval Submittal purposes only.', marginX, pageH - 3.8);
        tx.setFontFor(footCompany, 'normal');
        doc.text(`${tx.process(footCompany)}  |  Page ${p} of ${totalPages}`, pageW - marginX, pageH - 3.8, { align: 'right' });
    }

    doc.save(filename);
    return { ok: true, count: masItems.length, filename };
}

// ─────────────────────────────────────────────────────────────────────────────
// 6. RFQ BY BRAND (Supplier-Ready Per-Brand Excel Pack / ZIP)
// ─────────────────────────────────────────────────────────────────────────────

export async function exportInitialRfqByBrand({
    rows = [],
    allBrands = [],
    project = {},
    company = {},
    filenamePrefix = 'RFQ_By_Brand',
    isComparisonMatrix = false,
    tierData = null,
    getFinishes = null
} = {}) {
    const rawRows = (isComparisonMatrix && tierData) ? getBestSingleTierRows(tierData, rows) : rows;
    const cleanRows = (Array.isArray(rawRows) ? rawRows : [])
        .filter(r => !isSkippableRow(r))
        .map(r => {
            const finishes = Array.isArray(r.finishes) && r.finishes.length > 0
                ? r.finishes
                : (typeof getFinishes === 'function' ? getFinishes(r) : []);
            return { ...r, finishes };
        });

    if (cleanRows.length === 0) {
        alert('No data to export for Brand RFQ.');
        return { ok: false, count: 0 };
    }

    const { lightBgLogo } = resolveCompanyLogos(company);
    const meta = resolveProjectMeta(project, company, filenamePrefix);

    const res = await exportRfqByBrandFromTierRows(cleanRows, {
        allBrands,
        project: {
            ...project,
            projectName: meta.projectName,
            projectLocation: meta.location,
            projectNumber: meta.projectNumber,
            revision: meta.revision
        },
        companyName: company?.companyName || '',
        logoUrl: lightBgLogo,
        accentColor: company?.accentColor || '#0F3E67',
        secondaryColor: company?.secondaryColor || '#D97706',
        filenamePrefix
    });
    return { ok: true, ...res };
}
