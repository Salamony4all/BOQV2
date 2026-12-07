import React, { useState, useEffect, useRef, useMemo, useImperativeHandle, useEffectEvent, Fragment } from 'react';
import PlanPreview from './PlanPreview';
import { isPdfPlan } from '../utils/planPicture';
import AIPresentationModal from './AIPresentationModal';
import SpecialistModal from './SpecialistModal';
import CostingModal from './CostingModal';
import BrandDropdown from './BrandDropdown';
import RowCatalogSearchButton, { buildCatalogSearchIndex } from './RowCatalogSearchButton';
import MultiImageCell from './MultiImageCell';
import ImageGalleryModal from './ImageGalleryModal';
import DesignBuildButton from './DesignBuildButton';
import styles from '../styles/ValueEngineeredModal.module.css';
import mbs from '../styles/MultiBudgetModal.module.css';
import afStyles from '../styles/AutoFillSelectModal.module.css';
import { useCompanyProfile } from '../context/CompanyContext';
import { useProject } from '../context/ProjectContext';
import { useTheme } from '../context/ThemeContext';
import { getApiBase } from '../utils/apiBase';
import { getFullUrl } from '../utils/urlUtils';
import {
    exportInitialOfferPdf,
    exportInitialOfferExcel,
    exportInitialPresentationPptx,
    exportInitialPresentationPdf,
    exportInitialMasPdf,
    exportInitialRfqByBrand,
    sanitizeFileSlug
} from '../utils/offerInitialExports';
import { findDescColumn, cellImageUrls } from '../utils/boqUtils';
import { recategorizeBoqRows } from '../utils/boqGroupingUtils';
import { isHospitalityProject } from '../utils/hospitalityTier';
import {
    PROJECT_PALETTE_PRESETS,
    resolveItemFinishes,
    getBrandFinishOptions,
    formatFinishSummary,
    resolveFitoutSkuCode
} from '../utils/officialBrandFinishes';
import {
    FURNITURE_SET_TYPES,
    createEmptySetComponent,
    computeSetParentRollup,
    getSetTypeMeta,
    buildSetComponentMatchQuery,
    convertRowToSet,
    isSystemSetType,
    isMatchedSetItem,
    describeSetItemPrice,
    hasSingleAlternative,
    applySetPlanToRow,
    refreshRowSetPlan,
    summarizeSetOption,
    activateSetOption,
    revertSetToSingle,
    dismissSetOption,
    changeRowSetType,
    withSetOptionItems,
    applyCostingToRowAlternates
} from '../utils/furnitureSetUtils';

const API_BASE = getApiBase();

const VE_UI_CONFIG = {
    labels: {
        desking: 'Desking & Tables',
        seating: 'Task Seating',
        softSeating: 'Soft & Modular Seating',
        beds: 'Bedding & Bedroom',
        lockers: 'Lockers & Steel Storage',
        accessories: 'Accessories, Decor, Lighting & Bins',
        custom: 'Customized Items (Local Vendors)'
    },
    hints: {
        desking: 'Preferred: Narbutas — desks, workstations, meeting & conference tables',
        seating: 'Preferred: Narbutas — task chairs, executive & visitor chairs',
        softSeating: 'Preferred: B&T Design — sofas, modular & lounge seating, armchairs',
        beds: 'Preferred: Raha Oman — beds, mattresses, pillows & bedroom furniture',
        lockers: 'Preferred: Hadid Oman — steel lockers, staff lockers & metal cupboards',
        accessories: 'Preferred: IKEA / Home Centre — decor, lighting, bins & accessories',
        custom: 'Preferred: Local GCC Joinery / Custom Fabrication — bespoke counters & millwork'
    },
    defaults: {
        desking: 'Narbutas',
        seating: 'Narbutas',
        softSeating: 'B&T Design',
        beds: 'Raha',
        lockers: 'HADID',
        accessories: 'IKEA',
        custom: 'Custom Fabrication'
    }
};

const GCC_VIRTUAL_BRANDS = [
    { name: 'Raha', origin: 'Oman', budgetTier: 'mid', websiteUrl: 'https://www.rahaoman.com', products: [] },
    { name: 'HADID', origin: 'Oman', budgetTier: 'budgetary', websiteUrl: 'https://www.hadid.com', products: [] },
    { name: 'IKEA', origin: 'GCC / Oman', budgetTier: 'budgetary', websiteUrl: 'https://www.ikea.com/om/en', products: [] },
    { name: 'Home Centre', origin: 'GCC / Oman', budgetTier: 'budgetary', websiteUrl: 'https://www.homecentre.com/om/en', products: [] },
    { name: 'Danube Home', origin: 'GCC / Oman', budgetTier: 'budgetary', websiteUrl: 'https://oman.danubehome.com', products: [] },
    { name: 'Custom Fabrication', origin: 'Local Oman / GCC', budgetTier: 'mid', websiteUrl: '', products: [] }
];

/** Optional fast visual lookup via Auto Browser extension's residential Lens session (no-op if not installed). */
async function requestExtensionLensCandidates(imageUrl, timeoutMs = 3200) {
    if (!imageUrl || typeof window === 'undefined') return [];
    if (document.documentElement?.getAttribute('data-auto-browser-extension-installed') !== 'true') return [];
    return new Promise((resolve) => {
        const requestId = `lens_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        const timer = window.setTimeout(() => {
            window.removeEventListener('message', onMsg);
            resolve([]);
        }, timeoutMs);
        const onMsg = (ev) => {
            if (ev.source !== window || !ev.data || ev.data.source !== 'auto-browser-extension' || ev.data.requestId !== requestId) return;
            window.clearTimeout(timer);
            window.removeEventListener('message', onMsg);
            const matches = ev.data?.result?.matches || ev.data?.result?.visualMatches || [];
            resolve(Array.isArray(matches) ? matches.slice(0, 6) : []);
        };
        window.addEventListener('message', onMsg);
        try {
            window.postMessage({ source: 'auto-browser-app', requestId, action: 'lensVisualMatch', args: { imageUrl } }, '*');
        } catch {
            window.clearTimeout(timer);
            window.removeEventListener('message', onMsg);
            resolve([]);
        }
    });
}

const VE_TABLE_HEADER = ['#', 'Image', 'Description', 'Brand', 'Model', 'Qty', 'Unit', 'Rate', 'Amount'];
/** Catalogue prices as they are (VAT 5%), for a one-click run started without costing factors. */
const CATALOGUE_PRICES = { profit: 0, freight: 0, customs: 0, installation: 0, vat: 5, fromCurrency: 'USD', toCurrency: 'USD', exchangeRate: 1 };

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const batch = async (items, limit, fn) => {
    for (let i = 0; i < items.length; i += limit) {
        const chunk = items.slice(i, i + limit);
        await Promise.all(chunk.map(fn));
    }
};

const isHeaderRow = (desc, row = {}) => {
    if (!desc || desc.trim() === '') return true;
    const normalized = desc.trim().toLowerCase();
    if (/^\[.*?\]/.test(normalized)) return false;
    const hasData = String(row.qty || '').trim() || String(row.unit || '').trim();
    if (hasData) return false;
    const exactHeaders = ['item', 'description', 'desc', 'quantity', 'qty', 'unit', 'uom', 'rate', 'price', 'total', 'amount', 's.n.', 'sn', 'sr.no', 'id', 'ref', 'area', 'specification', 'remarks', 'location', 'subtotal', 'total amount', 'grand total', 'net total'];
    if (exactHeaders.some(kw => normalized === kw || normalized.startsWith(kw + ' '))) return true;
    if (/^(location|area|floor|block|zone|room|item\s*no|s\.no|ref)$/i.test(normalized)) return true;
    if (/^(group|type|section|category|list)\s+of\s/i.test(normalized)) return true;
    return false;
};

export default function ValueEngineeredModal({
    isOpen, onClose, originalTables, allBrands = [], onApplyFlow, onApply,
    onUploadBoq, onUploadPlan, planPreviewUrl, planPreviewType, planPreviewName,
    seededItems, ref
}) {
    const profile = useCompanyProfile();
    const { aiSettings } = profile;
    const { project, projectMeta, openProjectSettings } = useProject();
    const { theme } = useTheme();

    const [rows, setRows] = useState([]);
    const [recategorizeMode, setRecategorizeMode] = useState('original');
    const groupedRows = useMemo(() => recategorizeBoqRows(rows, recategorizeMode), [rows, recategorizeMode]);
    const workableRowCount = useMemo(
        () => rows.filter(r => !isHeaderRow(r.description, r) && !r.isTotalRow).length,
        [rows]
    );
    const rowsRef = useRef(rows);
    // A hotel BOQ (guest rooms, headboards, luggage racks, "184 KEYS"): matching keeps to
    // mid-to-high range makers (src/utils/hospitalityTier.js).
    const projectTypeOf = () => (isHospitalityProject((rowsRef.current || []).map(r => r?.description)) ? 'hospitality' : undefined);
    useEffect(() => { rowsRef.current = rows; }, [rows]);
    const lastLoadedTablesRef = useRef(null);

    const [localBrands, setLocalBrands] = useState(allBrands || []);
    useEffect(() => {
        if (allBrands && allBrands.length > 0) {
            setLocalBrands(allBrands);
        }
    }, [allBrands]);

    const [openBrandDropdown, setOpenBrandDropdown] = useState(null);
    const [previewImage, setPreviewImage] = useState(null);
    const [previewLogo, setPreviewLogo] = useState(null);
    const [previewBrand, setPreviewBrand] = useState('');
    const [previewModel, setPreviewModel] = useState('');
    const [galleryModal, setGalleryModal] = useState({
        isOpen: false,
        images: [],
        initialIndex: 0,
        title: '',
        subtitle: '',
        brandLogo: null,
        brandName: null
    });
    const [planPreviewOpen, setPlanPreviewOpen] = useState(false);
    const [specialistData, setSpecialistData] = useState(null);
    const [enrichingRowId, setEnrichingRowId] = useState(null);
    const [lensMatchingRowId, setLensMatchingRowId] = useState(null);
    const [matchingSetRowId, setMatchingSetRowId] = useState(null);
    const [setExportMode, setSetExportMode] = useState('lump_sum');
    const [exportSetOptions, setExportSetOptions] = useState(false);
    const [matchingOptionRowId, setMatchingOptionRowId] = useState(null);
    const [projectPalette, setProjectPalette] = useState('auto');
    const [openFinishPopoverKey, setOpenFinishPopoverKey] = useState(null);
    const [isCostingOpen, setIsCostingOpen] = useState(false);
    const [costingFactors, setCostingFactors] = useState(null);
    const [includeOriginalComparison, setIncludeOriginalComparison] = useState(true);
    const [exportingFormat, setExportingFormat] = useState(null);

    const [isConfigOpen, setIsConfigOpen] = useState(false);
    const [brandMode, setBrandMode] = useState('auto_detect');
    const [globalBrand, setGlobalBrand] = useState('');
    const [categoryBrands, setCategoryBrands] = useState({ ...VE_UI_CONFIG.defaults });

    const [isDragging, setIsDragging] = useState(false);
    const boqInputRef = useRef(null);
    const planInputRef = useRef(null);

    const [isRunning, setIsRunning] = useState(false);
    const [activeRunMode, setActiveRunMode] = useState(null);
    const [aiStatus, setAiStatus] = useState({ active: false, status: 'idle', currentItem: null, brand: '', model: '', image: null, minimized: false });
    const [batchResult, setBatchResult] = useState(null);
    const [progress, setProgress] = useState({ current: 0, total: 0 });
    const [swarm, setSwarm] = useState(null); // { lanes: { desking: { status, currentItem, progress, brand }, ... } }
    const [pendingSeed, setPendingSeed] = useState(false);
    // 1-Click Auto Detect started from the table viewer (runAutoDetect, through the ref): it runs
    // here with the modal open or closed, reports its progress, and hands the offer over once
    // the last row is in.
    const backgroundRef = useRef(null);
    const [backgroundDone, setBackgroundDone] = useState(null);

    useEffect(() => {
        console.log(`[VE Modal] Rendered with ${localBrands?.length || 0} brands`);
        if (localBrands?.length > 0) {
            console.log('[VE Modal] Brand names sample:', localBrands.map(b => b.name).filter(Boolean).slice(0, 5), '...');
        }
    }, [localBrands, isOpen]);

    useEffect(() => {
        if (pendingSeed) {
            if (originalTables && originalTables.length > 0) {
                setRecategorizeMode(originalTables[0]?.recategorizeMode || 'original');
                setRows(buildBoqRows(originalTables));
                setPendingSeed(false);
            } else if (seededItems && seededItems.length > 0) {
                const planRows = seededItems.map((item, i) => attachAutoSetMeta({
                    id: Date.now() + i, sn: i + 1, imageRef: null,
                    brandImage: '', brandDesc: '', description: String(item.description || '').replace(/^(\s*\[[^\]]+\]\s*)+/, '').trim(),
                    code: item.code || '', location: item.location || '', scope: item.scope || '', categoryHint: item.categoryHint || '',
                    qty: item.qty, unit: item.unit, rate: '', amount: '', basePrice: 0,
                    selectedBrand: '', selectedMainCat: '', selectedSubCat: '', selectedFamily: '', selectedModel: '', selectedModelUrl: '', aiStatus: 'idle'
                }));
                setRecategorizeMode('item');
                setRows(planRows);
                setPendingSeed(false);
            }
        }
    }, [originalTables, seededItems, pendingSeed]);

    // Applies the set plan to a loaded row: workstations / L-shape desks / folding-table groups become
    // active sets, a single conference / meeting table gets its "set of folding tables" option.
    const attachAutoSetMeta = (baseRow) => applySetPlanToRow(baseRow);
    const parseMoneyVal = (v) => {
        if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
        const cleaned = String(v ?? '').replace(/[^0-9.-]/g, '');
        const n = parseFloat(cleaned);
        return Number.isFinite(n) ? n : 0;
    };

    const buildBoqRows = (tables) => {
        if (!tables || tables.length === 0) return [];
        const sourceTable = tables[0];
        const header = sourceTable.header || [];
        const findCol = (regex) => header.findIndex(h => h && regex.test(String(h)));

        let idxDesc = findDescColumn(header, sourceTable.rows);
        let idxQty = findCol(/^(?!.*(rate|price|amount)).*(qty|quantity)/i);
        if (idxQty === -1) idxQty = findCol(/qty|quantity/i);
        const idxUnit = findCol(/^(?!.*(rate|price|cost|amount|total)).*(?:\bunit\b|uom|u\.o\.m\.?|u\.m\.?)/i);
        const idxRate = findCol(/rate|price/i);
        const idxLoc = findCol(/^(location|room|zone|area|area\s*of\s*work)$/i);
        const idxScope = findCol(/^scope$/i);
        const idxCode = findCol(/^(code|item\s*code|bill\s*item|item\s*no\.?|tag)$/i);
        let idxTotal = findCol(/^(?!.*(qty|quantity)).*(total|amount)/i);
        if (idxTotal === -1) idxTotal = findCol(/amount|total/i);

        const getVal = (row, idx) => {
            if (idx === -1 || !row.cells?.[idx]) return '';
            const cell = row.cells[idx];
            if (cell.richText && Array.isArray(cell.richText)) return cell.richText.map(t => t.text || '').join('').trim();
            const v = cell.value;
            if (v === null || v === undefined) return '';
            if (typeof v === 'object') {
                if (v.text) return String(v.text).trim();       // Hyperlink
                if (v.result !== undefined) return String(v.result).trim(); // Formula
                return '';
            }
            return String(v).trim();
        };

        return sourceTable.rows.map((row, i) => {
            if (!row || !row.cells || row.isHeader || row.isSummary) return null;
            const imageRefs = cellImageUrls(row);

            let rawDesc = getVal(row, idxDesc).replace(/^(\s*\[[^\]]+\]\s*)+/, '').trim();
            const extraParts = [];

            // If table has added specification columns (e.g. Type, Finish, Supplier, Size), append them — excluding Location/Scope/Code metadata
            if (row.cells && row.cells.length > 0) {
                row.cells.forEach((cell, cIdx) => {
                    if (cIdx !== idxDesc && cIdx !== idxQty && cIdx !== idxUnit && cIdx !== idxRate && cIdx !== idxTotal && cIdx !== idxLoc && cIdx !== idxScope && cIdx !== idxCode) {
                        const h = header[cIdx] || '';
                        const val = getVal(row, cIdx);
                        // A serial-number column ("S.N", "S.No.", "Sr. No", "#") is not part of the item.
                        const hKey = String(h).toLowerCase().replace(/[\s.#:_-]/g, '');
                        const isSerial = !hKey ? /^\d{1,4}$/.test(val) : /^(sl|sn|no|sno|slno|srno|sr|serial|serialno|itemno)$/.test(hKey);
                        if (val && !isSerial && !['BOQ_ONLY', 'PASS', 'SPEC_NOT_MATCHED'].includes(val) && !rawDesc.toLowerCase().includes(val.toLowerCase())) {
                            if (h && !/^(sl|sn|no|image|ref|location|scope|zone|area|code|tag)$/i.test(h)) {
                                extraParts.push(`${h}: ${val}`);
                            } else if (val.startsWith('http') || (val.length > 5 && !/^(location|scope|code)$/i.test(h))) {
                                extraParts.push(val);
                            }
                        }
                    }
                });
            }

            if (extraParts.length > 0) {
                rawDesc = [rawDesc, ...extraParts].filter(Boolean).join(' | ');
            }

            return attachAutoSetMeta({
                id: Date.now() + i, sn: i + 1, imageRef: imageRefs[0] || null, imageRefs, brandImage: '', brandDesc: '',
                description: rawDesc, qty: getVal(row, idxQty), unit: getVal(row, idxUnit),
                location: getVal(row, idxLoc), scope: getVal(row, idxScope), code: getVal(row, idxCode),
                rate: getVal(row, idxRate), amount: getVal(row, idxTotal),
                selectedBrand: '', selectedMainCat: '', selectedSubCat: '', selectedFamily: '', selectedModel: '', selectedModelUrl: '',
                basePrice: 0,
                aiStatus: 'idle'
            });
        }).filter(Boolean);
    };

    /** The rows the modal starts from: the plan's items, else the extracted table. */
    const startingRows = () => {
        if (seededItems && seededItems.length > 0) {
            const planRows = seededItems.map((item, i) => {
                const rawDesc = String(item.description || item.Description || '').replace(/^(\s*\[[^\]]+\]\s*)+/, '').trim();
                const loc = item.location || item.Location || 'General';
                return attachAutoSetMeta({
                    id: Date.now() + i, sn: i + 1, imageRef: null,
                    brandImage: '', brandDesc: '', description: rawDesc,
                    code: item.code || '',
                    location: loc,
                    scope: item.scope || item.Scope || '',
                    categoryHint: item.categoryHint || '',
                    qty: item.qty ?? item.QTY ?? 1, unit: item.unit || item.Unit || 'Nos', rate: '', amount: '', basePrice: 0,
                    selectedBrand: '', selectedMainCat: '', selectedSubCat: '', selectedFamily: '', selectedModel: '', selectedModelUrl: '', aiStatus: 'idle'
                });
            });
            return { rows: planRows, mode: 'item' };
        }
        if (originalTables && originalTables.length > 0) {
            return { rows: buildBoqRows(originalTables), mode: originalTables[0]?.recategorizeMode || 'original' };
        }
        return { rows: [], mode: 'original' };
    };

    const loadDataIntoRows = () => {
        const start = startingRows();
        setRecategorizeMode(start.mode);
        setRows(start.rows);
    };

    useEffect(() => {
        // Rows of a one-click run in progress are not reloaded under it.
        if (!isOpen || backgroundRef.current) return;
        const tablesChanged = originalTables && originalTables !== lastLoadedTablesRef.current;
        const shouldLoad = rows.length === 0 || tablesChanged;
        if (shouldLoad) {
            if ((seededItems && seededItems.length > 0) || (originalTables && originalTables.length > 0)) {
                loadDataIntoRows();
                lastLoadedTablesRef.current = originalTables;
            }
        }
    }, [isOpen, seededItems, originalTables]);

    const handleFileSelect = (files) => {
        if (!files || files.length === 0) return;
        setPendingSeed(true);
        if (onUploadBoq) onUploadBoq(files[0]);
    };

    const handleDrop = (e) => {
        e.preventDefault();
        setIsDragging(false);
        const files = e.dataTransfer.files;
        if (files.length > 0) {
            setPendingSeed(true);
            if (onUploadBoq) onUploadBoq(files[0]);
        }
    };

    const handleUploadBoqTrigger = () => { setPendingSeed(true); if (boqInputRef.current) boqInputRef.current.click(); };
    const handleUploadPlanTrigger = () => { setPendingSeed(true); if (planInputRef.current) planInputRef.current.click(); };

    const handleGenerateFromBoq = () => {
        if ((!originalTables || originalTables.length === 0) && (!seededItems || seededItems.length === 0)) {
            alert("No extracted data found. Please Upload a BOQ or Plan first.");
            return;
        }
        loadDataIntoRows();
    };

    const handleCreateNewBoq = () => {
        const emptyRows = Array(10).fill().map((_, i) => ({
            id: Date.now() + i, sn: i + 1, imageRef: null,
            brandImage: '', brandImages: [], brandDesc: '', description: '', qty: '', unit: 'Nos', rate: '', amount: '', basePrice: 0,
            selectedBrand: '', selectedMainCat: '', selectedSubCat: '', selectedFamily: '', selectedModel: '', selectedModelUrl: '',
            setType: 'single', setItems: [], setExpanded: false,
            aiStatus: 'idle'
        }));
        setRecategorizeMode('original');
        setRows(emptyRows);
    };

    /** The rows costed with these factors, and the offer they make (for Apply, and for a 1-Click run). */
    const buildVeOffer = (sourceRows, factors) => {
        const markup = 1 + (factors.profit + factors.freight + factors.customs + factors.installation) / 100;
        const costMultiplier = markup * factors.exchangeRate;

        const updatedRows = sourceRows.map(sourceRow => {
            // Inactive alternates (set option / single-item snapshot) are costed with the same factors
            const row = applyCostingToRowAlternates(sourceRow, costMultiplier);
            if (row.setType && row.setType !== 'single' && Array.isArray(row.setItems) && row.setItems.length > 0) {
                const costedSubItems = row.setItems.map(sub => {
                    const subBase = parseFloat(sub.basePrice) || 0;
                    if (subBase > 0) {
                        const costedSubRate = subBase * markup * factors.exchangeRate;
                        const subQty = parseFloat(sub.qty) || 0;
                        return {
                            ...sub,
                            rate: costedSubRate.toFixed(2),
                            amount: (costedSubRate * subQty).toFixed(2)
                        };
                    }
                    return sub;
                });
                const rolled = computeSetParentRollup(row, costedSubItems);
                if (rolled.basePrice && rolled.basePrice > 0 && !costedSubItems.some(s => parseFloat(s.basePrice) > 0)) {
                    const costedPrice = rolled.basePrice * markup * factors.exchangeRate;
                    const finalAmount = (costedPrice * (parseFloat(rolled.qty) || 1)).toFixed(2);
                    return { ...rolled, rate: costedPrice.toFixed(2), amount: finalAmount };
                }
                return rolled;
            }
            if (row.basePrice && row.basePrice > 0) {
                const costedPrice = row.basePrice * markup * factors.exchangeRate;
                const finalAmount = (costedPrice * (parseFloat(row.qty) || 0)).toFixed(2);
                return { ...row, rate: costedPrice.toFixed(2), amount: finalAmount };
            }
            return row;
        });

        const exportRows = recategorizeBoqRows(updatedRows, recategorizeMode);
        const formattedRows = exportRows.flatMap((row, idx) => {
            const parentSn = String(row.sn || idx + 1);
            const rawRowAmt = row.amount && row.amount !== 'NaN' ? row.amount : '';
            const amount = rawRowAmt || (parseMoneyVal(row.qty) * parseMoneyVal(row.rate)).toFixed(2);
            const isSetRow = row.setType && row.setType !== 'single' && Array.isArray(row.setItems) && row.setItems.length > 0;
            const parentImages = (isSetRow && row.brandImages?.length)
                ? row.brandImages.map(u => ({ url: u }))
                : (row.brandImage
                    ? [{ url: row.brandImage }]
                    : (row.imageRefs?.length ? row.imageRefs : (row.imageRef ? [row.imageRef] : [])).map(u => ({ url: u })));

            const parentExport = {
                // the BOQ line's own words (sizes, kind) for Design & Build to match drawn furniture
                sourceDescription: row.description || '',
                // chosen model and its page, for Design & Build's FF&E schedule and catalogue links
                selectedModel: row.selectedModel || '',
                productUrl: row.selectedModelUrl || '',
                location: row.location || '',
                scope: row.scope || '',
                code: row.code || '',
                finishes: getRowEffectiveFinishes(row),
                finishSummary: formatFinishSummary(getRowEffectiveFinishes(row)),
                categoryHint: row.categoryHint || '',
                selectedBrand: row.selectedBrand || '',
                selectedMainCat: row.selectedMainCat || '',
                selectedSubCat: row.selectedSubCat || '',
                ...(row.modelGlbUrl ? { modelGlbUrl: row.modelGlbUrl } : {}),
                ...(row.modelGlbDimensionsM ? { modelGlbDimensionsM: row.modelGlbDimensionsM } : {}),
                sectionLabel: row.sectionLabel || '',
                sectionCategory: row.sectionCategory || '',
                sectionSubheader: row.sectionSubheader || '',
                submissionTitle: row.submissionTitle || '',
                setType: row.setType || 'single',
                setItems: isSetRow ? row.setItems : undefined,
                cells: [
                    { value: parentSn },
                    {
                        value: '',
                        image: (isSetRow && row.brandImages?.[0]) || row.brandImage || row.imageRef,
                        images: parentImages
                    },
                    { value: row.brandDesc || row.description || 'N/A' },
                    { value: row.selectedBrand || '' },
                    { value: row.selectedModel || '' },
                    { value: String(row.qty || '0') },
                    { value: String(row.unit || 'Nos') },
                    { value: String(row.rate || '0') },
                    { value: String(isNaN(parseFloat(amount)) ? '0' : amount) }
                ]
            };

            // Optional line for the row's inactive alternative (set option below a single item,
            // or the single item kept beside an active set). Never counted in totals.
            const optionExports = [];
            if (exportSetOptions) {
                const rowMeta = {
                    location: row.location || '',
                    scope: row.scope || '',
                    code: row.code || '',
                    categoryHint: row.categoryHint || '',
                    sectionLabel: row.sectionLabel || '',
                    sectionCategory: row.sectionCategory || '',
                    sectionSubheader: row.sectionSubheader || '',
                    submissionTitle: row.submissionTitle || '',
                    isOptionRow: true
                };
                const optionSummary = !isSetRow && row.setOption ? summarizeSetOption(row.setOption, row.qty) : null;
                if (optionSummary && optionSummary.matchedCount > 0) {
                    const optionLines = row.setOption.items.map(it =>
                        `• ${it.qty || 1} ${it.unit || 'Nos'} × ${[it.selectedBrand, it.selectedModel].filter(Boolean).join(' — ') || it.label}`
                    );
                    optionExports.push({
                        ...rowMeta,
                        selectedBrand: optionSummary.brands[0] || '',
                        selectedMainCat: optionSummary.typeLabel,
                        selectedSubCat: `${optionSummary.itemCount} Components`,
                        finishes: resolveItemFinishes({
                            brand: optionSummary.brands[0] || '',
                            model: optionSummary.models[0] || '',
                            description: optionSummary.label || '',
                            category: optionSummary.typeLabel || ''
                        }, projectPalette),
                        cells: [
                            { value: `${parentSn} (Option)` },
                            { value: '', image: optionSummary.images[0] || null, images: optionSummary.images.map(u => ({ url: u })) },
                            { value: [`OPTION for item ${parentSn} — ${optionSummary.label}`, ...optionLines].join('\n') },
                            { value: optionSummary.brands.join(' / ') },
                            { value: optionSummary.models.join(' + ') },
                            { value: String(row.qty || '1') },
                            { value: 'Set' },
                            { value: optionSummary.hasPrice ? optionSummary.ratePerSet.toFixed(2) : '0' },
                            { value: 'Optional' }
                        ]
                    });
                } else if (isSetRow && hasSingleAlternative(row)) {
                    const alt = row.singleAlt;
                    optionExports.push({
                        ...rowMeta,
                        selectedBrand: alt.selectedBrand || '',
                        selectedMainCat: alt.selectedMainCat || '',
                        selectedSubCat: alt.selectedSubCat || '',
                        cells: [
                            { value: `${parentSn} (Option)` },
                            { value: '', image: alt.brandImage || null, images: alt.brandImage ? [{ url: alt.brandImage }] : [] },
                            { value: `OPTION for item ${parentSn} — Single item: ${alt.brandDesc || [alt.selectedBrand, alt.selectedModel].filter(Boolean).join(' — ')}` },
                            { value: alt.selectedBrand || '' },
                            { value: alt.selectedModel || '' },
                            { value: String(row.qty || '1') },
                            { value: String(row.unit || 'Nos') },
                            { value: String(alt.rate || '0') },
                            { value: 'Optional' }
                        ]
                    });
                }
            }

            if (!isSetRow || setExportMode !== 'include_sub_items') {
                return [parentExport, ...optionExports];
            }

            const subExports = row.setItems.map((sub, sIdx) => {
                const subFinishes = getRowEffectiveFinishes(sub, row);
                return {
                    location: row.location || '',
                    scope: row.scope || '',
                    code: sub.code || row.code || '',
                    finishes: subFinishes,
                    finishSummary: formatFinishSummary(subFinishes),
                    categoryHint: row.categoryHint || '',
                    selectedBrand: sub.selectedBrand || '',
                    selectedMainCat: sub.selectedMainCat || '',
                    selectedSubCat: sub.selectedSubCat || '',
                    sectionLabel: row.sectionLabel || '',
                    sectionCategory: row.sectionCategory || '',
                    sectionSubheader: row.sectionSubheader || '',
                    submissionTitle: row.submissionTitle || '',
                    isSetSubItem: true,
                    cells: [
                        { value: `${parentSn}.${sIdx + 1}` },
                        {
                            value: '',
                            image: sub.brandImage || null,
                            images: sub.brandImage ? [{ url: sub.brandImage }] : []
                        },
                        { value: `↳ ${sub.label || sub.description}${sub.brandDesc ? ` — ${sub.brandDesc}` : ''}` },
                        { value: sub.selectedBrand || '' },
                        { value: sub.selectedModel || '' },
                        { value: String(sub.qty || '1') },
                        { value: String(sub.unit || 'Nos') },
                        { value: String(sub.rate || '0') },
                        { value: 'Included' }
                    ]
                };
            });

            return [parentExport, ...subExports, ...optionExports];
        });

        const formattedData = {
            costingFactors: factors,
            recategorizeMode,
            setExportMode,
            exportSetOptions,
            tables: [{
                sheetName: `Value Engineered Offer`,
                header: VE_TABLE_HEADER,
                columnCount: 9,
                recategorizeMode,
                rows: formattedRows
            }]
        };
        return { updatedRows, formattedData };
    };

    const applyProjectPalette = (paletteId) => {
        setProjectPalette(paletteId);
        setOpenFinishPopoverKey(null);
        setRows(prev => prev.map(r => {
            if (!r || isHeaderRow(r.description, r) || r.isTotalRow) return r;
            const nextFinishes = resolveItemFinishes({
                brand: r.selectedBrand || '',
                code: r.code || r.skuCode || '',
                model: r.selectedModel || '',
                description: r.brandDesc || r.description || '',
                category: r.selectedMainCat || r.categoryHint || ''
            }, paletteId, { forcePalette: true });
            const nextSetItems = Array.isArray(r.setItems) && r.setItems.length > 0
                ? r.setItems.map(sub => ({
                    ...sub,
                    finishes: resolveItemFinishes({
                        brand: sub.selectedBrand || r.selectedBrand || '',
                        code: sub.code || r.code || '',
                        model: sub.selectedModel || '',
                        description: sub.brandDesc || sub.description || sub.label || '',
                        category: sub.selectedMainCat || ''
                    }, paletteId, { forcePalette: true })
                }))
                : r.setItems;
            return { ...r, finishes: nextFinishes, setItems: nextSetItems };
        }));
    };

    const handleSelectFinishSwatch = (rowIdx, slotRole, swatch, subIdx = null) => {
        setRows(prev => prev.map((r, i) => {
            if (i !== rowIdx) return r;
            const patchList = (itemObj) => {
                const current = Array.isArray(itemObj.finishes) && itemObj.finishes.length > 0
                    ? itemObj.finishes
                    : resolveItemFinishes({
                        brand: itemObj.selectedBrand || r.selectedBrand || '',
                        code: itemObj.code || itemObj.skuCode || '',
                        model: itemObj.selectedModel || '',
                        description: itemObj.brandDesc || itemObj.description || itemObj.label || '',
                        category: itemObj.selectedMainCat || ''
                    }, projectPalette);
                const idx = current.findIndex(f => f.role === slotRole);
                const nextEntry = { role: slotRole, code: swatch.code, name: swatch.name, hex: swatch.hex };
                if (idx === -1) return [...current, nextEntry];
                return current.map((f, fi) => (fi === idx ? nextEntry : f));
            };
            if (subIdx !== null && Array.isArray(r.setItems)) {
                return {
                    ...r,
                    setItems: r.setItems.map((sub, si) => si === subIdx ? { ...sub, finishes: patchList(sub) } : sub)
                };
            }
            return { ...r, finishes: patchList(r) };
        }));
        setOpenFinishPopoverKey(null);
    };

    const getRowEffectiveFinishes = (itemObj, fallbackRow = null) => {
        if (Array.isArray(itemObj?.finishes) && itemObj.finishes.length > 0) return itemObj.finishes;
        if (!itemObj?.selectedBrand && !itemObj?.selectedModel && !itemObj?.code) return [];
        return resolveItemFinishes({
            brand: itemObj.selectedBrand || fallbackRow?.selectedBrand || '',
            code: itemObj.code || itemObj.skuCode || fallbackRow?.code || '',
            model: itemObj.selectedModel || '',
            description: itemObj.brandDesc || itemObj.description || itemObj.label || '',
            category: itemObj.selectedMainCat || ''
        }, projectPalette);
    };

    const handleApplyCosting = (factors) => {
        setCostingFactors(factors);
        setIsCostingOpen(false);

        const { updatedRows, formattedData } = buildVeOffer(rows, factors);
        setRows(updatedRows);

        if (onApplyFlow || onApply) {
            const applyFn = onApplyFlow || onApply;
            applyFn(formattedData);
            onClose();
        }
    };

    const buildVeInitialExportOptions = () => {
        const projSlug = sanitizeFileSlug(project?.projectName || planPreviewName || '', '');
        const baseSlug = ['ValueEngineered', projSlug].filter(Boolean).join('_');
        const parsedVat = parseFloat(project?.vatPercent);
        const effectiveCosting = costingFactors || {
            toCurrency: 'AED',
            vat: Number.isFinite(parsedVat) ? parsedVat : 5
        };
        return {
            rows,
            allBrands: localBrands,
            baseSlug,
            project: {
                ...project,
                projectName: project?.projectName || planPreviewName || 'Value Engineered Offer'
            },
            company: profile,
            costingFactors: effectiveCosting,
            recategorizeMode,
            setExportMode,
            exportSetOptions,
            includeComparison: includeOriginalComparison,
            getFinishes: getRowEffectiveFinishes
        };
    };

    const runVeInitialExport = async (key, fn, label) => {
        if (exportingFormat) return;
        if (!rows || rows.length === 0) return alert('No data to export');
        setExportingFormat(key);
        try {
            await fn();
        } catch (err) {
            console.error(`[ValueEngineered ${label}] Export failed:`, err);
            alert(`Failed to export ${label}: ${err?.message || 'Unknown error'}`);
        } finally {
            setExportingFormat(null);
        }
    };

    const handleVeExportPDF = () => runVeInitialExport('offer_pdf', () => {
        const opts = buildVeInitialExportOptions();
        return exportInitialOfferPdf({
            ...opts,
            title: 'Value Engineered Commercial Offer',
            filename: `${opts.baseSlug}_Offer.pdf`
        });
    }, 'Offer PDF');

    const handleVeExportExcel = () => runVeInitialExport('offer_excel', () => {
        const opts = buildVeInitialExportOptions();
        return exportInitialOfferExcel({
            ...opts,
            title: 'Value Engineered Commercial Offer',
            sheetName: 'Value Engineered Offer',
            filename: `${opts.baseSlug}_Offer.xlsx`
        });
    }, 'Offer Excel');

    const handleVeExportPPTX = () => runVeInitialExport('pptx', () => {
        const opts = buildVeInitialExportOptions();
        return exportInitialPresentationPptx({
            ...opts,
            title: 'Value Engineered Technical & Design Proposal',
            filename: `${opts.baseSlug}_Presentation.pptx`
        });
    }, 'Presentation PPTX');

    const handleVeExportPresentationPDF = () => runVeInitialExport('pres_pdf', () => {
        const opts = buildVeInitialExportOptions();
        return exportInitialPresentationPdf({
            ...opts,
            title: 'Value Engineered Technical & Design Proposal',
            filename: `${opts.baseSlug}_Presentation.pdf`
        });
    }, 'Presentation PDF');

    const handleVeExportMAS = () => runVeInitialExport('mas', () => {
        const opts = buildVeInitialExportOptions();
        return exportInitialMasPdf({
            ...opts,
            title: 'Value Engineered Material Approval Sheet (MAS)',
            filename: `${opts.baseSlug}_MAS.pdf`
        });
    }, 'MAS PDF');

    const handleVeExportRFQ = () => runVeInitialExport('rfq', () => {
        const opts = buildVeInitialExportOptions();
        return exportInitialRfqByBrand({
            ...opts,
            filenamePrefix: `RFQ_VE_By_Brand`
        });
    }, 'RFQ by Brand');

    useEffect(() => {
        if (isOpen) {
            // Only load data automatically if we don't have any rows yet
            if (rows.length === 0) {
                loadDataIntoRows();
            }
            // A one-click run from the table viewer goes on in the open modal.
            if (backgroundRef.current) return;

            setCostingFactors(null);
            setIsConfigOpen(false);
            setIsRunning(false);
            setActiveRunMode(null);
            setAiStatus({ active: false, status: 'idle', currentItem: null, brand: '', model: '', image: null, minimized: false });
            setBatchResult(null);
            setProgress({ current: 0, total: 0 });
            setSwarm(null);
        }
    }, [isOpen]); // Only trigger on modal open/close transitions

    const applyProductFieldChange = (target, field, value) => {
        const row = { ...target };

        if (field === 'catalogPick' && value?.product) {
            const { brand, brandName, product, mainCategory, subCategory, family, model } = value;
            const resolvedBrandName = brandName || brand?.name || product.brand || '';
            row.selectedBrand = resolvedBrandName;
            row.brandLogo = brand?.logo || localBrands.find(b => b.name === resolvedBrandName)?.logo || '';
            row.selectedMainCat = mainCategory || product.mainCategory || product.category || product.normalization?.category || '';
            row.selectedSubCat = subCategory || product.subCategory || product.normalization?.subCategory || '';
            row.selectedFamily = family || product.family || '';
            row.selectedModel = model || product.model || product.name || '';
            row.selectedModelUrl = product.productUrl || product.imageUrl || '';
            row.brandImage = product.imageUrl || '';
            row.brandDesc = product.description || product.name || row.selectedModel;
            row.code = product.skuCode || product.code || resolveFitoutSkuCode({ model: row.selectedModel, description: row.brandDesc }) || row.code || '';
            row.finishes = resolveItemFinishes({
                brand: row.selectedBrand,
                code: row.code,
                model: row.selectedModel,
                description: row.brandDesc || row.description,
                category: row.selectedMainCat,
                finishes: product.finishes
            }, projectPalette);
            const basePrice = parseFloat(product.price) || 0;
            if (basePrice > 0) {
                row.rate = basePrice.toFixed(2);
                row.basePrice = basePrice;
            }
            const qty = parseFloat(row.qty) || 0;
            if (qty > 0 && basePrice > 0) row.amount = (qty * basePrice).toFixed(2);
            if (!row.unit) row.unit = product.unit || 'Nos';
            row.aiStatus = 'success';
            return row;
        }

        if (field === 'selectedBrand') {
            row.selectedBrand = value;
            row.selectedMainCat = ''; row.selectedSubCat = ''; row.selectedFamily = ''; row.selectedModel = ''; row.selectedModelUrl = ''; row.brandImage = ''; row.brandDesc = ''; row.basePrice = 0;
            const brand = localBrands.find(b => b.name === value);
            row.brandLogo = brand?.logo || '';
        } else if (field === 'selectedMainCat') {
            row.selectedMainCat = value; row.selectedSubCat = ''; row.selectedFamily = ''; row.selectedModel = ''; row.selectedModelUrl = '';
        } else if (field === 'selectedSubCat') {
            row.selectedSubCat = value; row.selectedFamily = ''; row.selectedModel = ''; row.selectedModelUrl = '';
        } else if (field === 'selectedFamily') {
            row.selectedFamily = value; row.selectedModel = ''; row.selectedModelUrl = '';
        } else if (field === 'selectedModel') {
            const { model, url, rawUrl } = value;
            const lookupUrl = rawUrl !== undefined ? rawUrl : url;
            row.selectedModel = model;
            row.selectedModelUrl = lookupUrl || url;
            const brand = localBrands.find(b => b.name === row.selectedBrand);
            if (brand?.products) {
                let product = brand.products.find(p =>
                    p.model === model &&
                    ((p.productUrl && p.productUrl === lookupUrl) || (p.imageUrl && p.imageUrl === lookupUrl))
                ) || brand.products.find(p =>
                    (lookupUrl && ((p.productUrl && p.productUrl === lookupUrl) || (p.imageUrl && p.imageUrl === lookupUrl)))
                );
                if (!product) {
                    const candidates = brand.products.filter(p =>
                        (p.normalization?.category || p.mainCategory) === row.selectedMainCat &&
                        (!row.selectedSubCat || (p.normalization?.subCategory || p.subCategory) === row.selectedSubCat) &&
                        (!row.selectedFamily || !p.family || p.family === row.selectedFamily) &&
                        p.model === model
                    );
                    const fallbackCandidates = candidates.length > 0 ? candidates : brand.products.filter(p => p.model === model);
                    if (fallbackCandidates.length > 0) {
                        if (url && url.startsWith('model_')) {
                            const parts = url.split('_');
                            const possibleIndex = parts.length >= 3 ? parseInt(parts[parts.length - 1]) : NaN;
                            product = (!isNaN(possibleIndex) && fallbackCandidates[possibleIndex]) ? fallbackCandidates[possibleIndex] : fallbackCandidates[0];
                        } else {
                            product = fallbackCandidates[0];
                        }
                    }
                }
                if (product) {
                    row.brandDesc = product.description || product.model;
                    row.brandImage = product.imageUrl || '';
                    row.selectedModelUrl = product.productUrl || product.imageUrl || row.selectedModelUrl;
                    row.code = product.skuCode || product.code || resolveFitoutSkuCode({ model: product.model, description: product.description }) || row.code || '';
                    row.finishes = resolveItemFinishes({
                        brand: row.selectedBrand,
                        code: row.code,
                        model: product.model,
                        description: product.description || row.description,
                        category: product.mainCategory || row.selectedMainCat,
                        finishes: product.finishes
                    }, projectPalette);
                    const basePrice = parseFloat(product.price) || 0;
                    if (basePrice > 0) {
                        row.rate = basePrice.toFixed(2);
                        row.basePrice = basePrice;
                    }
                    const qty = parseFloat(row.qty) || 0;
                    if (qty > 0 && basePrice > 0) row.amount = (qty * basePrice).toFixed(2);
                    if (!row.unit) row.unit = 'Nos';
                }
            }
        } else {
            row[field] = value;
            if (field === 'qty' || field === 'rate') {
                const q = field === 'qty' ? parseMoneyVal(value) : parseMoneyVal(row.qty);
                const r = field === 'rate' ? parseMoneyVal(value) : parseMoneyVal(row.rate);
                row.amount = (q * r).toFixed(2);
                if (field === 'rate') {
                    row.basePrice = r;
                }
            }
        }

        const autoSelectNextLevel = (currentRow) => {
            const activeBrand = localBrands.find(b => b.name === currentRow.selectedBrand);
            if (!activeBrand || !activeBrand.products) return;
            const brandProducts = activeBrand.products;

            if (currentRow.selectedBrand && !currentRow.selectedMainCat) {
                const mainCats = Array.from(new Set(brandProducts.flatMap(p => [p.normalization?.category, p.mainCategory]).filter(Boolean))).filter(v => v !== 'null' && v !== 'undefined');
                if (mainCats && mainCats.length === 1) { currentRow.selectedMainCat = mainCats[0]; autoSelectNextLevel(currentRow); return; }
            }
            if (currentRow.selectedMainCat && !currentRow.selectedSubCat) {
                const matchingByMain = brandProducts.filter(p => (p.normalization?.category || p.mainCategory) === currentRow.selectedMainCat);
                const subCats = Array.from(new Set(matchingByMain.flatMap(p => [p.normalization?.subCategory, p.subCategory]).filter(Boolean))).filter(v => v !== 'null' && v !== 'undefined');
                if (subCats && subCats.length === 1) { currentRow.selectedSubCat = subCats[0]; autoSelectNextLevel(currentRow); return; }
            }
            if (currentRow.selectedSubCat && !currentRow.selectedFamily) {
                const matchingBySub = brandProducts.filter(p => (p.normalization?.category || p.mainCategory) === currentRow.selectedMainCat && (p.normalization?.subCategory || p.subCategory) === currentRow.selectedSubCat);
                const families = Array.from(new Set(matchingBySub.map(i => i.family).filter(Boolean))).filter(v => v !== 'null' && v !== 'undefined');
                if (families && families.length === 1) { currentRow.selectedFamily = families[0]; autoSelectNextLevel(currentRow); return; }
            }
        };

        if (['selectedBrand', 'selectedMainCat', 'selectedSubCat', 'selectedFamily'].includes(field)) {
            autoSelectNextLevel(row);
        }

        return row;
    };

    const handleVeCellChange = (rowIndex, field, value) => {
        setRows(prev => {
            const newRows = [...prev];
            const updatedRow = applyProductFieldChange(newRows[rowIndex], field, value);
            // If parent qty changed on a Set row, recompute rolled-up lump-sum amount
            if (field === 'qty' && updatedRow.setType && updatedRow.setType !== 'single' && updatedRow.setItems?.length > 0) {
                newRows[rowIndex] = computeSetParentRollup(updatedRow, updatedRow.setItems);
            } else {
                newRows[rowIndex] = updatedRow;
            }
            return newRows;
        });
    };

    const updateRowAt = (rowIndex, updater) => {
        setRows(prev => prev.map((r, i) => (i === rowIndex ? updater(r) : r)));
    };

    // 'single' keeps the set as the option below the row; any other type (re)builds the components
    const handleSetTypeChange = (rowIndex, newSetType) => updateRowAt(rowIndex, r => changeRowSetType(r, newSetType));

    // Single item ⇄ set alternative (both matches are kept, so switching is lossless)
    const handleUseSetOption = (rowIndex) => updateRowAt(rowIndex, r => activateSetOption(r));
    const handleUseSingleItem = (rowIndex) => updateRowAt(rowIndex, r => revertSetToSingle(r));
    const handleDismissSetOption = (rowIndex) => updateRowAt(rowIndex, r => dismissSetOption(r));
    const handleToggleOptionExpand = (rowIndex) => updateRowAt(rowIndex, r => (
        r.setOption ? { ...r, setOption: { ...r.setOption, expanded: !r.setOption.expanded } } : r
    ));
    const handleConvertToSet = (rowIndex) => updateRowAt(rowIndex, r => convertRowToSet(r));

    const handleToggleSetExpand = (rowIndex) => {
        setRows(prev => prev.map((r, i) => i === rowIndex ? { ...r, setExpanded: !r.setExpanded } : r));
    };

    const handleSetSubItemChange = (rowIndex, subIndex, field, value) => {
        setRows(prev => {
            const newRows = [...prev];
            const parent = { ...newRows[rowIndex] };
            const currentItems = Array.isArray(parent.setItems) ? [...parent.setItems] : [];
            if (!currentItems[subIndex]) return prev;

            const updatedSub = applyProductFieldChange(currentItems[subIndex], field, value);
            if (field === 'description') {
                updatedSub.label = value;
            }
            // A manually edited quantity replaces the parsed seat count used for cluster-size matching
            if (field === 'qty') {
                updatedSub.seatCount = undefined;
            }
            currentItems[subIndex] = updatedSub;
            newRows[rowIndex] = computeSetParentRollup(parent, currentItems);
            return newRows;
        });
    };

    const handleAddSetSubItem = (rowIndex, afterSubIndex = null) => {
        setRows(prev => {
            const newRows = [...prev];
            const parent = { ...newRows[rowIndex] };
            const currentItems = Array.isArray(parent.setItems) ? [...parent.setItems] : [];
            const insertAt = afterSubIndex !== null ? afterSubIndex + 1 : currentItems.length;
            const newItem = createEmptySetComponent(parent.id, currentItems.length, {
                label: `Component ${currentItems.length + 1}`,
                description: '',
                qty: '1',
                unit: 'Nos'
            });
            currentItems.splice(insertAt, 0, newItem);
            newRows[rowIndex] = computeSetParentRollup({ ...parent, setExpanded: true }, currentItems);
            return newRows;
        });
    };

    const handleRemoveSetSubItem = (rowIndex, subIndex) => {
        setRows(prev => {
            const newRows = [...prev];
            const parent = { ...newRows[rowIndex] };
            const nextItems = (parent.setItems || []).filter((_, i) => i !== subIndex);
            if (nextItems.length === 0) {
                newRows[rowIndex] = { ...revertSetToSingle(parent), setOption: null };
            } else {
                newRows[rowIndex] = computeSetParentRollup(parent, nextItems);
            }
            return newRows;
        });
    };

    const hydrateMatchedBrandIntoCatalog = (matchedBrand, finalModel, resolvedMainCat, resolvedSubCat, resolvedFamily, finalImageUrl, resolvedModelUrl, finalBasePrice, finalBrandDesc, result, match) => {
        if (!matchedBrand) return;
        setLocalBrands(prev => {
            const bLower = matchedBrand.toLowerCase().trim();
            const exists = prev.some(b => b && b.name && b.name.toLowerCase().trim() === bLower);
            if (exists) {
                return prev.map(b => {
                    if (!b || !b.name || b.name.toLowerCase().trim() !== bLower) return b;
                    const existingProds = b.products || [];
                    const modelNorm = finalModel.toLowerCase().trim();
                    const modelIdx = existingProds.findIndex(p => p && p.model && p.model.toLowerCase().trim() === modelNorm);
                    const hydratedEntry = {
                        model: finalModel,
                        family: resolvedFamily || 'Collection',
                        mainCategory: resolvedMainCat,
                        subCategory: resolvedSubCat,
                        imageUrl: finalImageUrl,
                        productUrl: resolvedModelUrl,
                        price: finalBasePrice,
                        description: finalBrandDesc
                    };
                    const updatedProducts = modelIdx === -1
                        ? [...existingProds, hydratedEntry]
                        : existingProds.map((p, idx) => idx !== modelIdx ? p : {
                            ...p,
                            imageUrl: finalImageUrl || p.imageUrl || '',
                            productUrl: resolvedModelUrl || p.productUrl || '',
                            price: finalBasePrice > 0 ? finalBasePrice : (p.price || 0),
                            description: (finalBrandDesc && !finalBrandDesc.startsWith('Specified Manufacturer:')) ? finalBrandDesc : (p.description || '')
                        });
                    return {
                        ...b,
                        logo: match.brandLogo || b.logo || result.newBrand?.logo || '',
                        products: updatedProducts
                    };
                });
            }
            return [...prev, {
                id: result.newBrand?.id || Date.now(),
                name: matchedBrand,
                logo: result.newBrand?.logo || match.brandLogo || '',
                budgetTier: 'mid',
                products: [{
                    model: finalModel,
                    family: resolvedFamily || 'Collection',
                    mainCategory: resolvedMainCat,
                    subCategory: resolvedSubCat,
                    imageUrl: finalImageUrl,
                    productUrl: resolvedModelUrl,
                    price: finalBasePrice,
                    description: finalBrandDesc
                }]
            }];
        });
    };

    const fetchAndResolveComponentMatch = async ({ description, qty, unit, existingRate = '', targetBrand = 'Auto', isAuto = true }) => {
        const sizeContext = [qty && `Qty: ${qty}`, unit && `Unit: ${unit}`].filter(Boolean).join(', ');
        const enrichedDesc = sizeContext ? `${description} | ${sizeContext}` : description;
        const endpoint = isAuto ? '/api/ve-match-auto' : '/api/ve-match';
        const payload = {
            description: enrichedDesc,
            qty,
            unit,
            providerModel: aiSettings?.model,
            projectType: projectTypeOf(),
            ...(!isAuto && targetBrand && targetBrand !== 'Auto' ? { brand: targetBrand } : {})
        };

        const response = await fetch(`${API_BASE}${endpoint}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const result = await response.json();

        if (result.status !== 'success' || !result.product) {
            return { ok: false, status: result.status === 'no_match' ? 'no_match' : 'error', result };
        }

        const match = result.product;
        const localBrand = localBrands.find(b => b.name && b.name.toLowerCase().trim() === String(match.brand || targetBrand).toLowerCase().trim())
            || localBrands.find(b => b.name && (b.name.toLowerCase().includes(String(match.brand || targetBrand).toLowerCase()) || String(match.brand || targetBrand).toLowerCase().includes(b.name.toLowerCase())));

        const matchedBrand = localBrand ? localBrand.name : (match.brand || targetBrand);
        let finalModel = match.model || '';
        let finalImageUrl = match.imageUrl || '';
        let finalBrandDesc = match.description || finalModel;
        let finalRate = parseFloat(match.price) > 0 ? parseFloat(match.price).toFixed(2) : (existingRate || '0.00');
        let finalBasePrice = parseFloat(match.price) || 0;
        let resolvedMainCat = match.mainCategory || '';
        let resolvedSubCat = match.subCategory || '';
        let resolvedFamily = match.family || '';
        let resolvedModelUrl = match.websiteUrl || match.productUrl || match.imageUrl || '';

        if (localBrand && localBrand.products && localBrand.products.length > 0) {
            const localProd = localBrand.products.find(p => p.model && p.model.toLowerCase().trim() === finalModel.toLowerCase().trim())
                || localBrand.products.find(p => p.model && (p.model.toLowerCase().includes(finalModel.toLowerCase()) || finalModel.toLowerCase().includes(p.model.toLowerCase())));
            if (localProd) {
                finalModel = localProd.model || finalModel;
                resolvedMainCat = resolvedMainCat || localProd.mainCategory || localProd.category || localProd.normalization?.category;
                resolvedSubCat = resolvedSubCat || localProd.subCategory || localProd.normalization?.subCategory;
                resolvedFamily = resolvedFamily || localProd.family;
                resolvedModelUrl = resolvedModelUrl || localProd.productUrl || localProd.websiteUrl || localProd.imageUrl;
                if (!finalImageUrl && localProd.imageUrl && !/img\.architonic\.com/i.test(localProd.imageUrl)) {
                    finalImageUrl = localProd.imageUrl || (localProd.images && localProd.images[0]) || finalImageUrl;
                }
                if (localProd.description && (!finalBrandDesc || finalBrandDesc.startsWith('Specified Manufacturer:') || localProd.description.length > finalBrandDesc.length)) {
                    finalBrandDesc = localProd.description;
                }
                if (parseFloat(finalRate) <= 0 && localProd.price > 0) {
                    finalRate = localProd.price.toFixed(2);
                    finalBasePrice = localProd.price;
                }
            }
        }

        hydrateMatchedBrandIntoCatalog(
            matchedBrand, finalModel, resolvedMainCat, resolvedSubCat, resolvedFamily,
            finalImageUrl, resolvedModelUrl, finalBasePrice, finalBrandDesc, result, match
        );

        const qtyNum = parseFloat(qty) || 1;
        const rateNum = parseFloat(finalRate) || 0;
        return {
            ok: true,
            fields: {
                selectedBrand: matchedBrand,
                code: match.skuCode || match.code || resolveFitoutSkuCode({ model: finalModel, description: finalBrandDesc }) || '',
                selectedMainCat: resolvedMainCat,
                selectedSubCat: resolvedSubCat,
                selectedFamily: resolvedFamily,
                selectedModel: finalModel,
                selectedModelUrl: resolvedModelUrl,
                brandImage: finalImageUrl,
                brandLogo: match.brandLogo || localBrand?.logo || result.newBrand?.logo || '',
                brandDesc: finalBrandDesc || match.description || finalModel || '',
                finishes: resolveItemFinishes({
                    brand: matchedBrand,
                    code: match.skuCode || match.code || '',
                    model: finalModel,
                    description: finalBrandDesc || description,
                    category: resolvedMainCat,
                    finishes: match.finishes
                }, projectPalette),
                rate: finalRate,
                basePrice: finalBasePrice,
                amount: rateNum > 0 ? (qtyNum * rateNum).toFixed(2) : '',
                aiStatus: 'success',
                aiResult: { ...result, boqDescription: description, brand: matchedBrand }
            }
        };
    };

    // Resolves a system set (workstation / L-shape desk / folding-table set / conference set) as ONE
    // same-manufacturer system. preferredBrand softly prefers a brand in auto mode; catalogOnly skips AI fallbacks.
    const resolveWorkstationSetSystem = async ({ parentRow, setItems, targetBrand, isAuto, preferredBrand = '', catalogOnly = false }) => {
        try {
            const response = await fetch(`${API_BASE}/api/ve-match-workstation-set`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    parentDescription: parentRow.description || '',
                    components: setItems.map(it => ({
                        label: it.label,
                        description: it.description,
                        componentRole: it.componentRole,
                        seatCount: it.seatCount,
                        qty: it.qty,
                        unit: it.unit
                    })),
                    targetBrand: !isAuto && targetBrand && targetBrand !== 'Auto' && targetBrand !== 'Auto Detected' ? targetBrand : '',
                    preferredBrand,
                    catalogOnly,
                    isAuto,
                    providerModel: aiSettings?.model
                })
            });
            const data = await response.json();
            if (data.status !== 'success' || !Array.isArray(data.components)) {
                return null;
            }
            const resolvedMap = new Map();
            const unresolvedIndices = [];
            data.components.forEach((entry, idx) => {
                const sub = setItems[idx];
                if (!sub) return;
                if (entry && entry.status === 'success' && entry.product) {
                    const match = entry.product;
                    const localBrand = localBrands.find(b => b.name && b.name.toLowerCase().trim() === String(match.brand || '').toLowerCase().trim());
                    const matchedBrand = localBrand ? localBrand.name : (match.brand || targetBrand || '');
                    const finalModel = match.model || '';
                    const finalImageUrl = match.imageUrl || '';
                    const finalBrandDesc = match.description || finalModel;
                    const finalBasePrice = parseFloat(match.price) || 0;
                    // Accessories included in the anchor system carry no price of their own (never double-counted)
                    const finalRate = match.includedInSystem
                        ? '0.00'
                        : (finalBasePrice > 0 ? finalBasePrice.toFixed(2) : (sub.rate || '0.00'));
                    // A cluster product ("Cluster of 4") covers several positions: use the unit count the matcher suggests
                    const suggestedQty = parseFloat(match.suggestedQty);
                    const qtyNum = suggestedQty > 0 ? suggestedQty : (parseFloat(sub.qty) || 1);
                    const rateNum = parseFloat(finalRate) || 0;

                    // "Included in system" accessories share the anchor product and are not separate catalog models
                    if (!match.includedInSystem) {
                        hydrateMatchedBrandIntoCatalog(
                            matchedBrand, finalModel, match.mainCategory || '', match.subCategory || '', match.family || '',
                            finalImageUrl, match.productUrl || match.websiteUrl || finalImageUrl, finalBasePrice, finalBrandDesc, { status: 'success', product: match }, match
                        );
                    }

                    resolvedMap.set(idx, {
                        ...(suggestedQty > 0 ? { qty: String(suggestedQty) } : {}),
                        selectedBrand: matchedBrand,
                        code: match.skuCode || match.code || '',
                        selectedMainCat: match.mainCategory || '',
                        selectedSubCat: match.subCategory || '',
                        selectedFamily: match.family || '',
                        selectedModel: finalModel,
                        selectedModelUrl: match.productUrl || match.websiteUrl || finalImageUrl || '',
                        brandImage: finalImageUrl,
                        brandLogo: match.brandLogo || localBrand?.logo || '',
                        brandDesc: finalBrandDesc,
                        finishes: resolveItemFinishes({
                            brand: matchedBrand,
                            code: match.skuCode || match.code || '',
                            model: finalModel,
                            description: finalBrandDesc || sub.description,
                            category: match.mainCategory || '',
                            finishes: match.finishes
                        }, projectPalette),
                        rate: finalRate,
                        basePrice: finalBasePrice,
                        amount: rateNum > 0 ? (qtyNum * rateNum).toFixed(2) : '',
                        aiStatus: 'success',
                        aiResult: { status: 'success', product: match, source: match.matchSource, boqDescription: sub.description, brand: matchedBrand }
                    });
                } else {
                    unresolvedIndices.push(idx);
                }
            });
            return { anchorBrand: data.anchorBrand || '', resolvedMap, unresolvedIndices };
        } catch (err) {
            console.warn('[VE Workstation Set] Dynamic system fetch fallback:', err.message);
            return null;
        }
    };

    const handleMatchSingleSet = async (rowIndex, onlySubIndex = null, overrideMode = null) => {
        const parent = rowsRef.current[rowIndex];
        if (!parent || !Array.isArray(parent.setItems) || parent.setItems.length === 0) return;

        const targetIndices = onlySubIndex !== null ? [onlySubIndex] : parent.setItems.map((_, idx) => idx);
        const setMeta = getSetTypeMeta(parent.setType);
        const useAuto = overrideMode ? overrideMode === 'auto_detect' : (brandMode === 'auto_detect' || !globalBrand);
        const targetBrand = (!useAuto && brandMode === 'simple' && globalBrand) ? globalBrand : 'Auto';

        setMatchingSetRowId(parent.id);
        setRows(prev => {
            const next = [...prev];
            const cur = next[rowIndex];
            if (!cur) return prev;
            const markedItems = (cur.setItems || []).map((it, idx) =>
                targetIndices.includes(idx) ? { ...it, aiStatus: 'processing' } : it
            );
            next[rowIndex] = computeSetParentRollup({ ...cur, setExpanded: true }, markedItems);
            return next;
        });

        try {
            let remainingIndices = [...targetIndices];
            let effectiveFallbackBrand = (!useAuto && targetBrand && targetBrand !== 'Auto' && targetBrand !== 'Auto Detected') ? targetBrand : '';

            if (onlySubIndex === null && isSystemSetType(parent.setType)) {
                const wsResolved = await resolveWorkstationSetSystem({
                    parentRow: parent,
                    setItems: parent.setItems,
                    targetBrand,
                    isAuto: useAuto
                });
                if (wsResolved) {
                    if (wsResolved.anchorBrand) effectiveFallbackBrand = wsResolved.anchorBrand;
                    setRows(prev => {
                        const next = [...prev];
                        const cur = next[rowIndex];
                        if (!cur) return prev;
                        const updatedItems = (cur.setItems || []).map((it, idx) =>
                            wsResolved.resolvedMap.has(idx) ? { ...it, ...wsResolved.resolvedMap.get(idx) } : it
                        );
                        next[rowIndex] = computeSetParentRollup({ ...cur, setExpanded: true }, updatedItems);
                        return next;
                    });
                    remainingIndices = wsResolved.unresolvedIndices;
                }
            } else if (onlySubIndex !== null && !effectiveFallbackBrand) {
                // Re-matching one component keeps the manufacturer already used by the rest of the set
                effectiveFallbackBrand = (parent.setItems.find((it, idx) => idx !== onlySubIndex && it.selectedBrand)?.selectedBrand) || '';
            }

            const runVeSubMatch = async (sIdx) => {
                const liveParent = rowsRef.current[rowIndex];
                const sub = liveParent?.setItems?.[sIdx];
                if (!sub) return;
                const queryDesc = buildSetComponentMatchQuery(sub, liveParent, setMeta);
                if (!queryDesc) return;

                try {
                    const resolved = await fetchAndResolveComponentMatch({
                        description: queryDesc,
                        qty: sub.qty || '1',
                        unit: sub.unit || 'Nos',
                        existingRate: sub.rate || '',
                        targetBrand: effectiveFallbackBrand || targetBrand,
                        isAuto: effectiveFallbackBrand ? false : useAuto
                    });

                    if (resolved.ok && !effectiveFallbackBrand && resolved.fields?.selectedBrand) {
                        effectiveFallbackBrand = resolved.fields.selectedBrand;
                    }

                    setRows(prev => {
                        const next = [...prev];
                        const cur = next[rowIndex];
                        if (!cur || !cur.setItems?.[sIdx]) return prev;
                        const updatedItems = cur.setItems.map((it, idx) => idx !== sIdx ? it : (
                            resolved.ok
                                ? { ...it, ...resolved.fields }
                                : { ...it, aiStatus: resolved.status }
                        ));
                        next[rowIndex] = computeSetParentRollup(cur, updatedItems);
                        return next;
                    });
                } catch {
                    setRows(prev => {
                        const next = [...prev];
                        const cur = next[rowIndex];
                        if (!cur || !cur.setItems?.[sIdx]) return prev;
                        const updatedItems = cur.setItems.map((it, idx) => idx !== sIdx ? it : { ...it, aiStatus: 'error' });
                        next[rowIndex] = computeSetParentRollup(cur, updatedItems);
                        return next;
                    });
                }
            };

            // Resolve first component first when brand isn't locked yet so the remaining components keep ONE manufacturer
            if (!effectiveFallbackBrand && remainingIndices.length > 1) {
                const firstIdx = remainingIndices.shift();
                await runVeSubMatch(firstIdx);
            }
            await batch(remainingIndices, 3, runVeSubMatch);
        } finally {
            setMatchingSetRowId(null);
        }
    };

    // Matches the set alternative of a single-item row ("set of N folding tables" below a conference table)
    // from the catalogs. The single-item match of the row is left untouched.
    const matchSetOption = async (rowIndex, { option = null, targetBrand = 'Auto', isAuto = true, preferredBrand = '' } = {}) => {
        const liveRow = rowsRef.current[rowIndex];
        const workingOption = option || liveRow?.setOption;
        if (!liveRow || !workingOption || !Array.isArray(workingOption.items) || workingOption.items.length === 0) return false;

        const isSetNow = (r) => Boolean(r.setType && r.setType !== 'single');
        updateRowAt(rowIndex, r => (isSetNow(r) ? r : withSetOptionItems(
            { ...r, setOption: r.setOption || workingOption },
            (r.setOption || workingOption).items.map(it => ({ ...it, aiStatus: 'processing' }))
        )));

        const resolved = await resolveWorkstationSetSystem({
            parentRow: { ...liveRow, setType: workingOption.type },
            setItems: workingOption.items,
            targetBrand,
            isAuto,
            preferredBrand: preferredBrand || liveRow.selectedBrand || '',
            catalogOnly: true
        });

        updateRowAt(rowIndex, r => {
            if (isSetNow(r)) return r; // the user switched to the set while it was being matched
            const base = r.setOption || workingOption;
            const nextItems = base.items.map((it, idx) => (
                resolved && resolved.resolvedMap.has(idx)
                    ? { ...it, ...resolved.resolvedMap.get(idx) }
                    : { ...it, aiStatus: isMatchedSetItem(it) ? 'success' : 'no_match' }
            ));
            return withSetOptionItems({ ...r, setOption: base }, nextItems);
        });
        return Boolean(resolved && resolved.resolvedMap.size > 0);
    };

    const handleMatchSetOption = async (rowIndex) => {
        const row = rowsRef.current[rowIndex];
        if (!row || !row.setOption || matchingOptionRowId) return;
        const useAuto = brandMode === 'auto_detect' || !globalBrand;
        setMatchingOptionRowId(row.id);
        try {
            await matchSetOption(rowIndex, {
                targetBrand: (!useAuto && brandMode === 'simple' && globalBrand) ? globalBrand : 'Auto',
                isAuto: useAuto
            });
        } finally {
            setMatchingOptionRowId(null);
        }
    };

    const handleLensVisualMatch = async (row, rowIndex) => {
        const refImg = (row.imageRefs && row.imageRefs[0]) || row.imageRef;
        if (!refImg || lensMatchingRowId) return;
        setLensMatchingRowId(row.id);
        setRows(prev => prev.map((r, i) => i === rowIndex ? { ...r, aiStatus: 'processing' } : r));
        try {
            const response = await fetch(`${API_BASE}/api/ve-match-lens`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    imageUrl: refImg,
                    description: row.description || '',
                    brand: row.selectedBrand || '',
                    model: row.selectedModel || ''
                })
            });
            const result = await response.json();
            if (result.status === 'success' && result.product) {
                const match = result.product;
                const matchedBrand = match.brand || 'Contract Manufacturer';
                const finalModel = match.model || '';
                const finalImageUrl = match.imageUrl || '';
                const finalBrandDesc = match.description || finalModel;
                const finalBasePrice = parseFloat(match.price) || 0;
                const finalRate = finalBasePrice > 0 ? finalBasePrice.toFixed(2) : (row.rate || '0.00');
                const qtyNum = parseFloat(row.qty) || 1;
                const rateNum = parseFloat(finalRate) || 0;

                hydrateMatchedBrandIntoCatalog(
                    matchedBrand, finalModel, match.mainCategory || '', match.subCategory || '', match.family || '',
                    finalImageUrl, match.websiteUrl || match.productUrl || '', finalBasePrice, finalBrandDesc, result, match
                );

                setRows(prev => prev.map((r, i) => i === rowIndex ? {
                    ...r,
                    selectedBrand: matchedBrand,
                    selectedMainCat: match.mainCategory || r.selectedMainCat,
                    selectedSubCat: match.subCategory || r.selectedSubCat,
                    selectedFamily: match.family || r.selectedFamily,
                    selectedModel: finalModel,
                    selectedModelUrl: match.websiteUrl || match.productUrl || finalImageUrl,
                    brandImage: finalImageUrl,
                    brandLogo: match.brandLogo || result.newBrand?.logo || '',
                    brandDesc: finalBrandDesc,
                    rate: finalRate,
                    basePrice: finalBasePrice,
                    amount: rateNum > 0 ? (qtyNum * rateNum).toFixed(2) : r.amount,
                    aiStatus: 'success',
                    aiResult: { ...result, boqDescription: row.description, brand: matchedBrand }
                } : r));
            } else if (result.walled && result.manualLensUrl) {
                setRows(prev => prev.map((r, i) => i === rowIndex ? { ...r, aiStatus: 'idle' } : r));
                if (window.confirm(`${result.error || 'Google Lens paused automated checks.'}\n\nOpen this image directly in Google Lens in a new tab?`)) {
                    window.open(result.manualLensUrl, '_blank', 'noopener,noreferrer');
                }
            } else {
                setRows(prev => prev.map((r, i) => i === rowIndex ? { ...r, aiStatus: 'idle' } : r));
                alert(result.error || 'No visual Lens match returned for this reference image.');
            }
        } catch (err) {
            setRows(prev => prev.map((r, i) => i === rowIndex ? { ...r, aiStatus: 'error' } : r));
            alert(`Lens visual match error: ${err.message}`);
        } finally {
            setLensMatchingRowId(null);
        }
    };

    const handleManualEnrich = async (row, index) => {
        const brandName = prompt("Enter Brand Name (e.g., Herman Miller):", row.selectedBrand || "");
        if (!brandName) return;
        const modelName = prompt("Enter Model Name (e.g., Aeron):", row.selectedModel || "");
        if (!modelName) return;

        setEnrichingRowId(row.id);
        try {
            const response = await fetch(`${API_BASE}/api/models/enrich`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ brandName, modelName, budgetTier: 'value-engineered' })
            });
            const data = await response.json();

            if (data.status === 'success' && data.product) {
                const p = data.product;
                setRows(prev => prev.map((r, i) => i === index ? {
                    ...r,
                    selectedBrand: p.brand,
                    selectedModel: p.model,
                    brandImage: p.imageUrl,
                    brandLogo: p.brandLogo || '',
                    rate: p.price > 0 ? p.price.toFixed(2) : r.rate,
                    selectedMainCat: p.mainCategory,
                    selectedSubCat: p.subCategory,
                    aiStatus: 'success',
                    aiResult: { product: p, status: 'success', brand: p.brand }
                } : r));
                alert(`Successfully enriched and saved ${p.model} to ${p.brand} database!`);
            } else {
                alert(`Enrichment failed: ${data.message || 'Product not found.'}`);
            }
        } catch (err) {
            alert(`Enrichment Error: ${err.message}`);
        } finally {
            setEnrichingRowId(null);
        }
    };

    const handleVeAddRow = (afterIndex) => {
        setRows(prev => {
            const next = [...prev];
            next.splice(afterIndex + 1, 0, { id: Date.now(), sn: afterIndex + 2, imageRef: null, brandImage: '', brandImages: [], brandDesc: '', brandLogo: '', description: '', qty: '', unit: '', rate: '', amount: '', basePrice: 0, selectedBrand: '', selectedMainCat: '', selectedSubCat: '', selectedFamily: '', selectedModel: '', selectedModelUrl: '', setType: 'single', setItems: [], setExpanded: false, aiStatus: 'idle' });
            return next.map((r, i) => ({ ...r, sn: i + 1 }));
        });
    };

    const handleVeRemoveRow = (index) => setRows(prev => prev.filter((_, i) => i !== index).map((r, i) => ({ ...r, sn: i + 1 })));

    const buildBrandSelectorData = (item) => {
        const activeBrand = localBrands.find(b => b.name && item.selectedBrand && b.name.toLowerCase().trim() === item.selectedBrand.toLowerCase().trim())
            || localBrands.find(b => b.name && item.selectedBrand && (b.name.toLowerCase().includes(item.selectedBrand.toLowerCase()) || item.selectedBrand.toLowerCase().includes(b.name.toLowerCase())));
        let brandProducts = activeBrand?.products ? [...activeBrand.products] : [];

        if (item.selectedModel) {
            const hasModel = brandProducts.some(p => p && p.model && p.model.toLowerCase().trim() === String(item.selectedModel).toLowerCase().trim());
            if (!hasModel) {
                brandProducts.unshift({
                    model: item.selectedModel,
                    mainCategory: item.selectedMainCat || 'Furniture',
                    subCategory: item.selectedSubCat || 'General',
                    family: item.selectedFamily || 'Standard',
                    productUrl: item.selectedModelUrl || item.brandImage || '',
                    imageUrl: item.brandImage || '',
                    description: item.brandDesc || item.selectedModel,
                    price: item.rate || item.basePrice || 0
                });
            }
        }

        const mergeUnique = (plist, key1, key2) => {
            const set = new Set();
            plist.forEach(p => {
                const v1 = key1.split('.').reduce((o, i) => o?.[i], p);
                const v2 = key2?.split('.').reduce((o, i) => o?.[i], p);
                if (v1 && v1 !== 'null' && v1 !== 'undefined') set.add(v1);
                if (v2 && v2 !== 'null' && v2 !== 'undefined') set.add(v2);
            });
            return Array.from(set).sort();
        };

        const mainCats = mergeUnique(brandProducts, 'mainCategory', 'category');
        if (item.selectedMainCat && !mainCats.some(c => c.toLowerCase().trim() === String(item.selectedMainCat).toLowerCase().trim())) {
            mainCats.push(item.selectedMainCat);
        }

        const matchingByMain = brandProducts.filter(p => {
            if (!item.selectedMainCat) return true;
            const pCat = String(p.mainCategory || p.category || p.normalization?.category || '').toLowerCase().trim();
            const rowCat = String(item.selectedMainCat).toLowerCase().trim();
            return pCat === rowCat || pCat.includes(rowCat) || rowCat.includes(pCat);
        });

        const subCats = mergeUnique(matchingByMain, 'subCategory', 'normalization.subCategory');
        if (item.selectedSubCat && !subCats.some(s => s.toLowerCase().trim() === String(item.selectedSubCat).toLowerCase().trim())) {
            subCats.push(item.selectedSubCat);
        }

        let allRawModels = brandProducts.filter(p => {
            const pCat = String(p.mainCategory || p.category || '').toLowerCase().trim();
            const rowCat = String(item.selectedMainCat || '').toLowerCase().trim();
            const pSub = String(p.subCategory || '').toLowerCase().trim();
            const rowSub = String(item.selectedSubCat || '').toLowerCase().trim();
            const catMatch = !rowCat || pCat === rowCat || pCat.includes(rowCat) || rowCat.includes(pCat);
            const subMatch = !rowSub || pSub === rowSub || pSub.includes(rowSub) || rowSub.includes(pSub);
            return catMatch && subMatch;
        });

        if (allRawModels.length === 0 && brandProducts.length > 0) {
            allRawModels = brandProducts;
        }

        const rawModels = [];
        const seenUids = new Set();
        allRawModels.forEach(p => {
            const modelKey = String(p.model || '').toLowerCase().trim();
            const uid = `${p.productUrl || p.imageUrl || `id_${p.id || ''}`}::${modelKey}`;
            if (!seenUids.has(uid)) { seenUids.add(uid); rawModels.push(p); }
        });

        const modelGroups = {};
        rawModels.forEach(p => {
            const mKey = p.model || 'Standard';
            if (!modelGroups[mKey]) modelGroups[mKey] = [];
            modelGroups[mKey].push(p);
        });

        const modelOptions = [];
        Object.entries(modelGroups).forEach(([modelName, items]) => {
            items.forEach((entry, i) => {
                const cat = entry.subCategory || entry.mainCategory || 'Misc';
                const displayTitle = (entry.name && String(entry.name).toLowerCase().trim() !== String(modelName).toLowerCase().trim())
                    ? `${modelName} — ${entry.name}`
                    : modelName;
                const snippet = entry.description ? entry.description.substring(0, 25) + '...' : `Variant ${i + 1}`;
                const rawUrl = entry.productUrl || entry.imageUrl || '';
                const uid = rawUrl ? `${rawUrl}::${modelName}::${i}` : `model_${modelName}_${i}`;
                modelOptions.push({ value: uid, rawUrl, label: items.length > 1 ? `[${cat}] ${displayTitle} (${snippet})` : `[${cat}] ${displayTitle}`, rawModel: modelName });
            });
        });

        if (item.selectedModel && !modelOptions.some(o => o.rawModel && o.rawModel.toLowerCase().trim() === String(item.selectedModel).toLowerCase().trim())) {
            const rawUrl = item.selectedModelUrl || item.brandImage || '';
            const uid = rawUrl ? `${rawUrl}::${item.selectedModel}::0` : `model_${item.selectedModel}`;
            modelOptions.unshift({ value: uid, rawUrl, label: item.selectedModel, rawModel: item.selectedModel });
        }

        const matchedMainCat = mainCats.find(c => c.toLowerCase().trim() === String(item.selectedMainCat || '').toLowerCase().trim())
            || mainCats.find(c => item.selectedMainCat && (c.toLowerCase().includes(String(item.selectedMainCat).toLowerCase()) || String(item.selectedMainCat).toLowerCase().includes(c.toLowerCase())))
            || (item.selectedMainCat || (mainCats.length === 1 ? mainCats[0] : ''));

        const matchedSubCat = subCats.find(s => s.toLowerCase().trim() === String(item.selectedSubCat || '').toLowerCase().trim())
            || subCats.find(s => item.selectedSubCat && (s.toLowerCase().includes(String(item.selectedSubCat).toLowerCase()) || String(item.selectedSubCat).toLowerCase().includes(s.toLowerCase())))
            || (item.selectedSubCat || (subCats.length === 1 ? subCats[0] : ''));

        const rowModelNorm = String(item.selectedModel || '').toLowerCase().trim();
        const matchedModelOpt = (rowModelNorm && modelOptions.find(o => o.rawModel && o.rawModel.toLowerCase().trim() === rowModelNorm && (!item.selectedModelUrl || o.rawUrl === item.selectedModelUrl)))
            || (rowModelNorm && modelOptions.find(o => o.rawModel && o.rawModel.toLowerCase().trim() === rowModelNorm))
            || modelOptions.find(o => o.value === item.selectedModelUrl || (o.rawUrl && o.rawUrl === item.selectedModelUrl))
            || (rowModelNorm && modelOptions.find(o => o.rawModel && (o.rawModel.toLowerCase().includes(rowModelNorm) || rowModelNorm.includes(o.rawModel.toLowerCase()))));
        const currentModelSelectValue = matchedModelOpt ? matchedModelOpt.value : (item.selectedModelUrl || (modelOptions[0]?.value || ''));

        return { mainCats, subCats, modelOptions, matchedMainCat, matchedSubCat, currentModelSelectValue };
    };

    const renderSetSubRow = (parentRow, parentIndex, sub, subIndex, parentDisplaySn) => {
        const { mainCats, subCats, modelOptions, matchedMainCat, matchedSubCat, currentModelSelectValue } = buildBrandSelectorData(sub);
        const subStatusClass = sub.aiStatus === 'processing' ? mbs.aiPulse : sub.aiStatus === 'success' ? mbs.aiGlow : sub.aiStatus === 'error' ? mbs.aiErrorBorder : '';
        const subAmount = sub.rate && parseFloat(sub.rate) > 0
            ? (parseFloat(sub.qty || 0) * parseFloat(sub.rate || 0)).toFixed(2)
            : (sub.amount || '');

        return (
            <tr key={sub.id} className={`${mbs.setSubRow} ${subStatusClass}`}>
                <td style={{ textAlign: 'center', verticalAlign: 'middle', minWidth: 40 }}>
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px' }}>
                        <span className={mbs.setSubSn}>{parentDisplaySn}.{subIndex + 1}</span>
                        {sub.aiStatus === 'success' && sub.aiResult && (
                            <button
                                className={mbs.specialistBtn}
                                onClick={() => setSpecialistData(sub.aiResult)}
                                title="Component AI Detail"
                            >
                                AI
                            </button>
                        )}
                    </div>
                </td>
                <td style={{ verticalAlign: 'middle', minWidth: 80, textAlign: 'center' }}>
                    <div className={mbs.setSubSlotBadge} title="Set Component">
                        Item {subIndex + 1}
                    </div>
                </td>
                <td style={{ verticalAlign: 'middle', minWidth: 220 }}>
                    <textarea
                        className={mbs.cellInput}
                        value={sub.description}
                        onChange={e => handleSetSubItemChange(parentIndex, subIndex, 'description', e.target.value)}
                        style={{ minHeight: 54, resize: 'vertical', width: '100%' }}
                        placeholder="Component spec (e.g. Outdoor Corner Sofa)..."
                    />
                </td>
                <td style={{ verticalAlign: 'middle', minWidth: 80, textAlign: 'center' }}>
                    <MultiImageCell
                        images={sub.brandImage ? [sub.brandImage] : []}
                        singleMode={true}
                        cellId={`ve_sub_brand_${sub.id}`}
                        brandLogo={sub.brandLogo}
                        altPrefix={sub.selectedModel || sub.label || 'Component'}
                        itemTitle={`${sub.selectedBrand || 'Brand'} ${sub.selectedModel || ''}`}
                        size={58}
                        onImagesChange={(newImgs) => handleSetSubItemChange(parentIndex, subIndex, 'brandImage', newImgs[0] || '')}
                        onPreview={(imgs, targetIdx) => {
                            setGalleryModal({
                                isOpen: true,
                                images: imgs,
                                initialIndex: targetIdx,
                                title: sub.selectedModel || sub.label || 'Set Component',
                                subtitle: sub.brandDesc || sub.description,
                                brandLogo: sub.brandLogo,
                                brandName: sub.selectedBrand
                            });
                        }}
                    />
                </td>
                <td style={{ verticalAlign: 'middle', minWidth: 160 }}>
                    <textarea
                        className={mbs.cellInput}
                        value={sub.brandDesc}
                        onChange={e => handleSetSubItemChange(parentIndex, subIndex, 'brandDesc', e.target.value)}
                        style={{ minHeight: 54, resize: 'vertical', width: '100%' }}
                        placeholder="Matched product details..."
                    />
                </td>
                <td style={{ verticalAlign: 'middle', minWidth: 60 }}>
                    <input className={mbs.cellInput} value={sub.qty} onChange={e => handleSetSubItemChange(parentIndex, subIndex, 'qty', e.target.value)} style={{ textAlign: 'center' }} />
                </td>
                <td style={{ verticalAlign: 'middle', minWidth: 60 }}>
                    <input className={mbs.cellInput} value={sub.unit} onChange={e => handleSetSubItemChange(parentIndex, subIndex, 'unit', e.target.value)} />
                </td>
                <td style={{ verticalAlign: 'middle', minWidth: 80 }}>
                    <input className={mbs.cellInput} value={sub.rate} onChange={e => handleSetSubItemChange(parentIndex, subIndex, 'rate', e.target.value)} style={{ textAlign: 'right' }} placeholder="0.00" />
                </td>
                <td style={{ verticalAlign: 'middle', minWidth: 90 }}>
                    <input
                        type="text"
                        className={mbs.cellInput}
                        value={subAmount}
                        onChange={e => handleSetSubItemChange(parentIndex, subIndex, 'amount', e.target.value)}
                        style={{ textAlign: 'right', opacity: sub.rate && parseFloat(sub.rate) > 0 ? 0.7 : 1 }}
                        disabled={!!(sub.rate && parseFloat(sub.rate) > 0)}
                        placeholder="0.00"
                    />
                </td>
                <td style={{ verticalAlign: 'middle', minWidth: 200 }}>
                    <div className={mbs.dropdownStack}>
                        <div className={mbs.brandDropdownContainer}>
                            {sub.aiStatus === 'processing' ? (
                                <div className={mbs.aiLoadingCell}><div className={mbs.tinySpinner} /><span style={{ fontSize: '0.72rem' }}>Matching…</span></div>
                            ) : (
                                <div className={mbs.brandDropdownRow}>
                                    <div className={mbs.brandDropdownFlex}>
                                        <BrandDropdown
                                            brands={localBrands.filter(b => b && b.name)}
                                            selectedBrands={sub.selectedBrand}
                                            onSelect={(b) => handleSetSubItemChange(parentIndex, subIndex, 'selectedBrand', b.name)}
                                            placeholder="Select Brand / FitOut…"
                                        />
                                    </div>
                                    <RowCatalogSearchButton
                                        catalogIndex={catalogSearchIndex}
                                        initialQuery={sub.description || sub.selectedModel || ''}
                                        onSelectProduct={(pick) => handleSetSubItemChange(parentIndex, subIndex, 'catalogPick', pick)}
                                    />
                                </div>
                            )}
                        </div>
                        {sub.selectedBrand && (
                            <select className={mbs.productSelect} value={matchedMainCat} onChange={e => handleSetSubItemChange(parentIndex, subIndex, 'selectedMainCat', e.target.value)}>
                                <option value="">Category…</option>
                                {(mainCats || []).map(c => <option key={c} value={c}>{c}</option>)}
                            </select>
                        )}
                        {(matchedMainCat || subCats.length > 0) && (
                            <select className={mbs.productSelect} value={matchedSubCat} onChange={e => handleSetSubItemChange(parentIndex, subIndex, 'selectedSubCat', e.target.value)}>
                                <option value="">Sub-Category…</option>
                                {(subCats || []).map(c => <option key={c} value={c}>{c}</option>)}
                            </select>
                        )}
                        {(matchedSubCat || modelOptions.length > 0) && (
                            <select className={mbs.productSelect} value={currentModelSelectValue} onChange={e => {
                                const opt = modelOptions.find(o => o.value === e.target.value);
                                handleSetSubItemChange(parentIndex, subIndex, 'selectedModel', { model: opt?.rawModel || '', url: e.target.value, rawUrl: opt?.rawUrl || '' });
                            }}>
                                <option value="">Model Variant…</option>
                                {modelOptions.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                            </select>
                        )}
                        {(() => {
                            const subFinishes = getRowEffectiveFinishes(sub, parentRow);
                            if (!subFinishes.length) return null;
                            const popKey = `sub_${parentRow.id}_${sub.id}`;
                            const bookOpts = getBrandFinishOptions(sub.selectedBrand || parentRow.selectedBrand, `${sub.brandDesc || ''} ${sub.selectedModel || ''}`);
                            const slotGroups = [
                                ...(bookOpts.upholstery.length ? [{ role: 'Upholstery', list: bookOpts.upholstery }] : []),
                                ...(bookOpts.surfaces.length ? [{ role: subFinishes.find(f => /surface|top|carcass/i.test(f.role))?.role || 'Primary Surface', list: bookOpts.surfaces }] : []),
                                ...(bookOpts.frames.length ? [{ role: subFinishes.find(f => /frame|base|plinth/i.test(f.role))?.role || 'Frame / Base', list: bookOpts.frames }] : []),
                            ];
                            return (
                                <div className={mbs.finishBar}>
                                    {subFinishes.map((fn, fIdx) => (
                                        <button
                                            key={`${fn.role}_${fIdx}`}
                                            type="button"
                                            className={mbs.finishChip}
                                            title={`${fn.role}: ${fn.code} ${fn.name} — Click to change official finish`}
                                            onClick={() => setOpenFinishPopoverKey(openFinishPopoverKey === popKey ? null : popKey)}
                                        >
                                            <span className={mbs.finishDot} style={{ background: fn.hex || '#94a3b8' }} />
                                            <span className={mbs.finishChipText}>{fn.code || fn.name}</span>
                                        </button>
                                    ))}
                                    {openFinishPopoverKey === popKey && slotGroups.length > 0 && (
                                        <div className={mbs.finishPopover} onClick={e => e.stopPropagation()}>
                                            {slotGroups.map(grp => (
                                                <div key={grp.role} className={mbs.finishPopoverGroup}>
                                                    <div className={mbs.finishPopoverHeading}>{grp.role} ({bookOpts.brandSystem})</div>
                                                    <div className={mbs.finishPopoverList}>
                                                        {grp.list.map(sw => (
                                                            <button
                                                                key={sw.code}
                                                                type="button"
                                                                className={`${mbs.finishOptionBtn} ${subFinishes.some(f => f.code === sw.code) ? mbs.finishOptionActive : ''}`}
                                                                onClick={() => handleSelectFinishSwatch(parentIndex, grp.role, sw, subIndex)}
                                                            >
                                                                <span className={mbs.finishDot} style={{ background: sw.hex }} />
                                                                <span>{sw.code} {sw.name}</span>
                                                            </button>
                                                        ))}
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            );
                        })()}
                    </div>
                </td>
                <td style={{ verticalAlign: 'middle' }}>
                    <div className={mbs.actionCell}>
                        <button
                            className={mbs.setActionMiniBtn}
                            onClick={() => handleMatchSingleSet(parentIndex, subIndex)}
                            disabled={isRunning || matchingSetRowId === parentRow.id}
                            title="AI Match this component"
                        >
                            ⚡
                        </button>
                        <button className={`${mbs.actionBtn} ${mbs.addBtn}`} onClick={() => handleAddSetSubItem(parentIndex, subIndex)} title="Add component below">+</button>
                        <button className={`${mbs.actionBtn} ${mbs.removeBtn}`} onClick={() => handleRemoveSetSubItem(parentIndex, subIndex)} title="Remove component">×</button>
                    </div>
                </td>
            </tr>
        );
    };

    // Strip shown directly BELOW a row: the additional set option of a single item
    // ("set of N folding tables"), or the controls of an active set with its single-item alternative.
    const renderSetStrip = (row, index, isSetRow) => {
        const setItems = Array.isArray(row.setItems) ? row.setItems : [];

        if (isSetRow) {
            const matchedSetCount = setItems.filter(isMatchedSetItem).length;
            const alt = hasSingleAlternative(row) ? row.singleAlt : null;
            const altRate = parseFloat(alt?.rate) || 0;
            return (
                <tr className={`${mbs.setOptionRow} ${mbs.setOptionRowActive}`}>
                    <td colSpan={11}>
                        <div className={mbs.setOptionStrip}>
                            <span className={`${mbs.setOptionBadge} ${mbs.setOptionBadgeActive}`}>Set</span>
                            <select
                                className={`${mbs.setTypeSelect} ${mbs.setTypeSelectActive} ${mbs.setStripSelect}`}
                                value={row.setType}
                                onChange={e => handleSetTypeChange(index, e.target.value)}
                                title="Set type — choose Single Item to match this row as one product"
                            >
                                {FURNITURE_SET_TYPES.map(st => (
                                    <option key={st.id} value={st.id}>{st.id === 'single' ? 'Single Item' : st.label}</option>
                                ))}
                            </select>
                            <button type="button" className={mbs.setToggleBtn} onClick={() => handleToggleSetExpand(index)}>
                                <span>{row.setExpanded ? '▾' : '▸'} {setItems.length} item{setItems.length === 1 ? '' : 's'}</span>
                                <span style={{ opacity: 0.85, fontSize: '0.67rem' }}>{matchedSetCount}/{setItems.length} matched</span>
                            </button>
                            <button
                                type="button"
                                className={mbs.setActionMiniBtn}
                                onClick={() => handleMatchSingleSet(index)}
                                disabled={isRunning || matchingSetRowId === row.id}
                                title="AI match all components of this set from one manufacturer"
                            >
                                {matchingSetRowId === row.id ? 'Matching…' : '⚡ Match set'}
                            </button>
                            <button type="button" className={mbs.setActionMiniBtn} onClick={() => handleAddSetSubItem(index)} title="Add a component to this set">
                                + Item
                            </button>
                            <span className={mbs.setOptionSpacer} />
                            <span className={mbs.setOptionMeta} title="Alternative: match this row as one single product">
                                {alt
                                    ? `Option: single item — ${[alt.selectedBrand, alt.selectedModel].filter(Boolean).join(' ')}${altRate > 0 ? ` · ${altRate.toFixed(2)}` : ''}`
                                    : 'Option: single item'}
                            </span>
                            <button type="button" className={mbs.setActionMiniBtn} onClick={() => handleUseSingleItem(index)} disabled={isRunning} title="Match this row as a single item (the set stays available as an option)">
                                Use single item
                            </button>
                        </div>
                    </td>
                </tr>
            );
        }

        const option = row.setOption;
        const summary = summarizeSetOption(option, row.qty);
        const singleAmount = (parseFloat(row.rate) || 0) * (parseFloat(row.qty) || 0);
        const isMatchingOption = matchingOptionRowId === row.id || summary.status === 'processing';
        const statusText = isMatchingOption
            ? 'Matching…'
            : summary.matchedCount > 0
                ? `${summary.brands.join(' / ')} — ${summary.models.slice(0, 2).join(' + ')}${summary.models.length > 2 ? ` +${summary.models.length - 2}` : ''}`
                : summary.status === 'error'
                    ? 'No catalog match in the selected brands'
                    : 'Not matched yet';
        return (
            <tr className={mbs.setOptionRow}>
                <td colSpan={11}>
                    <div className={mbs.setOptionStrip}>
                        <span className={mbs.setOptionBadge}>+ Option</span>
                        <span className={mbs.setOptionTitle}>{summary.label}</span>
                        <span className={mbs.setOptionMeta} title={statusText}>{statusText}</span>
                        {summary.hasPrice && (
                            <span className={mbs.setOptionPrice} title="Rate of one set · amount for the row quantity">
                                {summary.ratePerSet.toFixed(2)} / set · {summary.amount.toFixed(2)}
                                {singleAmount > 0 ? ` (${summary.amount >= singleAmount ? '+' : '−'}${Math.abs(summary.amount - singleAmount).toFixed(2)} vs single)` : ''}
                            </span>
                        )}
                        {summary.unpricedCount > 0 && !isMatchingOption && (
                            <span className={mbs.setOptionMeta} title="Matched components without a catalog price are not part of the set rate">
                                {summary.hasPrice ? `excl. ${summary.unpricedCount} unpriced` : 'no catalog price'}
                            </span>
                        )}
                        <span className={mbs.setOptionSpacer} />
                        <button type="button" className={mbs.setActionMiniBtn} onClick={() => handleToggleOptionExpand(index)}>
                            {option.expanded ? '▾' : '▸'} {summary.itemCount} item{summary.itemCount === 1 ? '' : 's'}
                        </button>
                        <button
                            type="button"
                            className={mbs.setActionMiniBtn}
                            onClick={() => handleMatchSetOption(index)}
                            disabled={isRunning || isMatchingOption || Boolean(matchingOptionRowId)}
                            title="Match this option from the brand catalogs"
                        >
                            ⚡ Match option
                        </button>
                        <button
                            type="button"
                            className={mbs.setOptionPrimaryBtn}
                            onClick={() => handleUseSetOption(index)}
                            disabled={isRunning || isMatchingOption}
                            title="Price this row as the set (the single item stays available as an option)"
                        >
                            Use this set
                        </button>
                        <button type="button" className={mbs.setOptionDismissBtn} onClick={() => handleDismissSetOption(index)} title="Remove this option">×</button>
                    </div>
                    {option.expanded && (
                        <div className={mbs.setOptionDetails}>
                            {option.items.map((it, itIdx) => {
                                return (
                                    <div key={it.id || itIdx} className={mbs.setOptionItem}>
                                        {it.brandImage
                                            ? <img className={mbs.setOptionItemThumb} src={getFullUrl(it.brandImage)} alt="" onError={(e) => { e.target.style.visibility = 'hidden'; }} />
                                            : <span className={mbs.setOptionItemThumb} />}
                                        <span className={mbs.setOptionItemQty}>{it.qty} {it.unit || 'Nos'}</span>
                                        <span className={mbs.setOptionItemText}>
                                            <strong>{it.label || it.description}</strong>
                                            <span>{isMatchedSetItem(it) ? [it.selectedBrand, it.selectedModel].filter(Boolean).join(' — ') : (it.aiStatus === 'processing' ? 'Matching…' : 'Not matched')}</span>
                                        </span>
                                        <span className={mbs.setOptionItemPrice}>{describeSetItemPrice(it)}</span>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </td>
            </tr>
        );
    };

    const renderVeRow = (row, index, displaySn = null) => {
        const isSetRow = Boolean(row.setType && row.setType !== 'single');
        const setItems = Array.isArray(row.setItems) ? row.setItems : [];
        const hasSetOption = !isSetRow && Boolean(row.setOption && row.setOption.items?.length > 0);
        const isFurnitureRow = !String(row.scope || '').toUpperCase().includes('FITOUT');
        const effectiveSn = displaySn ?? row.sn;

        const { mainCats, subCats, modelOptions, matchedMainCat, matchedSubCat, currentModelSelectValue } = !isSetRow
            ? buildBrandSelectorData(row)
            : { mainCats: [], subCats: [], modelOptions: [], matchedMainCat: '', matchedSubCat: '', currentModelSelectValue: '' };

        const rowStatusClass = row.aiStatus === 'processing' ? mbs.aiPulse : row.aiStatus === 'success' ? mbs.aiGlow : row.aiStatus === 'error' ? mbs.aiErrorBorder : '';
        const refImages = row.imageRefs?.length ? row.imageRefs : (row.imageRef ? [row.imageRef] : []);
        const displayBrandImages = row.brandImages?.length
            ? row.brandImages
            : (row.brandImage ? [row.brandImage] : []);

        return (
            <Fragment key={row.id}>
                <tr className={rowStatusClass}>
                    <td style={{ textAlign: 'center', verticalAlign: 'middle', minWidth: 40, fontSize: '0.78rem', color: 'var(--text-muted,#94a3b8)', fontWeight: 600 }}>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px' }}>
                            {effectiveSn}
                            {isSetRow && (
                                <span className={mbs.setBadge} title={getSetTypeMeta(row.setType).label}>SET</span>
                            )}
                            {row.aiStatus === 'success' && row.aiResult && (
                                <button
                                    className={mbs.specialistBtn}
                                    onClick={() => setSpecialistData(row.aiResult)}
                                    title="AI Detail"
                                >
                                    AI
                                </button>
                            )}
                            {row.aiStatus === 'no_match' && (
                                <button
                                    className={mbs.specialistBtn}
                                    style={{ backgroundColor: '#2ba4e0' }}
                                    onClick={() => handleManualEnrich(row, index)}
                                    disabled={enrichingRowId === row.id}
                                    title="Discover Online & Harden DB"
                                >
                                    {enrichingRowId === row.id ? '...' : 'Search Online'}
                                </button>
                            )}
                        </div>
                    </td>
                    <td style={{ verticalAlign: 'middle', minWidth: 80, textAlign: 'center' }}>
                        <MultiImageCell
                            images={refImages}
                            cellId={`ve_ref_${row.id || index}`}
                            altPrefix="Ref"
                            itemTitle={row.description || `Item #${row.sn}`}
                            size={68}
                            onImagesChange={(newImgs) => {
                                setRows(prevRows => {
                                    const next = [...prevRows];
                                    next[index] = {
                                        ...next[index],
                                        imageRefs: newImgs,
                                        imageRef: newImgs[0] || null
                                    };
                                    return next;
                                });
                            }}
                            onPreview={(imgs, targetIdx) => {
                                setGalleryModal({
                                    isOpen: true,
                                    images: imgs,
                                    initialIndex: targetIdx,
                                    title: `Reference Images (${targetIdx + 1}/${imgs.length})`,
                                    subtitle: row.description || `Item #${row.sn}`,
                                    rowIndex: index,
                                    targetField: 'ref',
                                    brandLogo: null,
                                    brandName: 'Original Specification'
                                });
                            }}
                        />
                        {refImages.length > 0 && (
                            <button
                                type="button"
                                className={mbs.specialistBtn}
                                style={{ marginTop: 4, fontSize: '0.64rem', padding: '2px 6px', background: 'rgba(14,165,233,0.16)', color: '#38bdf8', border: '1px solid rgba(56,189,248,0.35)' }}
                                disabled={Boolean(lensMatchingRowId)}
                                onClick={() => handleLensVisualMatch(row, index)}
                                title="Non-LLM Visual Image Match via Google Lens"
                            >
                                {lensMatchingRowId === row.id ? 'Lens...' : '🔍 Lens'}
                            </button>
                        )}
                    </td>
                    <td style={{ verticalAlign: 'middle', minWidth: 220 }}>
                        <textarea className={mbs.cellInput} value={row.description} onChange={e => handleVeCellChange(index, 'description', e.target.value)} style={{ minHeight: 72, resize: 'vertical', width: '100%' }} />
                    </td>
                    <td style={{ verticalAlign: 'middle', minWidth: 80, textAlign: 'center' }}>
                        <MultiImageCell
                            images={displayBrandImages}
                            singleMode={false}
                            cellId={`ve_brand_${row.id || index}`}
                            brandLogo={row.brandLogo}
                            altPrefix={row.selectedModel || "Product"}
                            itemTitle={`${row.selectedBrand || 'Brand'} ${row.selectedModel || ''}`}
                            size={68}
                            onImagesChange={(newImgs) => {
                                setRows(prevRows => {
                                    const next = [...prevRows];
                                    next[index] = {
                                        ...next[index],
                                        brandImage: newImgs[0] || '',
                                        brandImages: newImgs
                                    };
                                    return next;
                                });
                            }}
                            onPreview={(imgs, targetIdx) => {
                                setGalleryModal({
                                    isOpen: true,
                                    images: imgs,
                                    initialIndex: targetIdx,
                                    title: isSetRow ? `${getSetTypeMeta(row.setType).label} (${targetIdx + 1}/${imgs.length})` : (row.selectedModel || 'Matched Product'),
                                    subtitle: row.brandDesc || row.description,
                                    rowIndex: index,
                                    targetField: 'brand',
                                    brandLogo: row.brandLogo,
                                    brandName: row.selectedBrand
                                });
                            }}
                        />
                    </td>
                    <td style={{ verticalAlign: 'middle', minWidth: 160 }}>
                        <textarea className={mbs.cellInput} value={row.brandDesc} onChange={e => handleVeCellChange(index, 'brandDesc', e.target.value)} style={{ minHeight: 72, resize: 'vertical', width: '100%' }} placeholder={isSetRow ? 'Itemized set rollup summary…' : 'Product details...'} />
                    </td>
                    <td style={{ verticalAlign: 'middle', minWidth: 60 }}><input className={mbs.cellInput} value={row.qty} onChange={e => handleVeCellChange(index, 'qty', e.target.value)} style={{ textAlign: 'center' }} /></td>
                    <td style={{ verticalAlign: 'middle', minWidth: 60 }}><input className={mbs.cellInput} value={row.unit} onChange={e => handleVeCellChange(index, 'unit', e.target.value)} /></td>
                    <td style={{ verticalAlign: 'middle', minWidth: 80 }}><input className={mbs.cellInput} value={row.rate} onChange={e => handleVeCellChange(index, 'rate', e.target.value)} style={{ textAlign: 'right' }} /></td>
                    <td style={{ verticalAlign: 'middle', minWidth: 90 }}>
                        <input type="text" className={mbs.cellInput} value={row.rate && parseMoneyVal(row.rate) > 0 ? (parseMoneyVal(row.qty) * parseMoneyVal(row.rate)).toFixed(2) : (row.amount && row.amount !== 'NaN' ? row.amount : '0.00')} onChange={e => handleVeCellChange(index, 'amount', e.target.value)} style={{ textAlign: 'right', opacity: row.rate && parseMoneyVal(row.rate) > 0 ? 0.7 : 1 }} disabled={!!(row.rate && parseMoneyVal(row.rate) > 0)} placeholder="0.00" />
                    </td>
                    <td style={{ verticalAlign: 'middle', minWidth: 215 }}>
                        <div className={mbs.dropdownStack}>
                            {isSetRow ? (
                                <>
                                    {row.aiStatus === 'processing' ? (
                                        <div className={mbs.aiLoadingCell}><div className={mbs.tinySpinner} /><span style={{ fontSize: '0.72rem' }}>Matching set…</span></div>
                                    ) : (
                                        <div className={mbs.setRollupMeta} title={[row.selectedBrand, row.selectedModel].filter(Boolean).join(' — ')}>
                                            {row.selectedBrand || 'Set not matched yet'}
                                        </div>
                                    )}
                                    <div className={mbs.setRollupHint}>
                                        {getSetTypeMeta(row.setType).shortLabel} · {setItems.filter(isMatchedSetItem).length}/{setItems.length} components — see the set bar below
                                    </div>
                                </>
                            ) : (
                                <>
                                    <div className={mbs.brandDropdownContainer}>
                                        {row.aiStatus === 'processing' ? (
                                            <div className={mbs.aiLoadingCell}><div className={mbs.tinySpinner} /><span style={{ fontSize: '0.72rem' }}>AI Matching…</span></div>
                                        ) : (
                                            <div className={mbs.brandDropdownRow}>
                                                <div className={mbs.brandDropdownFlex}>
                                                    <BrandDropdown
                                                        brands={localBrands.filter(b => b && b.name)}
                                                        selectedBrands={row.selectedBrand}
                                                        onSelect={(b) => handleVeCellChange(index, 'selectedBrand', b.name)}
                                                        placeholder="Select Brand / FitOut…"
                                                    />
                                                </div>
                                                <RowCatalogSearchButton
                                                    catalogIndex={catalogSearchIndex}
                                                    initialQuery={row.description || row.selectedModel || ''}
                                                    onSelectProduct={(pick) => handleVeCellChange(index, 'catalogPick', pick)}
                                                />
                                            </div>
                                        )}
                                    </div>

                                    {row.selectedBrand && (
                                        <select className={mbs.productSelect} value={matchedMainCat} onChange={e => handleVeCellChange(index, 'selectedMainCat', e.target.value)}>
                                            <option value="">Category…</option>
                                            {(mainCats || []).map(c => <option key={c} value={c}>{c}</option>)}
                                        </select>
                                    )}
                                    {(matchedMainCat || subCats.length > 0) && (
                                        <select className={mbs.productSelect} value={matchedSubCat} onChange={e => handleVeCellChange(index, 'selectedSubCat', e.target.value)}>
                                            <option value="">Sub-Category…</option>
                                            {(subCats || []).map(c => <option key={c} value={c}>{c}</option>)}
                                        </select>
                                    )}
                                    {(matchedSubCat || modelOptions.length > 0) && (
                                        <select className={mbs.productSelect} value={currentModelSelectValue} onChange={e => {
                                            const opt = modelOptions.find(o => o.value === e.target.value);
                                            handleVeCellChange(index, 'selectedModel', { model: opt?.rawModel || '', url: e.target.value, rawUrl: opt?.rawUrl || '' });
                                        }}>
                                            <option value="">Model Variant…</option>
                                            {modelOptions.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                                        </select>
                                    )}
                                    {(() => {
                                        const rowFinishes = getRowEffectiveFinishes(row);
                                        if (!rowFinishes.length) return null;
                                        const popKey = `row_${row.id}`;
                                        const bookOpts = getBrandFinishOptions(row.selectedBrand, `${row.brandDesc || ''} ${row.selectedModel || ''}`);
                                        const slotGroups = [
                                            ...(bookOpts.upholstery.length ? [{ role: 'Upholstery', list: bookOpts.upholstery }] : []),
                                            ...(bookOpts.surfaces.length ? [{ role: rowFinishes.find(f => /surface|top|carcass/i.test(f.role))?.role || 'Primary Surface', list: bookOpts.surfaces }] : []),
                                            ...(bookOpts.frames.length ? [{ role: rowFinishes.find(f => /frame|base|plinth/i.test(f.role))?.role || 'Frame / Base', list: bookOpts.frames }] : []),
                                        ];
                                        return (
                                            <div className={mbs.finishBar}>
                                                {rowFinishes.map((fn, fIdx) => (
                                                    <button
                                                        key={`${fn.role}_${fIdx}`}
                                                        type="button"
                                                        className={mbs.finishChip}
                                                        title={`${fn.role}: ${fn.code} ${fn.name} — Click to change official finish`}
                                                        onClick={() => setOpenFinishPopoverKey(openFinishPopoverKey === popKey ? null : popKey)}
                                                    >
                                                        <span className={mbs.finishDot} style={{ background: fn.hex || '#94a3b8' }} />
                                                        <span className={mbs.finishChipText}>{fn.code || fn.name}</span>
                                                    </button>
                                                ))}
                                                {openFinishPopoverKey === popKey && slotGroups.length > 0 && (
                                                    <div className={mbs.finishPopover} onClick={e => e.stopPropagation()}>
                                                        {slotGroups.map(grp => (
                                                            <div key={grp.role} className={mbs.finishPopoverGroup}>
                                                                <div className={mbs.finishPopoverHeading}>{grp.role} ({bookOpts.brandSystem})</div>
                                                                <div className={mbs.finishPopoverList}>
                                                                    {grp.list.map(sw => (
                                                                        <button
                                                                            key={sw.code}
                                                                            type="button"
                                                                            className={`${mbs.finishOptionBtn} ${rowFinishes.some(f => f.code === sw.code) ? mbs.finishOptionActive : ''}`}
                                                                            onClick={() => handleSelectFinishSwatch(index, grp.role, sw, null)}
                                                                        >
                                                                            <span className={mbs.finishDot} style={{ background: sw.hex }} />
                                                                            <span>{sw.code} {sw.name}</span>
                                                                        </button>
                                                                    ))}
                                                                </div>
                                                            </div>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })()}
                                </>
                            )}
                        </div>
                    </td>
                    <td style={{ verticalAlign: 'middle' }}>
                        <div className={mbs.actionCell}>
                            <button className={`${mbs.actionBtn} ${mbs.addBtn}`} onClick={() => handleVeAddRow(index)}>+</button>
                            <button className={`${mbs.actionBtn} ${mbs.removeBtn}`} onClick={() => handleVeRemoveRow(index)}>×</button>
                        </div>
                        {!isSetRow && !hasSetOption && isFurnitureRow && String(row.description || '').trim() && (
                            <div className={mbs.setConvertWrap}>
                                <button
                                    type="button"
                                    className={mbs.setConvertBtn}
                                    onClick={() => handleConvertToSet(index)}
                                    disabled={isRunning}
                                    title="Match this row as a furniture set (several components) instead of a single item"
                                >
                                    Set
                                </button>
                            </div>
                        )}
                    </td>
                </tr>
                {(isSetRow || hasSetOption) && renderSetStrip(row, index, isSetRow)}
                {isSetRow && row.setExpanded && setItems.map((sub, sIdx) =>
                    renderSetSubRow(row, index, sub, sIdx, effectiveSn)
                )}
            </Fragment>
        );
    };

    const catalogSearchIndex = useMemo(() => buildCatalogSearchIndex(localBrands), [localBrands]);

    const furnitureBrands = useMemo(() => {
        const base = localBrands.filter(b => b && !b.isSystemCatalog && !b.name?.toLowerCase().includes('fitout'));
        const existingLower = new Set(base.map(b => String(b.name || '').toLowerCase().trim()));
        const extras = GCC_VIRTUAL_BRANDS.filter(vb => !existingLower.has(vb.name.toLowerCase()));
        return [...base, ...extras];
    }, [localBrands]);

    // Resolve default categorized brands to exact catalog casing when localBrands loads
    useEffect(() => {
        if (!furnitureBrands.length) return;
        setCategoryBrands(prev => {
            const next = { ...prev };
            let changed = false;
            for (const [k, defName] of Object.entries(VE_UI_CONFIG.defaults)) {
                const cur = next[k] || defName;
                const exact = furnitureBrands.find(b => b.name && b.name.toLowerCase().trim() === cur.toLowerCase().trim());
                if (exact && exact.name !== next[k]) {
                    next[k] = exact.name;
                    changed = true;
                } else if (!next[k]) {
                    next[k] = defName;
                    changed = true;
                }
            }
            return changed ? next : prev;
        });
    }, [furnitureBrands]);

    // ─────────────────────────────────────────────────────────────
    // MAIN EXECUTION LOGIC (Router + Swarm Parallelization)
    // ─────────────────────────────────────────────────────────────
    // Resolves { success, error, total } once every row is answered (nothing when it could not start).
    // `sourceRows`: rows to start from instead of the current ones (a 1-Click run from the table viewer).
    const executeValueEngineeredAI = async (modeOverride = null, sourceRows = null) => {
        if (isRunning) return null;
        const effectiveMode = typeof modeOverride === 'string' ? modeOverride : brandMode;
        const startRows = Array.isArray(sourceRows) ? sourceRows : rows;
        setIsConfigOpen(false);
        setIsRunning(true);
        setActiveRunMode(effectiveMode);
        setBatchResult(null);
        // A run started from the table viewer shows its progress card tucked in at the bottom.
        setAiStatus(prev => ({ ...prev, active: true, status: 'routing', currentItem: null, minimized: Boolean(backgroundRef.current) }));

        if (startRows.length === 0) {
            setIsRunning(false);
            setActiveRunMode(null);
            setAiStatus(prev => ({ ...prev, active: false }));
            return null;
        }

        const currentData = startRows.map(r => ({
            ...r,
            aiStatus: 'idle',
            setItems: Array.isArray(r.setItems) ? r.setItems.map(it => ({ ...it, aiStatus: 'idle' })) : r.setItems
        }));
        rowsRef.current = currentData;
        setRows(currentData);

        // Process items strictly in the displayed table order (top-to-bottom under active Recategorize mode: Item wise or Room wise)
        const orderedDisplayRows = recategorizeBoqRows(currentData, recategorizeMode);
        const workableRows = orderedDisplayRows.filter(r => !isHeaderRow(r.description, r) && !r.isTotalRow);
        setProgress({ current: 0, total: workableRows.length });

        if (workableRows.length === 0) {
            setIsRunning(false);
            setActiveRunMode(null);
            setAiStatus(prev => ({ ...prev, active: false }));
            return;
        }
        
        // Initialize Swarm Lanes
        const categoryKeys = effectiveMode === 'auto_detect' ? ['specifications'] : ['desking', 'seating', 'softSeating', 'beds', 'lockers', 'accessories', 'custom'];
        const initialLanes = {};
        for (const catKey of categoryKeys) {
            const label = catKey === 'specifications' ? 'Specification Matcher' : VE_UI_CONFIG.labels[catKey];
            const targetBrand = effectiveMode === 'simple' ? globalBrand : (effectiveMode === 'auto_detect' ? 'Auto Detected' : categoryBrands[catKey]);
            const localBrand = localBrands.find(b => b.name === targetBrand);
            initialLanes[catKey] = {
                id: catKey,
                label: label,
                status: 'idle',
                current: 0,
                total: 0,
                progress: 0,
                brand: targetBrand || 'N/A',
                brandLogo: localBrand?.logo ? getFullUrl(localBrand.logo) : '',
                currentItem: null
            };
        }
        setSwarm({ lanes: initialLanes });

        let categoryMap = null;

        // --- PHASE 1: ROUTING ---
        if (effectiveMode === 'advanced') {
            console.log(' [VE AI] Routing items via AI Router...');
            const routingPayload = workableRows.map(r => ({ id: String(r.id), desc: r.description }));

            try {
                const endpoint = '/api/ve-route';
                const routeRes = await fetch(`${API_BASE}${endpoint}`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ 
                        items: routingPayload,
                        providerModel: aiSettings?.model
                    })
                });
                const routeData = await routeRes.json();

                if (routeData.status === 'success') {
                    categoryMap = routeData.categoryMap;
                    console.log(' [VE AI] Category Map received:', categoryMap);

                    if (categoryMap && categoryMap.status === 'error') {
                        alert("AI Routing failed: " + categoryMap.error_message);
                        setIsRunning(false);
                        setActiveRunMode(null);
                        setAiStatus(prev => ({ ...prev, active: false }));
                        return;
                    }

                    // Update swarm lanes with total counts from routing
                    setSwarm(prev => {
                        const newLanes = { ...prev.lanes };
                        for (const catKey of categoryKeys) {
                            const itemIds = categoryMap[catKey] || [];
                            newLanes[catKey].total = itemIds.length;
                            newLanes[catKey].status = (itemIds.length > 0 && categoryBrands[catKey]) ? 'active' : 'idle';
                        }
                        return { ...prev, lanes: newLanes };
                    });
                }
            } catch (err) {
                console.error(' [VE AI] Routing failed:', err);
                alert("Network error during AI Routing.");
                setIsRunning(false);
                setActiveRunMode(null);
                setAiStatus(prev => ({ ...prev, active: false }));
                return;
            }
        } else if (effectiveMode === 'auto_detect') {
            console.log(' [VE AI] Auto Detect mode active: running Global Brand & Model Pre-Scan...');
            setAiStatus(prev => ({
                ...prev,
                active: true,
                status: 'routing',
                currentItem: { description: `Pre-scanning ${workableRows.length} schedule items for specified contract brands & SKUs...` }
            }));

            try {
                const prescanCtrl = new AbortController();
                const prescanTimer = setTimeout(() => prescanCtrl.abort(), 25000);
                const prescanPayload = workableRows.map(r => ({ id: String(r.id), description: r.description }));
                const prescanRes = await fetch(`${API_BASE}/api/ve-prescan-brands`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    signal: prescanCtrl.signal,
                    body: JSON.stringify({
                        items: prescanPayload,
                        providerModel: aiSettings?.model
                    })
                });
                clearTimeout(prescanTimer);
                const prescanData = await prescanRes.json();
                if (prescanData.status === 'success' && prescanData.allBrands) {
                    setLocalBrands(prescanData.allBrands);
                    console.log(' [VE Pre-Scan] Successfully synced', prescanData.discoveredBrands?.length || 0, 'discovered brands to catalog.');
                }
            } catch (prescanErr) {
                console.warn(' [VE Pre-Scan Warning]:', prescanErr.message);
            }

            categoryMap = { specifications: workableRows.map(r => String(r.id)), status: 'success' };
            setSwarm(prev => ({
                ...prev,
                lanes: {
                    specifications: {
                        ...prev.lanes.specifications,
                        total: workableRows.length,
                        status: workableRows.length > 0 ? 'active' : 'idle'
                    }
                }
            }));
            setAiStatus(prev => ({ ...prev, status: 'identifying' }));
            await sleep(150);

        } else {
            // Simple mode: lanes start as active or idle
            setSwarm(prev => {
                const newLanes = { ...prev.lanes };
                for (const catKey of categoryKeys) {
                    newLanes[catKey].status = 'idle';
                    newLanes[catKey].total = workableRows.length;
                }
                return { ...prev, lanes: newLanes };
            });
        }

        let successCount = 0, errorCount = 0;
        const rowsRefCurrent = rowsRef.current;

        // Dynamic category helper for Simple/Advanced modes
        const mapCategoryToKey = (cat) => {
            if (!cat) return 'accessories';
            const c = cat.toLowerCase();
            if (c.includes('desk') || c.includes('table') || c.includes('workstation') || c.includes('meeting') || c.includes('conference')) return 'desking';
            if (c.includes('task chair') || c.includes('executive') || c.includes('operational') || (c.includes('chair') && !c.includes('lounge') && !c.includes('armchair'))) return 'seating';
            if (c.includes('sofa') || c.includes('lounge') || c.includes('armchair') || c.includes('ottoman') || c.includes('couch')) return 'softSeating';
            return 'accessories';
        };

        // Reusable Single-Row Processor
        const processSingleRow = async (rowIndex, targetBrand, categoryScope, laneId = null) => {
            const row = rowsRef.current[rowIndex];
            if (!row || row.aiStatus === 'success') return;

            // If we don't have a laneId (simple mode), default to accessories for initial visualization
            const effectiveLaneId = laneId || (effectiveMode === 'auto_detect' ? 'specifications' : 'accessories');

            setSwarm(prev => ({
                ...prev,
                lanes: {
                    ...prev?.lanes,
                    [effectiveLaneId]: {
                        ...prev?.lanes?.[effectiveLaneId],
                        status: 'identifying',
                        currentItem: row,
                        brand: targetBrand
                    }
                }
            }));

            setAiStatus(prev => ({
                ...prev,
                status: 'identifying',
                currentItem: row,
                brand: (targetBrand && targetBrand !== 'Auto') ? targetBrand : prev.brand
            }));
            setRows(prev => prev.map((r, i) => i === rowIndex ? { ...r, aiStatus: 'processing' } : r));

            const sizeContext = [row.qty && `Qty: ${row.qty}`, row.unit && `Unit: ${row.unit}`].filter(Boolean).join(', ');
            const enrichedDesc = sizeContext ? `${row.description} | ${sizeContext}` : row.description;

            const isAuto = effectiveMode === 'auto_detect';
            const isFitoutRow = row.scope?.toUpperCase().includes('FITOUT');
            const effectiveBrand = (!isAuto && isFitoutRow) ? 'FitOut V2' : targetBrand;

            // ── FURNITURE SET / WORKSTATION / L-SHAPE DESK / FOLDING CONFERENCE MATCHING (SAME-MANUFACTURER LOCK) ──
            // Re-evaluate the set plan so descriptions typed or edited after loading are recognised:
            // active sets are matched as sets, single conference tables keep their folding-set option.
            const plannedRow = refreshRowSetPlan(row);
            const workingSetType = plannedRow.setType || 'single';
            const workingSetItems = Array.isArray(plannedRow.setItems) ? plannedRow.setItems : [];
            const plannedOption = (workingSetType === 'single' && plannedRow.setOption?.items?.length > 0) ? plannedRow.setOption : null;
            const runOptionMatch = async (preferredBrand = '') => {
                if (!plannedOption) return;
                try {
                    await matchSetOption(rowIndex, { option: plannedOption, targetBrand: effectiveBrand, isAuto, preferredBrand });
                } catch (optErr) {
                    console.warn('[VE Set Option] Option match skipped:', optErr.message);
                }
            };

            if (workingSetType && workingSetType !== 'single' && workingSetItems.length > 0) {
                const setMeta = getSetTypeMeta(workingSetType);
                const subIndices = workingSetItems.map((_, idx) => idx);
                let subMatched = 0;
                let lastBrand = '';
                let lastModel = '';
                let lastImage = '';

                setRows(prev => prev.map((r, i) => i === rowIndex ? {
                    ...plannedRow,
                    aiStatus: 'processing',
                    setItems: workingSetItems.map(it => ({ ...it, aiStatus: 'processing' }))
                } : r));

                let remainingIndices = [...subIndices];
                let lockedSetBrand = (!isAuto && effectiveBrand && effectiveBrand !== 'Auto' && effectiveBrand !== 'Auto Detected') ? effectiveBrand : '';
                const isDynamicSystemSet = isSystemSetType(workingSetType);

                if (isDynamicSystemSet) {
                    const wsResolved = await resolveWorkstationSetSystem({
                        parentRow: { ...row, setType: workingSetType },
                        setItems: workingSetItems,
                        targetBrand: effectiveBrand,
                        isAuto
                    });
                    if (wsResolved) {
                        if (wsResolved.anchorBrand) lockedSetBrand = wsResolved.anchorBrand;
                        wsResolved.resolvedMap.forEach((fields) => {
                            subMatched++;
                            lastBrand = fields.selectedBrand;
                            lastModel = fields.selectedModel;
                            lastImage = fields.brandImage;
                        });
                        setRows(prev => {
                            const next = [...prev];
                            const cur = next[rowIndex];
                            if (!cur) return prev;
                            const baseItems = (cur.setItems && cur.setItems.length > 0) ? cur.setItems : workingSetItems;
                            const updatedItems = baseItems.map((it, idx) =>
                                wsResolved.resolvedMap.has(idx) ? { ...it, ...wsResolved.resolvedMap.get(idx) } : it
                            );
                            next[rowIndex] = computeSetParentRollup({ ...cur, setType: workingSetType }, updatedItems);
                            return next;
                        });
                        remainingIndices = wsResolved.unresolvedIndices;
                    }
                } else if (remainingIndices.length > 1 && !lockedSetBrand) {
                    // For non-workstation sets in Auto Detect mode, resolve Component 0 FIRST to lock ONE single manufacturer
                    const firstIdx = remainingIndices.shift();
                    const firstSub = workingSetItems[firstIdx];
                    const firstQuery = firstSub ? buildSetComponentMatchQuery(firstSub, { ...row, setType: workingSetType }, setMeta) : '';
                    if (firstSub && firstQuery) {
                        try {
                            const firstResolved = await fetchAndResolveComponentMatch({
                                description: firstQuery,
                                qty: firstSub.qty || '1',
                                unit: firstSub.unit || 'Nos',
                                existingRate: firstSub.rate || '',
                                targetBrand: effectiveBrand,
                                isAuto
                            });
                            if (firstResolved.ok) {
                                subMatched++;
                                lockedSetBrand = firstResolved.fields.selectedBrand || '';
                                lastBrand = lockedSetBrand;
                                lastModel = firstResolved.fields.selectedModel;
                                lastImage = firstResolved.fields.brandImage;
                            }
                            setRows(prev => {
                                const next = [...prev];
                                const cur = next[rowIndex];
                                if (!cur || !cur.setItems?.[firstIdx]) return prev;
                                const updatedItems = cur.setItems.map((it, idx) => idx !== firstIdx ? it : (
                                    firstResolved.ok ? { ...it, ...firstResolved.fields } : { ...it, aiStatus: firstResolved.status }
                                ));
                                next[rowIndex] = computeSetParentRollup(cur, updatedItems);
                                return next;
                            });
                        } catch {
                            setRows(prev => {
                                const next = [...prev];
                                const cur = next[rowIndex];
                                if (!cur || !cur.setItems?.[firstIdx]) return prev;
                                const updatedItems = cur.setItems.map((it, idx) => idx !== firstIdx ? it : { ...it, aiStatus: 'error' });
                                next[rowIndex] = computeSetParentRollup(cur, updatedItems);
                                return next;
                            });
                        }
                    }
                }

                await batch(remainingIndices, 3, async (sIdx) => {
                    const liveParent = rowsRef.current[rowIndex];
                    const sub = liveParent?.setItems?.[sIdx];
                    if (!sub) return;
                    const queryDesc = buildSetComponentMatchQuery(sub, liveParent, setMeta);
                    if (!queryDesc) return;

                    try {
                        const resolved = await fetchAndResolveComponentMatch({
                            description: queryDesc,
                            qty: sub.qty || '1',
                            unit: sub.unit || 'Nos',
                            existingRate: sub.rate || '',
                            targetBrand: lockedSetBrand || effectiveBrand,
                            isAuto: lockedSetBrand ? false : isAuto
                        });

                        if (resolved.ok) {
                            subMatched++;
                            lastBrand = resolved.fields.selectedBrand;
                            lastModel = resolved.fields.selectedModel;
                            lastImage = resolved.fields.brandImage;
                        }

                        setRows(prev => {
                            const next = [...prev];
                            const cur = next[rowIndex];
                            if (!cur || !cur.setItems?.[sIdx]) return prev;
                            const updatedItems = cur.setItems.map((it, idx) => idx !== sIdx ? it : (
                                resolved.ok
                                    ? { ...it, ...resolved.fields }
                                    : { ...it, aiStatus: resolved.status }
                            ));
                            next[rowIndex] = computeSetParentRollup(cur, updatedItems);
                            return next;
                        });
                    } catch {
                        setRows(prev => {
                            const next = [...prev];
                            const cur = next[rowIndex];
                            if (!cur || !cur.setItems?.[sIdx]) return prev;
                            const updatedItems = cur.setItems.map((it, idx) => idx !== sIdx ? it : { ...it, aiStatus: 'error' });
                            next[rowIndex] = computeSetParentRollup(cur, updatedItems);
                            return next;
                        });
                    }
                });

                const setSucceeded = subMatched > 0;
                setSwarm(prev => {
                    const lane = prev?.lanes?.[effectiveLaneId];
                    return {
                        ...prev,
                        lanes: {
                            ...prev?.lanes,
                            [effectiveLaneId]: {
                                ...lane,
                                status: setSucceeded ? 'success' : 'error',
                                model: setSucceeded ? `${setMeta.shortLabel} (${subMatched}/${subIndices.length})` : '',
                                image: lastImage || lane?.image || '',
                                total: lane?.total || 0,
                                progress: (lane?.total > 0 ? Math.min(100, Math.round(((lane.current + 1) / lane.total) * 100)) : 100),
                                current: (lane?.current || 0) + 1
                            }
                        }
                    };
                });

                if (setSucceeded) {
                    setAiStatus(prev => ({ ...prev, status: 'success', brand: lastBrand || setMeta.label, model: `${setMeta.shortLabel} (${subMatched}/${subIndices.length})`, image: lastImage }));
                    successCount++;
                } else {
                    errorCount++;
                }
                setProgress(p => ({ ...p, current: p.current + 1 }));
                return;
            }

            // Single item with a set alternative detected just now: show its option below the row
            if (plannedOption && plannedOption !== row.setOption) {
                setRows(prev => prev.map((r, i) => i === rowIndex ? { ...r, setOption: plannedOption } : r));
            }

            const lensCandidates = row.imageRef
                ? await requestExtensionLensCandidates(row.imageRef)
                : [];
            const payload = {
                description: enrichedDesc,
                qty: row.qty,
                unit: row.unit,
                scope: row.scope || '',
                providerModel: aiSettings?.model,
                projectType: projectTypeOf(),
                ...(row.imageRef ? { imageUrl: row.imageRef } : {}),
                ...(lensCandidates.length > 0 ? { lensCandidates } : {}),
                ...(!isAuto ? { brand: effectiveBrand, respectExplicitBrand: effectiveMode === 'advanced' } : {}),
                ...(categoryScope && !isAuto && !isFitoutRow ? { category: categoryScope } : {})
            };

            try {
                const endpoint = isAuto ? '/api/ve-match-auto' : '/api/ve-match';
                const response = await fetch(`${API_BASE}${endpoint}`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });
                const result = await response.json();

                if (result.status === 'success' && result.product) {
                    const match = result.product;
                    const localBrand = localBrands.find(b => b.name && b.name.toLowerCase().trim() === String(match.brand || targetBrand).toLowerCase().trim())
                      || localBrands.find(b => b.name && (b.name.toLowerCase().includes(String(match.brand || targetBrand).toLowerCase()) || String(match.brand || targetBrand).toLowerCase().includes(b.name.toLowerCase())));
                    
                    const matchedBrand = localBrand ? localBrand.name : (match.brand || targetBrand);
                    let finalModel = match.model || '';
                    let finalImageUrl = match.imageUrl || '';
                    let finalBrandDesc = match.description || finalModel;
                    let finalRate = parseFloat(match.price) > 0 ? parseFloat(match.price).toFixed(2) : (parseMoneyVal(row.rate) > 0 ? parseMoneyVal(row.rate).toFixed(2) : '0.00');
                    let finalBasePrice = parseFloat(match.price) || 0;

                    let resolvedMainCat = match.mainCategory || '';
                    let resolvedSubCat = match.subCategory || '';
                    let resolvedFamily = match.family || '';
                    let resolvedModelUrl = match.websiteUrl || match.productUrl || match.imageUrl || '';

                    // If local brand catalog exists, look up the exact product to sync category/variant UID
                    if (localBrand && localBrand.products && localBrand.products.length > 0) {
                        const localProd = localBrand.products.find(p => p.model && p.model.toLowerCase().trim() === finalModel.toLowerCase().trim())
                          || localBrand.products.find(p => p.model && (p.model.toLowerCase().includes(finalModel.toLowerCase()) || finalModel.toLowerCase().includes(p.model.toLowerCase())));
                        
                        if (localProd) {
                            finalModel = localProd.model || finalModel;
                            resolvedMainCat = resolvedMainCat || localProd.mainCategory || localProd.category || localProd.normalization?.category;
                            resolvedSubCat = resolvedSubCat || localProd.subCategory || localProd.normalization?.subCategory;
                            resolvedFamily = resolvedFamily || localProd.family;
                            resolvedModelUrl = resolvedModelUrl || localProd.productUrl || localProd.websiteUrl || localProd.imageUrl;
                            if (!finalImageUrl && localProd.imageUrl && !/img\.architonic\.com/i.test(localProd.imageUrl)) {
                                finalImageUrl = localProd.imageUrl || (localProd.images && localProd.images[0]) || finalImageUrl;
                            }
                            if (localProd.description && (!finalBrandDesc || finalBrandDesc.startsWith('Specified Manufacturer:') || localProd.description.length > finalBrandDesc.length)) {
                                finalBrandDesc = localProd.description;
                            }
                            if (parseFloat(finalRate) <= 0 && localProd.price > 0) {
                                finalRate = localProd.price.toFixed(2);
                                finalBasePrice = localProd.price;
                            }
                        }
                    }

                    const resolvedLaneId = effectiveLaneId;

                    setSwarm(prev => {
                        const lane = prev?.lanes?.[resolvedLaneId];
                        return {
                            ...prev,
                            lanes: {
                                ...prev?.lanes,
                                [resolvedLaneId]: {
                                    ...lane,
                                    status: 'success',
                                    model: finalModel,
                                    image: finalImageUrl,
                                    total: lane?.total || 0,
                                    progress: (lane?.total > 0 ? Math.min(100, Math.round(((lane.current + 1) / lane.total) * 100)) : 100),
                                    current: (lane?.current || 0) + 1
                                }
                            }
                        };
                    });

                    // Dynamically inject new contract brand or marketplace into localBrands if not already present
                    if (matchedBrand) {
                        setLocalBrands(prev => {
                            const bLower = matchedBrand.toLowerCase().trim();
                            const exists = prev.some(b => b && b.name && b.name.toLowerCase().trim() === bLower);
                            if (exists) {
                                return prev.map(b => {
                                    if (!b || !b.name || b.name.toLowerCase().trim() !== bLower) return b;
                                    const existingProds = b.products || [];
                                    const modelNorm = finalModel.toLowerCase().trim();
                                    const modelIdx = existingProds.findIndex(p => p && p.model && p.model.toLowerCase().trim() === modelNorm);
                                    const hydratedEntry = {
                                        model: finalModel,
                                        family: resolvedFamily || 'Collection',
                                        mainCategory: resolvedMainCat,
                                        subCategory: resolvedSubCat,
                                        imageUrl: finalImageUrl,
                                        productUrl: resolvedModelUrl,
                                        price: finalBasePrice,
                                        description: finalBrandDesc
                                    };
                                    const updatedProducts = modelIdx === -1
                                        ? [...existingProds, hydratedEntry]
                                        : existingProds.map((p, idx) => idx !== modelIdx ? p : {
                                            ...p,
                                            imageUrl: finalImageUrl || p.imageUrl || '',
                                            productUrl: resolvedModelUrl || p.productUrl || '',
                                            price: finalBasePrice > 0 ? finalBasePrice : (p.price || 0),
                                            description: (finalBrandDesc && !finalBrandDesc.startsWith('Specified Manufacturer:')) ? finalBrandDesc : (p.description || '')
                                        });
                                    return {
                                        ...b,
                                        logo: match.brandLogo || b.logo || result.newBrand?.logo || '',
                                        products: updatedProducts
                                    };
                                });
                            }
                            return [...prev, {
                                id: result.newBrand?.id || Date.now(),
                                name: matchedBrand,
                                logo: result.newBrand?.logo || match.brandLogo || '',
                                budgetTier: 'mid',
                                products: [{
                                    model: finalModel,
                                    family: resolvedFamily || 'Collection',
                                    mainCategory: resolvedMainCat,
                                    subCategory: resolvedSubCat,
                                    imageUrl: finalImageUrl,
                                    productUrl: resolvedModelUrl,
                                    ...(match.modelGlbUrl ? { modelGlbUrl: match.modelGlbUrl } : {}),
                                    ...(match.modelGlbDimensionsM ? { modelGlbDimensionsM: match.modelGlbDimensionsM } : {}),
                                    price: finalBasePrice,
                                    description: finalBrandDesc
                                }]
                            }];
                        });
                    }

                    setAiStatus(prev => ({ ...prev, status: 'success', brand: matchedBrand, model: finalModel, image: finalImageUrl }));
                    setRows(prev => prev.map((r, i) => i === rowIndex ? {
                        ...r,
                        selectedBrand: matchedBrand,
                        code: match.skuCode || match.code || resolveFitoutSkuCode({ model: finalModel, description: finalBrandDesc }) || r.code || '',
                        selectedMainCat: resolvedMainCat,
                        selectedSubCat: resolvedSubCat,
                        selectedFamily: resolvedFamily,
                        selectedModel: finalModel,
                        selectedModelUrl: resolvedModelUrl,
                        brandImage: finalImageUrl,
                        ...(match.modelGlbUrl ? { modelGlbUrl: match.modelGlbUrl } : {}),
                        ...(match.modelGlbDimensionsM ? { modelGlbDimensionsM: match.modelGlbDimensionsM } : {}),
                        brandLogo: match.brandLogo || localBrand?.logo || result.newBrand?.logo || '',
                        brandDesc: finalBrandDesc || match.description || finalModel || '',
                        finishes: resolveItemFinishes({
                            brand: matchedBrand,
                            code: match.skuCode || match.code || '',
                            model: finalModel,
                            description: finalBrandDesc || r.description,
                            category: resolvedMainCat,
                            finishes: match.finishes
                        }, projectPalette),
                        rate: finalRate,
                        basePrice: finalBasePrice,
                        amount: (parseMoneyVal(finalRate) * parseMoneyVal(r.qty)).toFixed(2),
                        aiStatus: 'success',
                        ...(result.fulfillmentType === 'custom_fabrication' || match.fulfillmentType === 'custom_fabrication' ? {
                            fulfillmentType: 'custom_fabrication',
                            fabricationId: match.fabricationId || '',
                            skuCode: match.skuCode || '',
                            designBuildKind: match.designBuildKind || '',
                            shape: match.shape || '',
                            dimensionsMm: match.dimensionsMm || '',
                            materialSpec: match.materialSpec || '',
                            workshopTrade: match.workshopTrade || 'Joinery',
                            leadTimeDays: match.leadTimeDays || 21
                        } : {}),
                        matchTier: result.matchTier || (result.confidenceScore >= 95 ? 'EXACT_MATCH' : (result.confidenceScore >= 80 ? 'HIGH_CONFIDENCE' : 'SUGGESTED')),
                        confidenceScore: result.confidenceScore || 95,
                        evidence: result.evidence || match.evidence || null,
                        imageVerification: result.imageVerification || null,
                        aiResult: { ...result, boqDescription: r.description, brand: matchedBrand }
                    } : r));
                    successCount++;
                    // Additional option below the single item (e.g. set of folding tables), same manufacturer preferred
                    await runOptionMatch(matchedBrand);

                } else {
                    const resolvedLaneId = effectiveLaneId;
                    setSwarm(prev => {
                        const lane = prev?.lanes?.[resolvedLaneId];
                        return {
                            ...prev,
                            lanes: {
                                ...prev?.lanes,
                                [resolvedLaneId]: {
                                    ...lane,
                                    status: 'error',
                                    total: lane?.total || 0,
                                    progress: (lane?.total > 0 ? Math.min(100, Math.round(((lane.current + 1) / lane.total) * 100)) : 100),
                                    current: (lane?.current || 0) + 1
                                }
                            }
                        };
                    });
                    setRows(prev => prev.map((r, i) => i === rowIndex ? { ...r, aiStatus: result.status === 'no_match' ? 'no_match' : 'error' } : r));
                    errorCount++;
                    await runOptionMatch();
                }
            } catch (err) {
                const resolvedLaneId = effectiveLaneId;
                setSwarm(prev => {
                    const lane = prev?.lanes?.[resolvedLaneId];
                    return {
                        ...prev,
                        lanes: {
                            ...prev?.lanes,
                            [resolvedLaneId]: {
                                ...lane,
                                status: 'error',
                                total: lane?.total || 0,
                                progress: (lane?.total > 0 ? Math.min(100, Math.round(((lane.current + 1) / lane.total) * 100)) : 100),
                                current: (lane?.current || 0) + 1
                            }
                        }
                    };
                });
                setRows(prev => prev.map((r, i) => i === rowIndex ? { ...r, aiStatus: 'error' } : r));
                errorCount++;
            }
            setProgress(prev => ({ ...prev, current: prev.current + 1 }));
            await sleep(15);
        };

        // --- PHASE 2: SWARM EXECUTION ---
        const rowIdToIndex = new Map(currentData.map((r, i) => [String(r.id), i]));
        if ((effectiveMode === 'advanced' || effectiveMode === 'auto_detect') && categoryMap && categoryMap.status !== 'error') {
            const swarmPromises = [];
            for (const catKey of categoryKeys) {
                const itemIds = categoryMap[catKey] || [];
                if (!itemIds || itemIds.length === 0) continue;

                const targetBrand = effectiveMode === 'auto_detect' ? 'Auto Detected' : categoryBrands[catKey];
                if (!targetBrand && effectiveMode !== 'auto_detect') continue;
                if (!targetBrand) continue;

                const stringItemIds = itemIds.map(String);
                const catWorkableIndices = workableRows
                    .filter(r => stringItemIds.includes(String(r.id)))
                    .map(r => rowIdToIndex.get(String(r.id)))
                    .filter(idx => idx !== undefined);

                if (catWorkableIndices.length > 0) {
                    const processCategoryBatch = async () => {
                        await batch(catWorkableIndices, 3, async (rowIndex) => {
                            await processSingleRow(rowIndex, targetBrand, VE_UI_CONFIG.labels[catKey], catKey);
                        });
                    };
                    swarmPromises.push(processCategoryBatch());
                }
            }

            // Run all category lanes in parallel (The Swarm)
            try {
                setAiStatus(prev => ({ ...prev, status: 'matching' }));
                await Promise.all(swarmPromises);
            } catch (err) {
                console.error("Swarm parallel execution failed:", err);
            }
        } else {
            // SIMPLE MODE (or fallback if routing failed)
            const targetBrand = globalBrand;
            if (targetBrand) {
                const workableIndices = workableRows
                    .map(r => rowIdToIndex.get(String(r.id)))
                    .filter(idx => idx !== undefined);
                try {
                    await batch(workableIndices, 3, async (rowIndex) => {
                        await processSingleRow(rowIndex, targetBrand, null);
                    });
                } catch (err) {
                    console.error("Simple execution failed:", err);
                }
            }
        }

        setBatchResult({ success: successCount, error: errorCount });
        setIsRunning(false);
        setActiveRunMode(null);
        setAiStatus(prev => ({ ...prev, active: false }));
        setTimeout(() => setBatchResult(null), 8000);
        return { success: successCount, error: errorCount, total: workableRows.length };
    };

    const handleQuickAutoDetect = () => {
        if (isRunning || workableRowCount === 0) return;
        setBrandMode('auto_detect');
        executeValueEngineeredAI('auto_detect');
    };

    /**
     * 1-Click Auto Detect started from the table viewer, with the modal open or closed: always
     * from the current BOQ (the plan's items, else the extracted table). `onProgress` follows the
     * run; `onDone` gets the offer (costed with `factors`, catalogue prices when none) and
     * `costWith(factors)` to cost the same rows again, or { status: 'empty' }. False when the
     * Value Engineer is already running.
     */
    const runAutoDetect = async ({ factors = null, onProgress = null, onDone = null } = {}) => {
        if (isRunning || backgroundRef.current) return false;
        const start = startingRows();
        if (start.rows.length === 0) {
            onDone?.({ status: 'empty' });
            return true;
        }
        const token = Date.now();
        backgroundRef.current = { token, factors: factors || CATALOGUE_PRICES, onProgress, onDone };
        lastLoadedTablesRef.current = originalTables;
        setRecategorizeMode(start.mode);
        setBrandMode('auto_detect');
        const result = await executeValueEngineeredAI('auto_detect', start.rows);
        if (backgroundRef.current?.token !== token) return true;
        // The table viewer shows the outcome, not the result card over its page.
        setBatchResult(null);
        // The offer is built from the rows once their last update is in (see deliverBackgroundRun).
        setBackgroundDone({ token, ...(result || { success: 0, error: 0, total: 0 }) });
        return true;
    };

    const canStartAI = workableRowCount > 0 && (
        brandMode === 'auto_detect'
            ? true
            : (brandMode === 'simple' ? globalBrand !== '' : Object.values(categoryBrands).some(b => b !== ''))
    );

    // ── 1-Click run from the table viewer ──
    // Its progress as the Value Engineer counts it: rows answered and matched, the item, the product found.
    // The status keeps the last model found while the next row is identified, under the mode's brand
    // label ("Auto Detected"), so the brand comes from the row that model was matched on.
    const reportBackgroundProgress = useEffectEvent(() => {
        const bg = backgroundRef.current;
        if (!bg?.onProgress) return;
        const matched = rows.filter(r => r.aiStatus === 'success');
        const update = {
            current: progress.current,
            total: progress.total,
            found: matched.length,
            stage: aiStatus.status,
            item: String(aiStatus.currentItem?.description || '')
        };
        const lastFound = aiStatus.model ? matched.find(r => r.selectedModel === aiStatus.model) : null;
        if (lastFound) {
            update.brand = lastFound.selectedBrand || '';
            update.model = aiStatus.model;
            update.image = aiStatus.image || lastFound.brandImage || '';
        }
        bg.onProgress(update);
    });
    useEffect(() => {
        reportBackgroundProgress();
    }, [progress, aiStatus]);

    // Its offer, built from the rows once the last row's update is in.
    const deliverBackgroundRun = useEffectEvent((done) => {
        const bg = backgroundRef.current;
        if (!bg || bg.token !== done.token) return;
        backgroundRef.current = null;
        const snapshot = rows;
        const { formattedData } = buildVeOffer(snapshot, bg.factors);
        bg.onDone?.({
            status: 'done',
            ...formattedData,
            stats: { success: done.success, error: done.error, total: done.total },
            costWith: (factors) => buildVeOffer(snapshot, factors).formattedData
        });
    });
    useEffect(() => {
        if (backgroundDone) deliverBackgroundRun(backgroundDone);
    }, [backgroundDone]);

    useImperativeHandle(ref, () => ({ runAutoDetect }));

    // The Value Engineer's live progress card and its result card (also over the table viewer
    // when the modal is closed during a run).
    const aiWidgets = (() => {
        const getActiveModals = () => {
            if (aiStatus.active) {
                const itemType = aiStatus.currentItem?.scope?.toLowerCase().includes('fitout') ? 'fitout' : 'furniture';
                return [{ type: itemType, status: aiStatus, progress: progress, isResult: false }];
            }
            if (batchResult) {
                return [{ type: 'furniture', status: {}, batchResult: batchResult, progress: progress, isResult: true }];
            }
            return [];
        };

        const activeModals = getActiveModals();

        return activeModals.map((modalData, idx) => {
            const { type, status, progress, isResult, batchResult: bRes } = modalData;
            const alignment = 'center';
            const minimizedOffset = 24;

            return (
                <AIPresentationModal
                    key={`ve-modal-${isResult ? 'result' : 'discovery'}`}
                    type={type}
                    isOpen={true}
                    onClose={() => {
                        if (isResult) setBatchResult(null);
                        else setAiStatus(prev => ({ ...prev, active: false }));
                    }}
                    tier="value-engineered"
                    alignment={alignment}
                    currentItem={status.currentItem}
                    batchResult={isResult ? bRes : null}
                    brand={status.brand}
                    foundModel={status.model}
                    foundImage={status.image}
                    progress={progress.total > 0 ? Math.round((progress.current / progress.total) * 100) : 0}
                    status={status.status}
                    swarm={swarm}
                    isMinimized={status.minimized}
                    onToggleMinimize={() => setAiStatus(prev => ({ ...prev, minimized: !prev.minimized }))}
                    minimizedOffset={minimizedOffset}
                    title={(activeRunMode || brandMode) === 'auto_detect' ? "Value Engineer - Auto Detect AI Active" : "Value Engineer - Category Based AI Active"}
                />
            );
        });
    })();

    if (!isOpen) return aiWidgets;

    return (
        <>
            <div className={mbs.overlay}>
                <div className={`${mbs.modalContainer} ${theme === 'light' ? mbs.light : ''}`} onClick={e => e.stopPropagation()}>

                    <div className={mbs.header}>
                        <div className={mbs.title}>
                             Value Engineered Offer
                        </div>
                        <div className={mbs.headerActions}>
                            <button
                                type="button"
                                className={`${mbs.projectPillBtn} ${projectMeta.hasBasics ? mbs.projectPillReady : ''}`}
                                onClick={() => openProjectSettings('core')}
                                title={projectMeta.displayLabel
                                    ? `Project: ${project.projectName || 'Untitled'}${project.clientName ? ` · ${project.clientName}` : ''} — Click to edit`
                                    : 'Set Project Name, Client, Revision, VAT & Submittal details'}
                            >
                                <span className={`${mbs.projectPillDot} ${projectMeta.hasBasics ? mbs.projectPillDotReady : ''}`} aria-hidden="true" />
                                <span className={mbs.projectPillLabel}>
                                    {projectMeta.displayLabel || 'Project Details'}
                                </span>
                            </button>
                            <button className={mbs.closeBtn} onClick={onClose}>×</button>
                        </div>
                    </div>

                    <div className={mbs.content}>

                        <div className={mbs.topSection}>
                            <div className={mbs.mainActions}>
                                <button className={`${mbs.actionCard} ${mbs.uploadBoqBtn}`} onClick={handleUploadBoqTrigger}>
                                    <span style={{ fontSize: '1.4rem' }}></span>
                                    <span>Upload BOQ</span>
                                </button>
                                <button className={`${mbs.actionCard} ${mbs.genBoqBtn}`} onClick={handleGenerateFromBoq}>
                                    <span style={{ fontSize: '1.4rem' }}></span>
                                    <span>Generate From BOQ</span>
                                </button>
                                <button className={`${mbs.actionCard} ${mbs.genPlanBtn}`} onClick={handleUploadPlanTrigger}>
                                    <span style={{ fontSize: '1.4rem' }}></span>
                                    <span>Upload Plan</span>
                                </button>
                                <button className={`${mbs.actionCard} ${mbs.createNewBtn}`} onClick={handleCreateNewBoq}>
                                    <span style={{ fontSize: '1.4rem' }}></span>
                                    <span>Create New BOQ</span>
                                </button>

                                <button
                                    className={`${mbs.actionCard} ${mbs.quickAutoDetectBtn} ${isRunning && activeRunMode === 'auto_detect' ? mbs.aiAutoFilling : ''}`}
                                    onClick={handleQuickAutoDetect}
                                    disabled={isRunning || workableRowCount === 0}
                                    title={workableRowCount === 0
                                        ? 'Upload or generate a BOQ first to run Auto Detect'
                                        : `Immediately auto-detect brands & models for all ${workableRowCount} BOQ item${workableRowCount === 1 ? '' : 's'}`}
                                >
                                    <span className={mbs.quickAutoDetectBadge}>1-Click</span>
                                    <span className={mbs.quickAutoDetectTitle}>
                                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                            <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
                                        </svg>
                                        {isRunning && activeRunMode === 'auto_detect'
                                            ? `DETECTING${progress.total > 0 ? ` (${progress.current}/${progress.total})` : '...'}`
                                            : 'AUTO DETECT AI'
                                        }
                                    </span>
                                    <span className={mbs.quickAutoDetectSub}>
                                        {isRunning && activeRunMode === 'auto_detect'
                                            ? 'Scanning specs & catalogs'
                                            : 'Instant Brand & Model'
                                        }
                                    </span>
                                </button>

                                <button
                                    className={`${mbs.actionCard} ${mbs.aiAutoFillBtn} ${isRunning && activeRunMode !== 'auto_detect' ? mbs.aiAutoFilling : ''}`}
                                    onClick={() => setIsConfigOpen(true)}
                                    disabled={isRunning}
                                    title="Configure AI strategy: Auto Detect, One Brand Match, or Categorized Match"
                                >
                                    <span className={mbs.aiBtnTitleRow}>
                                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                            <circle cx="12" cy="12" r="3" />
                                            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 0 1 0 4h-.09c-.66 0-1.25.4-1.51 1z" />
                                        </svg>
                                        <span>
                                            {isRunning && activeRunMode !== 'auto_detect'
                                                ? `AI RUNNING${progress.total > 0 ? ` (${progress.current}/${progress.total})` : '...'}`
                                                : 'AI VALUE ENGINEER'
                                            }
                                        </span>
                                    </span>
                                    <span className={mbs.aiConfigSub}>Brands &amp; Strategy</span>
                                </button>

                                <div className={mbs.recatControlCard} title="Keep uploaded BOQ order as-is or group by Item wise / Room wise">
                                    <span className={mbs.recatLabel}>Recategorize</span>
                                    <select
                                        className={mbs.recatSelect}
                                        value={recategorizeMode}
                                        onChange={(e) => setRecategorizeMode(e.target.value)}
                                        aria-label="Recategorize BOQ"
                                    >
                                        <option value="original">Original Order (As Is)</option>
                                        <option value="item">Item wise</option>
                                        <option value="room">Room wise</option>
                                    </select>
                                </div>

                                <div className={mbs.recatControlCard} title="Apply coordinated official manufacturer finishes across all BOQ items">
                                    <span className={mbs.recatLabel}>Palette</span>
                                    <select
                                        className={mbs.recatSelect}
                                        value={projectPalette}
                                        onChange={(e) => applyProjectPalette(e.target.value)}
                                        aria-label="Project Finish Palette"
                                    >
                                        {PROJECT_PALETTE_PRESETS.map(p => (
                                            <option key={p.id} value={p.id}>{p.label}</option>
                                        ))}
                                    </select>
                                </div>
                            </div>

                            <input
                                type="file"
                                ref={boqInputRef}
                                style={{ display: 'none' }}
                                accept=".xlsx,.xls,.pdf"
                                onChange={(e) => {
                                    handleFileSelect(e.target.files);
                                    e.target.value = '';
                                }}
                            />
                            <input
                                type="file"
                                ref={planInputRef}
                                style={{ display: 'none' }}
                                multiple
                                accept=".pdf,.jpg,.jpeg,.png"
                                onChange={(e) => {
                                    if (e.target.files && e.target.files.length > 0 && onUploadPlan) {
                                        setPendingSeed(true);
                                        onUploadPlan(e.target.files);
                                    }
                                    e.target.value = '';
                                }}
                            />
                        </div>

                        <div
                            className={`${mbs.tableContainer} ${isDragging ? mbs.dragging : ''}`}
                            onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
                            onDragLeave={() => setIsDragging(false)}
                            onDrop={handleDrop}
                        >
                            {batchResult && (
                                <div className={`${mbs.aiBatchNotification} ${batchResult.error > 0 ? mbs.aiBatchNotificationError : mbs.aiBatchNotificationSuccess}`}>
                                    <span>
                                        VE Batch Complete — <strong>{batchResult.success || 0}</strong> matched, <strong>{batchResult.error || 0}</strong> failed
                                    </span>
                                    <button className={mbs.notificationClose} onClick={() => setBatchResult(null)}>×</button>
                                </div>
                            )}

                            {rows.length > 0 ? (
                                <div className={mbs.tableScrollWrapper}>
                                    <table className={mbs.budgetTable}>
                                        <thead>
                                            <tr>
                                                <th style={{ width: '50px', textAlign: 'center' }}>Sl</th>
                                                <th style={{ width: '80px', textAlign: 'center' }}>Ref Img</th>
                                                <th style={{ width: '200px', textAlign: 'left' }}>Description</th>
                                                <th style={{ width: '80px', textAlign: 'center' }}>Brand Img</th>
                                                <th style={{ width: '200px', textAlign: 'left' }}>Brand Desc</th>
                                                <th style={{ width: '50px', textAlign: 'center' }}>Qty</th>
                                                <th style={{ width: '50px', textAlign: 'center' }}>Unit</th>
                                                <th style={{ width: '80px', textAlign: 'right' }}>Rate</th>
                                                <th style={{ width: '90px', textAlign: 'right' }}>Amount</th>
                                                <th style={{ width: '180px', textAlign: 'left' }}>Product Selection</th>
                                                <th style={{ width: '60px', textAlign: 'center' }}>Action</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {groupedRows.map((row, gIdx) => {
                                                const prevRow = gIdx > 0 ? groupedRows[gIdx - 1] : null;
                                                const showSubheader = row.sectionLabel && (!prevRow || prevRow.sectionLabel !== row.sectionLabel);
                                                const origIdx = rows.findIndex(r => String(r.id) === String(row.id));
                                                return (
                                                    <Fragment key={row.id || gIdx}>
                                                        {showSubheader && (
                                                            <tr className={mbs.locationDivider}>
                                                                <td colSpan={11}>
                                                                    <div className={mbs.locationDividerText} style={{ textTransform: 'uppercase', fontSize: '0.88rem' }}>
                                                                        {row.sectionLabel}
                                                                    </div>
                                                                </td>
                                                            </tr>
                                                        )}
                                                        {renderVeRow(row, origIdx !== -1 ? origIdx : gIdx, row.sn)}
                                                    </Fragment>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                            ) : (
                                <div style={{ flex: 1, display: 'flex', width: '100%', height: '100%', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: '#64748b' }}>
                                    <div style={{ fontSize: '3rem', opacity: 0.2 }}></div>
                                    <div style={{ marginTop: '1rem' }}>Drag and Drop BOQ files here, or click "Upload BOQ".</div>
                                </div>
                            )}
                        </div>

                    </div>

                    <div className={mbs.footer}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', gap: '0.75rem', flexWrap: 'wrap' }}>
                            {rows.some(r => (r.setType && r.setType !== 'single') || r.setOption) ? (
                                <div className={mbs.setExportControl}>
                                    <span>Sets ({rows.filter(r => r.setType && r.setType !== 'single').length}):</span>
                                    <select
                                        className={mbs.setExportSelect}
                                        value={setExportMode}
                                        onChange={e => setSetExportMode(e.target.value)}
                                        title="How set rows are written into the offer"
                                    >
                                        <option value="lump_sum">One line per set (keeps BOQ rows)</option>
                                        <option value="include_sub_items">Set line + components (12.1, 12.2…)</option>
                                    </select>
                                    <label className={mbs.setExportCheck} title="Adds each matched alternative (e.g. set of folding tables) as an extra line marked Optional — not counted in totals">
                                        <input type="checkbox" checked={exportSetOptions} onChange={e => setExportSetOptions(e.target.checked)} />
                                        Include options as optional lines
                                    </label>
                                </div>
                            ) : <div />}
                            <button
                                className={mbs.applyCostingBtn}
                                disabled={rows.length === 0}
                                onClick={() => setIsCostingOpen(true)}
                            >
                                Apply Costing & Review
                            </button>
                        </div>

                        <div className={mbs.footerDivider} />

                        <div className={mbs.exportGroup}>
                            <label
                                className={mbs.compareToggleLabel}
                                title="Include side-by-side Original BOQ Description & Reference Image comparison against Selected Brand Description & Photo in exports"
                            >
                                <input
                                    type="checkbox"
                                    checked={includeOriginalComparison}
                                    onChange={(e) => setIncludeOriginalComparison(e.target.checked)}
                                    disabled={Boolean(exportingFormat)}
                                />
                                <span>Original vs Brand</span>
                            </label>
                            <DesignBuildButton
                                compact
                                getTables={() => buildVeOffer(rows, costingFactors || CATALOGUE_PRICES).formattedData.tables}
                                title="Value Engineered offer"
                            />
                            <button
                                className={mbs.exportBtn}
                                onClick={handleVeExportPDF}
                                disabled={rows.length === 0 || Boolean(exportingFormat)}
                                title="Export Value Engineered Offer PDF (with Original vs Brand comparison)"
                            >
                                {exportingFormat === 'offer_pdf' ? 'Exporting PDF…' : 'Offer PDF'}
                            </button>
                            <button
                                className={mbs.exportBtn}
                                onClick={handleVeExportExcel}
                                disabled={rows.length === 0 || Boolean(exportingFormat)}
                                title="Export Value Engineered Offer Excel (with Original vs Brand comparison)"
                            >
                                {exportingFormat === 'offer_excel' ? 'Exporting Excel…' : 'Offer Excel'}
                            </button>
                            <button
                                className={mbs.exportBtn}
                                onClick={handleVeExportPPTX}
                                disabled={rows.length === 0 || Boolean(exportingFormat)}
                                title="Export 16:9 PowerPoint Presentation (side-by-side Original vs Selected Brand slides)"
                            >
                                {exportingFormat === 'pptx' ? 'Exporting PPTX…' : 'Presentation'}
                            </button>
                            <button
                                className={mbs.exportBtn}
                                onClick={handleVeExportPresentationPDF}
                                disabled={rows.length === 0 || Boolean(exportingFormat)}
                                title="Export Presentation PDF (landscape Original vs Selected Brand comparison cards)"
                            >
                                {exportingFormat === 'pres_pdf' ? 'Exporting PDF…' : 'PDF'}
                            </button>
                            <button
                                className={mbs.exportBtn}
                                onClick={handleVeExportMAS}
                                disabled={rows.length === 0 || Boolean(exportingFormat)}
                                title="Export Material Approval Sheet (MAS) with Specified vs Proposed compliance table"
                            >
                                {exportingFormat === 'mas' ? 'Exporting MAS…' : 'MAS'}
                            </button>
                            <button
                                className={`${mbs.exportBtn} ${mbs.exportRfqBtn}`}
                                onClick={handleVeExportRFQ}
                                disabled={rows.length === 0 || Boolean(exportingFormat)}
                                title="Split Value Engineered BOQ by Brand into ready-to-send Supplier RFQ Excel sheets (ZIP pack)"
                            >
                                {exportingFormat === 'rfq' ? 'Exporting RFQ…' : 'RFQ by Brand'}
                            </button>
                        </div>
                    </div>
                </div>
            </div>

            {/* Premium Image Preview Overlay */}
            {previewImage && (
                <div className={mbs.previewOverlay} onClick={(e) => { e.stopPropagation(); setPreviewImage(null); setPreviewLogo(null); setPreviewBrand(null); setPreviewModel(null); }}>
                    <div className={mbs.previewContent} onClick={e => e.stopPropagation()}>
                        <div className={mbs.previewMain}>
                            <img
                                src={previewImage}
                                alt={previewModel || "Product Full View"}
                                className={mbs.previewImage}
                                onError={(e) => {
                                    e.target.src = 'https://placehold.co/600x400?text=Image+Not+Available';
                                }}
                            />
                        </div>

                        <div className={mbs.previewFooter}>
                            <div className={mbs.previewDetails} style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                                {previewLogo && (
                                    <img
                                        src={getFullUrl(previewLogo)}
                                        alt=""
                                        style={{ height: '24px', maxWidth: '80px', objectFit: 'contain', background: 'rgba(255,255,255,0.95)', padding: '2px 6px', borderRadius: '4px' }}
                                        onError={(e) => { e.target.style.display = 'none'; }}
                                    />
                                )}
                                <div>
                                    <div className={mbs.previewTitle}>{previewBrand || 'Product View'}</div>
                                    <div className={mbs.previewSubtitle}>{previewModel || ''}</div>
                                </div>
                            </div>
                            <button
                                className={mbs.previewCloseBtn}
                                onClick={() => { setPreviewImage(null); setPreviewLogo(null); setPreviewBrand(null); setPreviewModel(null); }}
                            >
                                <i className="ri-close-line"></i>
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Plan Preview Overlay */}
            {planPreviewOpen && planPreviewUrl && (
                <div className={mbs.previewOverlay} onClick={() => setPlanPreviewOpen(false)}>
                    <div className={mbs.previewContent} onClick={e => e.stopPropagation()}>
                        <div className={mbs.previewMain}>
                            {isPdfPlan(planPreviewType, planPreviewName) ? (
                                <PlanPreview
                                    url={planPreviewUrl}
                                    type={planPreviewType}
                                    name={planPreviewName}
                                    className={mbs.previewImage}
                                    fallbackClassName={mbs.previewFallback}
                                />
                            ) : (
                                <img
                                    src={planPreviewUrl}
                                    alt={planPreviewName || 'Plan preview'}
                                    className={mbs.previewImage}
                                    onError={(e) => {
                                        e.target.src = 'https://placehold.co/900x600?text=Preview+Not+Available';
                                    }}
                                />
                            )}
                        </div>

                        <div className={mbs.previewFooter}>
                            <div className={mbs.previewDetails}>
                                <div className={mbs.previewTitle}>Uploaded Plan</div>
                                <div className={mbs.previewSubtitle}>{planPreviewName || ''}</div>
                            </div>
                            <button
                                className={mbs.previewCloseBtn}
                                onClick={() => setPlanPreviewOpen(false)}
                            >
                                <i className="ri-close-line"></i>
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {isConfigOpen && (
                <div className={afStyles.overlay} style={{ zIndex: 99999 }} onClick={() => setIsConfigOpen(false)}>
                    <div className={`${afStyles.modal} ${afStyles.veModal} ${theme === 'light' ? afStyles.light : ''}`} onClick={e => e.stopPropagation()}>
                        <div className={afStyles.header}>
                            <div className={afStyles.veHeaderTitleGroup}>
                                <div className={afStyles.veHeaderIcon} aria-hidden="true">
                                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                        <path d="M12 2L14.8 8.6L22 9.3L16.5 14L18.2 21L12 17.3L5.8 21L7.5 14L2 9.3L9.2 8.6L12 2Z" />
                                    </svg>
                                </div>
                                <div>
                                    <h2>AI Value Engineer Config</h2>
                                    <p className={afStyles.veHeaderSubtitle}>Choose how AI matches your BOQ items to contract brands &amp; catalogs</p>
                                </div>
                            </div>
                            <button className={afStyles.closeBtn} onClick={() => setIsConfigOpen(false)}>×</button>
                        </div>

                        <div className={afStyles.content}>
                            <div className={afStyles.section} style={{ marginBottom: '0.5rem' }}>
                                <div className={afStyles.brandSectionHeader} style={{ marginBottom: '0.85rem' }}>
                                    <span className={afStyles.sectionTitle} style={{ marginBottom: 0 }}>Select Target Strategy</span>
                                </div>

                                {/* High-Visibility Auto Detect Hero Card */}
                                <div
                                    className={`${afStyles.autoDetectCard} ${brandMode === 'auto_detect' ? afStyles.autoDetectCardActive : ''}`}
                                    onClick={() => setBrandMode(brandMode === 'auto_detect' ? 'simple' : 'auto_detect')}
                                    role="button"
                                    tabIndex={0}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter' || e.key === ' ') {
                                            e.preventDefault();
                                            setBrandMode(brandMode === 'auto_detect' ? 'simple' : 'auto_detect');
                                        }
                                    }}
                                >
                                    <div className={afStyles.autoDetectMain}>
                                        <div className={afStyles.autoDetectIconBox} aria-hidden="true">
                                            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                                <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
                                            </svg>
                                        </div>
                                        <div className={afStyles.autoDetectBody}>
                                            <div className={afStyles.autoDetectTitleRow}>
                                                <span className={afStyles.autoDetectTitle}>Auto Detect Brand &amp; Model</span>
                                                <span className={afStyles.recommendedBadge}>Recommended</span>
                                                {brandMode === 'auto_detect' && (
                                                    <span className={afStyles.activeBadge}>Active</span>
                                                )}
                                            </div>
                                            <div className={afStyles.autoDetectDesc}>
                                                Specification &amp; model-driven matching: AI dynamically extracts each item&apos;s brand and model from the BOQ description and matches live catalogs automatically.
                                            </div>
                                            <div className={afStyles.autoDetectChips}>
                                                <span className={afStyles.autoDetectChip}>Zero Manual Setup</span>
                                                <span className={afStyles.autoDetectChip}>Multi-Brand BOQ</span>
                                                <span className={afStyles.autoDetectChip}>Smart SKU Pre-Scan</span>
                                            </div>
                                        </div>
                                    </div>

                                    <div className={afStyles.autoDetectRight}>
                                        <div
                                            className={`${afStyles.toggleSwitch} ${brandMode === 'auto_detect' ? afStyles.toggleSwitchOn : ''}`}
                                            role="switch"
                                            aria-checked={brandMode === 'auto_detect'}
                                            aria-label="Toggle Auto Detect Brand & Model"
                                        >
                                            <div className={afStyles.toggleKnob} />
                                        </div>
                                        <button
                                            type="button"
                                            className={afStyles.quickRunInlineBtn}
                                            disabled={isRunning || workableRowCount === 0}
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                handleQuickAutoDetect();
                                            }}
                                            title={workableRowCount === 0 ? 'Upload or generate a BOQ first' : 'Run Auto Detect immediately'}
                                        >
                                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                                <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
                                            </svg>
                                            Run Now
                                        </button>
                                    </div>
                                </div>

                                <div className={afStyles.strategyDivider}>Or Select Manual Brand Override</div>

                                <div className={afStyles.strategyGrid}>
                                    <button
                                        type="button"
                                        onClick={() => setBrandMode('simple')}
                                        className={`${afStyles.strategyCard} ${brandMode === 'simple' ? afStyles.strategyCardSimpleActive : ''}`}
                                    >
                                        <div className={afStyles.strategyCardTop}>
                                            <span className={afStyles.strategyCardTitle}>One Brand Match</span>
                                            <span className={`${afStyles.strategyRadio} ${brandMode === 'simple' ? afStyles.strategyRadioSimple : ''}`} />
                                        </div>
                                        <div className={afStyles.strategyCardDesc}>
                                            Apply a single contract brand globally to match all furniture items.
                                        </div>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => setBrandMode('advanced')}
                                        className={`${afStyles.strategyCard} ${brandMode === 'advanced' ? afStyles.strategyCardAdvancedActive : ''}`}
                                    >
                                        <div className={afStyles.strategyCardTop}>
                                            <span className={afStyles.strategyCardTitle}>Categorized Match</span>
                                            <span className={`${afStyles.strategyRadio} ${brandMode === 'advanced' ? afStyles.strategyRadioAdvanced : ''}`} />
                                        </div>
                                        <div className={afStyles.strategyCardDesc}>
                                            Assign a dedicated brand per category (Desking, Seating, Soft Seating, Accessories).
                                        </div>
                                    </button>
                                </div>

                                {brandMode === 'auto_detect' && (
                                    <div className={`${afStyles.autoDetectReadyBanner} ${workableRowCount === 0 ? afStyles.autoDetectReadyBannerWarn : ''}`}>
                                        <div className={afStyles.autoDetectReadyIcon} aria-hidden="true">
                                            {workableRowCount > 0 ? (
                                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                                    <polyline points="20 6 9 17 4 12" />
                                                </svg>
                                            ) : (
                                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                                                    <circle cx="12" cy="12" r="10" />
                                                    <line x1="12" y1="8" x2="12" y2="12" />
                                                    <line x1="12" y1="16" x2="12.01" y2="16" />
                                                </svg>
                                            )}
                                        </div>
                                        <div>
                                            {workableRowCount > 0 ? (
                                                <>
                                                    <strong>Ready to Auto Detect {workableRowCount} BOQ item{workableRowCount === 1 ? '' : 's'}.</strong> No brand selection needed — AI will pre-scan descriptions, identify brands &amp; models, and fetch verified pricing &amp; images.
                                                </>
                                            ) : (
                                                <>
                                                    <strong>No BOQ items loaded yet.</strong> Upload a BOQ, generate from BOQ/Plan, or add rows first to launch AI matching.
                                                </>
                                            )}
                                        </div>
                                    </div>
                                )}

                                {brandMode === 'simple' && (
                                    <div className={afStyles.tierGroup} style={{ borderColor: '#3b82f660', marginBottom: 0 }}>
                                        <div className={afStyles.tierHeader}>
                                            <div className={afStyles.tierLabel}>
                                                <span className={afStyles.tierDot} style={{ background: '#3b82f6' }} />
                                                <span style={{ color: '#3b82f6' }}>Global Brand Selection</span>
                                            </div>
                                        </div>
                                        <div style={{ padding: '0 0.25rem 0.25rem' }}>
                                            <BrandDropdown
                                                brands={furnitureBrands}
                                                selectedBrands={globalBrand}
                                                onSelect={(b) => setGlobalBrand(b.name)}
                                                placeholder="Choose Global Brand..."
                                            />
                                        </div>
                                    </div>
                                )}

                                {brandMode === 'advanced' && Object.keys(VE_UI_CONFIG.labels).map(cat => (
                                    <div key={cat} className={afStyles.tierGroup} style={{ borderColor: '#8b5cf660', marginBottom: '0.85rem' }}>
                                        <div className={afStyles.tierHeader}>
                                            <div className={afStyles.tierLabel}>
                                                <span className={afStyles.tierDot} style={{ background: '#8b5cf6' }} />
                                                <span style={{ color: '#8b5cf6' }}>{VE_UI_CONFIG.labels[cat]}</span>
                                                <span style={{ marginLeft: '10px', fontSize: '0.75rem', color: 'var(--text-secondary)', fontWeight: 500 }}>{VE_UI_CONFIG.hints[cat]}</span>
                                            </div>
                                        </div>
                                        <div style={{ padding: '0 0.25rem 0.25rem' }}>
                                            <BrandDropdown
                                                brands={furnitureBrands}
                                                selectedBrands={categoryBrands[cat]}
                                                onSelect={(b) => setCategoryBrands(prev => ({ ...prev, [cat]: b.name }))}
                                                placeholder={`Select Brand for ${VE_UI_CONFIG.labels[cat]}...`}
                                            />
                                        </div>
                                    </div>
                                ))}

                            </div>
                        </div>

                        <div className={afStyles.footer}>
                            <button className={afStyles.btnCancel} onClick={() => setIsConfigOpen(false)}>Cancel</button>
                            <button
                                className={`${afStyles.btnConfirm} ${brandMode === 'auto_detect' ? afStyles.btnConfirmAuto : ''}`}
                                disabled={!canStartAI || isRunning}
                                onClick={() => executeValueEngineeredAI()}
                            >
                                {brandMode === 'auto_detect' ? (
                                    <>
                                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                            <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
                                        </svg>
                                        Start Auto Detect AI
                                    </>
                                ) : brandMode === 'simple' ? (
                                    'Start One-Brand Match'
                                ) : (
                                    'Start Categorized Match'
                                )}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            <CostingModal
                isOpen={isCostingOpen}
                onClose={() => setIsCostingOpen(false)}
                initialFactors={costingFactors}
                onApply={handleApplyCosting}
            />

            <SpecialistModal
                isOpen={!!specialistData}
                onClose={() => setSpecialistData(null)}
                data={specialistData}
            />

            {aiWidgets}

            {galleryModal.isOpen && (
                <ImageGalleryModal
                    images={galleryModal.images}
                    initialIndex={galleryModal.initialIndex}
                    title={galleryModal.title}
                    subtitle={galleryModal.subtitle}
                    brandLogo={galleryModal.brandLogo}
                    brandName={galleryModal.brandName}
                    onRemoveImage={galleryModal.rowIndex !== undefined && galleryModal.rowIndex !== null ? (removedIdx) => {
                        const rowIdx = galleryModal.rowIndex;
                        const isRef = galleryModal.targetField === 'ref';
                        const currentImgs = (Array.isArray(galleryModal.images) ? galleryModal.images : [galleryModal.images])
                            .map(img => (typeof img === 'string' ? img : (img?.url || img?.data || img?.src || '')))
                            .filter(Boolean);
                        const updated = currentImgs.filter((_, idx) => idx !== removedIdx);

                        setRows(prevRows => {
                            const next = [...prevRows];
                            if (isRef) {
                                next[rowIdx] = {
                                    ...next[rowIdx],
                                    imageRefs: updated,
                                    imageRef: updated[0] || null
                                };
                            } else {
                                next[rowIdx] = {
                                    ...next[rowIdx],
                                    brandImage: updated[0] || '',
                                    brandImages: updated
                                };
                            }
                            return next;
                        });
                        setGalleryModal(prev => ({ ...prev, images: updated }));
                    } : null}
                    onClose={() => setGalleryModal(prev => ({ ...prev, isOpen: false }))}
                />
            )}
        </>
    );
}