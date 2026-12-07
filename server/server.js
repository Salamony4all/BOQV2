console.log('🏁 [Server] Loading dependencies...');
import './loadEnv.js';
import './nodePolyfills.js'; // MUST be before pdfjs — patches DOMMatrix etc. on globalThis
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import path from 'path';
import { promises as fs } from 'fs';
import crypto from 'crypto';
import fs_sync from 'fs';
import { fileURLToPath } from 'url';
import { extractExcelData } from './fastExtractor.js';
import { CleanupService } from './cleanupService.js';
import {
  uploadToSupabase,
  listSupabaseFiles,
  deleteFromSupabase,
  supabase,
  supabaseAdmin,
  getSupabaseBrands,
  getSupabaseStats,
  createSignedPlanUploadUrl,
  downloadPlanFromStorage,
  mirrorImageToSupabaseStorage
} from './utils/supabaseStorage.js';
import {
  detectCustomFabrication
} from './utils/customFabricationDetector.js';
import {
  listFitoutCatalog,
  listFabricationCatalog,
  createFabricationItem,
  deleteFabricationItem,
  searchFabricationHybrid,
  searchFitoutHybrid,
  fitoutHeadline,
  searchProductsHybrid,
  buildSpecHash,
  getMatchCache,
  setMatchCache,
  enqueueScrapeJob,
  getScrapeJob,
  updateScrapeJob,
  listScrapeJobs,
  normalizeBudgetTier,
  hasNormalizedSchema,
  resolveBenchmarkPriceOMR
} from './repositories/supabaseCatalogRepo.js';
import { matchMultiBudgetBatch } from './utils/multiBudgetBatchMatcher.js';
import { runSupabaseScrapeJob, discoverProductUrls } from './utils/supabaseNativeScraper.js';
import { syncLocalToSupabase } from './scripts/syncLocalToSupabase.js';
import axios from 'axios';
import https from 'https';
import { ExcelDbManager } from './excelManager.js';
import { convertXlsToXlsx } from './utils/xlsToXlsxConverter.js';
import { brandStorage, kv } from './storageProvider.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import { isCatalogAdmin, requireCatalogAdmin, queueCatalogChange, listReview, countPending, decide } from './catalogReview.js';
import { getAiMatch, identifyModel, fetchProductDetails, searchAndEnrichModel, analyzePlan, matchFitoutItem, autoMatchSingleBrand, autoMatchMultiBrand, VALID_OPENROUTER_MODELS, VALID_NVIDIA_MODELS, GOOGLE_MODEL, OPENROUTER_MODEL, NVIDIA_MODEL, aiKeyStorage } from './utils/llmUtils.js';
import { veMatchAuto, vePrescanBrands, detectSpecifiedBrandInText, extractSpecifiedProductDetails, cleanDomainToBrand, isMarketplaceUrl, generateCrossBrandAlternatives, generateCrossBrandAlternativesAsync, isProductIdentityAligned, isGarbageProductDesc, hasScreenSizeConflict } from './utils/veAutoDetectUtils.js';
import { veMatchSimple, veMatchAdvanced, veGetProductDetails, veRouteCategories } from './utils/veMatchUtils.js';
import { listClaudeModels } from './utils/anthropic.js';
import { generatePresentationPdf } from './utils/pptxExportService.js';
import { convertEmfToPng } from './utils/emfConverter.js';
import Fuse from 'fuse.js';
import { TAXONOMY } from './utils/normalizer.js';
import tenderRouter from './tenderRoutes.js';
import { authGuard, userOf } from './authGuard.js';
import llmProxyRouter from './llmProxyRoutes.js';
import scannerRouter from './scannerRoutes.js';
import { findSemanticMatches, ensureBrandCatalogEmbeddings } from './embeddingService.js';
import { readSettings, writeSettings, getPublicSettings } from './settings.js';
import { isLensHeadlessAvailable, scrapeLensVisualMatches, isLensWalled } from './utils/lensHeadless.js';
import { searchViaJar, fetchImageBytes, jarStatus } from './utils/lensJar.js';
import { enrichBrandFromOfficialSite } from './utils/brandEnricher.js';
import { enrichBrandFromArchitonic } from './utils/architonicAdapter.js';
import { fetchProductFacts } from './utils/jsonldVerifier.js';
import { VE_CATEGORY_CONFIG, classifyFurnishingCategory, isGenuineContractBrand, findBrandInCatalog, NON_BRAND_MODEL_WORDS, BRAND_ALIASES } from './utils/veCategoryPriority.js';
import { normalizeCatalogCategory, cleanBrandProducts } from './utils/catalogTreeCleaner.js';
import { runWebFirstGroundedMatch } from './utils/webFirstMatcher.js';
import { isHospitalitySpec, hospitalityPriority, isBudgetBrand, HOSPITALITY_EXCLUDED_BRANDS } from '../src/utils/hospitalityTier.js';
import { itemTypeSearch } from './utils/itemTypes.js';
import { closestNote, itemCacheTag, keepIndoor, lineItemOf, productItemOf, productsForItem, setsForLine } from './utils/catalogItemTags.js';
import { isBedSpecHeadline, expandNumberWords } from './utils/specArchetypes.js';
import { getCanonicalBrandLogo, getCanonicalBrandWebsite, resolveBrandLogo, classifyContractCategory, CONTRACT_BRAND_LOGOS } from './utils/brandLogos.js';
import { matchWorkstationSet } from './utils/workstationSetMatcher.js';
import { fetchLiveProductImage, cleanTechnicalDescription, verifyImageUrl, searchIkeaOmanProduct, isBadOrOffDomainImageUrl } from './utils/veImageEnricher.js';
import { enrichProductFromLiveWeb } from './utils/veLiveEnricher.js';
import { matchCommercialEquipmentSeed } from './data/commercialEquipmentSeed.js';
import { resolveItemFinishes } from '../src/utils/officialBrandFinishes.js';
import { verifyImagePairing } from './utils/veImageVerification.js';
import { discoverOfficialOriginViaWeb } from './utils/webSearchUtils.js';
import { assertSafeExternalUrl, safeAxiosGet } from './utils/urlSecurity.js';
import { resolveProductGlbUrl, resolveGlbUpstreamSource, packShapeOnlyGlb } from './utils/glbModelCatalog.js';
import { resolveProductTier } from './utils/productTierUtils.js';
import { resolveSafeSessionPrefix } from './utils/sessionStorage.js';
import {
  getRouterHealthSnapshot,
  ingestLiveGoogleModels,
  ensureLiveCatalogSynced,
  refreshLiveGoogleCatalog
} from './utils/freeModelRouter.js';

// ALL heavy PDF/Vision extractors are LAZY to prevent Vercel boot crash
// (pdfProductExtractor uses pdfjs, visionBOQExtractor uses Playwright)
let _pdfProductExtractor = null;
let _parallelBOQExtractor = null;
let _visionBOQExtractor = null;
let _pdfRenderer = null;
let _wordExtractorService = null;
let _wordExtractorMtimeMs = 0;

async function getPdfProductExtractor() {
  if (!_pdfProductExtractor) {
    _pdfProductExtractor = await import('./pdfProductExtractor.js');
  }
  return _pdfProductExtractor;
}
async function getParallelBOQExtractor() {
  if (!_parallelBOQExtractor) {
    _parallelBOQExtractor = await import('./parallelBOQExtractor.js');
  }
  return _parallelBOQExtractor;
}
async function getVisionBOQExtractor() {
  if (!_visionBOQExtractor) {
    _visionBOQExtractor = await import('./visionBOQExtractor.js');
  }
  return _visionBOQExtractor;
}
async function getPdfRenderer() {
  if (!_pdfRenderer) {
    _pdfRenderer = await import('./utils/pdfRenderer.js');
  }
  return _pdfRenderer;
}

async function getWordExtractorService() {
  // V12 diagnostic/cache-bust loader: reloads wordExtractorService.js when file mtime changes.
  const extractorPath = path.join(__dirname, 'wordExtractorService.js');
  let mtimeMs = Date.now();

  try {
    mtimeMs = fs_sync.statSync(extractorPath).mtimeMs;
  } catch (err) {
    console.warn(`[WordPdfExtractor] Could not stat extractor file: ${err.message}`);
  }

  if (!_wordExtractorService || _wordExtractorMtimeMs !== mtimeMs) {
    _wordExtractorMtimeMs = mtimeMs;
    _wordExtractorService = await import(`./wordExtractorService.js?v=${mtimeMs}`);
    console.log(`[WordPdfExtractor] Loaded extractor module mtime=${mtimeMs}`);
  }

  return _wordExtractorService;
}

// Scraper imports are LAZY (dynamic) to prevent Vercel serverless boot crash
// Playwright/Crawlee/Puppeteer-core cannot be imported at module level on Vercel
let _ScraperService = null;
let _StructureScraper = null;
let _BrowserlessScraper = null;
let _ScrapingBeeScraper = null;

async function getScraperService() {
  if (!_ScraperService) {
    const m = await import('./scraper.js');
    _ScraperService = m.default;
  }
  return new _ScraperService();
}
async function getStructureScraper() {
  if (!_StructureScraper) {
    const m = await import('./structureScraper.js');
    _StructureScraper = m.default;
  }
  return new _StructureScraper();
}
async function getBrowserlessScraper() {
  if (!_BrowserlessScraper) {
    const m = await import('./browserlessScraper.js');
    _BrowserlessScraper = m.default;
  }
  return new _BrowserlessScraper();
}
async function getScrapingBeeScraper() {
  if (!_ScrapingBeeScraper) {
    const m = await import('./scrapingBeeScraper.js');
    _ScrapingBeeScraper = m.default;
  }
  return new _ScrapingBeeScraper();
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

process.on('uncaughtException', (err) => {
  console.error('🔥 UNCAUGHT EXCEPTION:', err);
});
process.on('unhandledRejection', (reason, promise) => {
  console.error('🔥 UNHANDLED REJECTION:', reason);
});

async function extractAndUploadNativePdfImages(filePath, sessionId) {
  const fs = await import('fs');
  const mupdf = await import('mupdf');

  const data = await fs.promises.readFile(filePath);
  const doc = mupdf.Document.openDocument(new Uint8Array(data), 'application/pdf');
  const pageCount = doc.countPages();

  const imagesToUpload = []; // { pageIdx, y, imgY, pngBytes, snAnchors }
  const snImageMap = new Map(); // `${pageIdx}_${sn}` -> supabaseUrl

  for (let pageIdx = 0; pageIdx < pageCount; pageIdx++) {
    try {
      const page = doc.loadPage(pageIdx);
      let headerY = -1;
      let tableStartY = -1;
      const snAnchors = [];

      // 1. EXTRACT ALL TEXT LINES
      const lines = [];
      page.toStructuredText().walk({
        onLine(bbox, line) {
          lines.push({ bbox, text: line.trim().toLowerCase() });
        }
      });

      // 2. DETECT HEADER
      let maxHits = 0;
      const keywords = ['sl.no', 's.n', 'sr.no', 'no.', 'item', 'description', 'image', 'qty', 'unit', 'total', 'rate', 'price'];
      for (let i = 0; i < lines.length; i++) {
        let hits = 0;
        let currentY = lines[i].bbox[1];
        for (let j = 0; j < lines.length; j++) {
          if (Math.abs(lines[j].bbox[1] - currentY) < 15) {
            for (const k of keywords) {
              if (lines[j].text.includes(k)) hits++;
            }
          }
        }
        if (hits > maxHits) {
          maxHits = hits;
          headerY = currentY;
        }
      }

      // 3. IDENTIFY ALL SN ANCHORS
      for (const line of lines) {
        if (line.bbox[0] < 120) {
          const snMatch = line.text.match(/^\s*(\d+)[.\s-]*$/);
          if (snMatch) {
            const snVal = parseInt(snMatch[1]).toString();
            const midY = (line.bbox[1] + line.bbox[3]) / 2;
            snAnchors.push({ sn: snVal, y: midY });
            if (tableStartY === -1 || line.bbox[1] < tableStartY) {
              tableStartY = line.bbox[1];
            }
          }
        }
      }

      const hardLogoBoundary = tableStartY !== -1 ? tableStartY : (headerY !== -1 ? headerY : 150);

      // 4. COLLECT IMAGES
      page.toStructuredText('preserve-images').walk({
        onImageBlock(bbox, _transform, image) {
          try {
            const w = bbox[2] - bbox[0];
            const h = bbox[3] - bbox[1];
            const imgY = (bbox[1] + bbox[3]) / 2;
            const aspectRatio = w / h;
            if (aspectRatio > 4 || aspectRatio < 0.25) return;
            if (bbox[1] < (hardLogoBoundary - 10)) return;
            if (w < 20 || h < 20) return;

            const pngBytes = image.toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, false).asPNG();
            if (pngBytes.length < 500) return;

            imagesToUpload.push({
              pageIdx,
              y: bbox[1],
              imgY,
              pngBytes,
              snAnchors
            });
          } catch (err) { }
        }
      });
    } catch (pageErr) {
      console.warn(`[extractAndUploadNativePdfImages] Page ${pageIdx + 1} extraction failed:`, pageErr.message);
    }
  }

  // Upload in parallel
  const pageImagesMap = new Map();

  await Promise.all(imagesToUpload.map(async (img) => {
    try {
      const filename = `${resolveSafeSessionPrefix(sessionId)}/mupdf-crops/${crypto.randomUUID()}.png`;
      if (supabase) {
        const uploadResult = await uploadToSupabase('assets', filename, Buffer.from(img.pngBytes), {
          contentType: 'image/png'
        });
        if (uploadResult && uploadResult.url) {
          const pageNum = img.pageIdx + 1;
          if (!pageImagesMap.has(pageNum)) {
            pageImagesMap.set(pageNum, []);
          }
          pageImagesMap.get(pageNum).push({
            url: uploadResult.url,
            y: img.y
          });

          // Match SN (Spatial Lock)
          let matchedSN = null;
          let bestDist = 120;
          for (const anchor of img.snAnchors) {
            const vDist = Math.abs(anchor.y - img.imgY);
            if (vDist < bestDist) {
              bestDist = vDist;
              matchedSN = anchor.sn;
            }
          }
          if (matchedSN) {
            snImageMap.set(`${img.pageIdx}_${matchedSN}`, uploadResult.url);
          }
        }
      }
    } catch (uploadErr) {
      console.error('[mupdf-upload] Failed upload:', uploadErr.message);
    }
  }));

  // Sort each page's images by Y coordinate
  for (const [pageNum, imgs] of pageImagesMap.entries()) {
    imgs.sort((a, b) => a.y - b.y);
  }

  return { pageImagesMap, snImageMap };
}

async function processTextTablesWithNativeImages(fastapiRes, filePath, uploadId, sessionId, layoutsPromise = null) {
  const fs = await import('fs');
  const { renderPDFWithLayout } = await getPdfRenderer();
  const { _saveAndPairImage } = await getParallelBOQExtractor();

  // Run MuPDF image extraction natively and upload to Supabase
  let mupdfLayout = { pageImagesMap: new Map(), snImageMap: new Map() };
  try {
    console.log(`[processTextTablesWithNativeImages] Running MuPDF image extraction & uploading to Supabase...`);
    mupdfLayout = await extractAndUploadNativePdfImages(filePath, sessionId);
    console.log(`[processTextTablesWithNativeImages] MuPDF complete. Spatial locks count: ${mupdfLayout.snImageMap.size}`);
  } catch (mupdfErr) {
    console.error(`[processTextTablesWithNativeImages] MuPDF extraction failed:`, mupdfErr.message);
  }

  const pageImageCursorMap = new Map();

  const baseTempDir = isVercel ? '/tmp/extracted_images' : path.join(process.cwd(), 'public', 'temp', 'extracted_images');
  const tempDir = path.join(baseTempDir, uploadId);
  await fs.promises.mkdir(tempDir, { recursive: true });

  if (!layoutsPromise) {
    console.log(`[processTextTablesWithNativeImages] Scheduling background layout rendering for ${path.basename(filePath)}...`);
    layoutsPromise = renderPDFWithLayout(filePath).catch(err => {
      console.error('Layout Extraction Failed:', err.message);
      return [];
    });
    activeLayoutPromises.set(uploadId, layoutsPromise);
    layoutsPromise.finally(() => {
      setTimeout(() => {
        activeLayoutPromises.delete(uploadId);
      }, 300000); // 5 minutes cache
    });
  }

  let canonicalHeader = null;
  let imgColIdx = -1;
  const tableRows = [];
  const allRowsArr = [];

  if (fastapiRes && Array.isArray(fastapiRes.tables)) {
    for (const [tableIdx, table] of fastapiRes.tables.entries()) {
      const pageNum = table.page || 1;
      const originalHeader = table.header || [];
      const originalRows = table.rows || [];

      // Determine column indices matching standard keywords for this specific table (for image pairing)
      const indices = {
        sn: -1,
        description: -1,
        qty: -1,
        unit: -1,
        rate: -1,
        amount: -1
      };

      originalHeader.forEach((h, idx) => {
        const term = String(h || '').toLowerCase().trim();
        if (!term) return;

        if (indices.sn === -1 && (term === 'sn' || term === 's.n' || term === 's.n.' || term === 'sl.no' || term === 'sl' || term === 'sr' || term === 'no' || term === 'no.' || term === 'item' || term === 'item no' || term === 'sr.no')) {
          indices.sn = idx;
        } else if (indices.description === -1 && (term.includes('description') || term.includes('desc') || term.includes('disc') || term.includes('product') || term.includes('specification') || term.includes('material') || term.includes('particulars'))) {
          indices.description = idx;
        } else if (indices.qty === -1 && (term === 'qty' || term === 'quantity' || term === 'qnty' || term.startsWith('q\'ty') || term === 'qt')) {
          indices.qty = idx;
        } else if (indices.unit === -1 && (term === 'unit' || term === 'uom' || term === 'measure' || term === 'untit')) {
          indices.unit = idx;
        } else if (indices.rate === -1 && (term.includes('rate') || term.includes('price') || term.includes('unit price') || term.includes('u.rate') || term.includes('unit rate') || term.includes('u. price') || term.includes('u price'))) {
          indices.rate = idx;
        } else if (indices.amount === -1 && (term.includes('amount') || term.includes('total') || term.includes('subtotal') || term.includes('total price') || term.includes('value'))) {
          indices.amount = idx;
        }
      });

      // Fallback for description column if not found
      if (indices.description === -1) {
        let maxAvgLength = -1;
        let bestIdx = -1;
        for (let c = 0; c < originalHeader.length; c++) {
          if (c === indices.sn || c === indices.qty || c === indices.rate || c === indices.amount) continue;
          let totalLength = 0;
          let count = 0;
          originalRows.forEach(r => {
            if (r.cells && r.cells[c]) {
              totalLength += String(r.cells[c].value || '').length;
              count++;
            }
          });
          const avg = count > 0 ? totalLength / count : 0;
          if (avg > maxAvgLength) {
            maxAvgLength = avg;
            bestIdx = c;
          }
        }
        if (bestIdx !== -1) {
          indices.description = bestIdx;
        }
      }

      // Initialize canonicalHeader using the first table
      if (canonicalHeader === null) {
        // Check if header contains an image column
        imgColIdx = originalHeader.findIndex(h => {
          const term = String(h || '').toLowerCase().trim();
          return term.includes('image') || term.includes('photo') || term.includes('picture') || term.includes('img') || term.includes('pic');
        });

        // Check if any row in the whole dataset actually has images in it
        let datasetHasImages = false;
        for (const t of fastapiRes.tables) {
          if (t.rows && t.rows.some(r => r.cells.some(c => (c.images && c.images.length > 0) || c.image))) {
            datasetHasImages = true;
            break;
          }
        }

        canonicalHeader = [...originalHeader];
        if (imgColIdx === -1 && datasetHasImages) {
          // Add "Image" column at index 1 (or after serial number column if it exists)
          let insertIdx = 1;
          if (indices.sn !== -1) insertIdx = indices.sn + 1;
          canonicalHeader.splice(insertIdx, 0, "Image");
          imgColIdx = insertIdx;
          // Adjust indices after insertion
          if (indices.description >= insertIdx) indices.description++;
          if (indices.qty >= insertIdx) indices.qty++;
          if (indices.unit >= insertIdx) indices.unit++;
          if (indices.rate >= insertIdx) indices.rate++;
          if (indices.amount >= insertIdx) indices.amount++;
        }
      }

      // Map columns of this table to the canonical header
      const colIndexMap = [];
      originalHeader.forEach((h, idx) => {
        const norm = (h || '').toLowerCase().trim();
        // Find matching column in canonicalHeader
        let canonicalIdx = canonicalHeader.findIndex(ch => (ch || '').toLowerCase().trim() === norm);
        // If not found by exact match, try matching by indices adjusted for dynamic Image column insertion
        if (canonicalIdx === -1) {
          canonicalIdx = idx;
          if (imgColIdx !== -1 && idx >= imgColIdx) {
            canonicalIdx++;
          }
        }
        colIndexMap.push(canonicalIdx);
      });

      for (let rIdx = 0; rIdx < originalRows.length; rIdx++) {
        const row = originalRows[rIdx];
        if (!row || !row.cells) continue;

        const cells = row.cells;
        // Pad cells to match original header
        while (cells.length < originalHeader.length) {
          cells.push({ value: '' });
        }

        const rawSN = indices.sn !== -1 ? String(cells[indices.sn]?.value || '').trim() : '';
        const rawDesc = indices.description !== -1 ? String(cells[indices.description]?.value || '').trim() : '';
        const rawQty = indices.qty !== -1 ? String(cells[indices.qty]?.value || '').trim() : '';
        const rawUnit = indices.unit !== -1 ? String(cells[indices.unit]?.value || '').trim() : '';
        const rawRate = indices.rate !== -1 ? String(cells[indices.rate]?.value || '').trim() : '';
        const rawAmount = indices.amount !== -1 ? String(cells[indices.amount]?.value || '').trim() : '';

        // Skip completely empty rows
        if (!rawSN && !rawDesc && !rawQty && !rawUnit && !rawRate && !rawAmount) {
          continue;
        }

        // Filter out table headers embedded in the row data
        const headerKeywords = ["sl.no", "description", "qty", "unit", "rate", "total", "amount", "price"];
        const descLower = rawDesc.toLowerCase();
        const matches = headerKeywords.filter(k => descLower.includes(k));
        if (matches.length >= 2 && rawDesc.length < 80) {
          continue;
        }

        const displaySN = rawSN || String(tableRows.length + 1);

        // Helper to parse numeric string cleanly
        const cleanNumber = (val) => {
          if (!val) return '';
          const cleaned = String(val).replace(/[^0-9.]/g, '');
          const parsed = parseFloat(cleaned);
          return isNaN(parsed) ? '' : parsed;
        };

        // Format cells dynamically for the frontend, aligned to canonicalHeader
        const formattedCells = Array(canonicalHeader.length).fill(null).map((_, idx) => {
          if (idx === imgColIdx) {
            const rowPageNum = row.page || pageNum;
            const pageIdx = rowPageNum - 1;

            // Try Spatial SN lock first
            let finalImageUrl = null;
            if (displaySN && mupdfLayout.snImageMap.has(`${pageIdx}_${displaySN}`)) {
              finalImageUrl = mupdfLayout.snImageMap.get(`${pageIdx}_${displaySN}`);
              console.log(`    🔗 [processTextTablesWithNativeImages] Spatial Lock Match: Page ${rowPageNum} SN ${displaySN} -> ${finalImageUrl}`);
            } else {
              // Positional fallback
              const imgs = mupdfLayout.pageImagesMap.get(rowPageNum) || [];
              const cursor = pageImageCursorMap.get(rowPageNum) || 0;
              if (cursor < imgs.length) {
                finalImageUrl = imgs[cursor].url;
                pageImageCursorMap.set(rowPageNum, cursor + 1);
                console.log(`    🔗 [processTextTablesWithNativeImages] Positional Match: Page ${rowPageNum} Row ${displaySN} (rank ${cursor}) -> ${finalImageUrl}`);
              }
            }

            const imageObj = finalImageUrl ? { url: finalImageUrl, sn: displaySN } : null;

            return {
              value: '',
              image: imageObj,
              images: imageObj ? [imageObj] : [],
              isMerged: false
            };
          }
          return { value: '', images: [], isMerged: false };
        });

        cells.forEach((cell, cIdx) => {
          const targetIdx = colIndexMap[cIdx];
          if (targetIdx !== -1 && targetIdx < formattedCells.length) {
            const incomingImages = cell.images || (cell.image ? [cell.image] : []);

            // If this is the image column, and the incoming cell has no images, preserve our lazy image fallback
            if (targetIdx === imgColIdx && incomingImages.length === 0) {
              formattedCells[targetIdx] = {
                value: cell.value !== undefined ? cell.value : '',
                image: formattedCells[targetIdx].image,
                images: formattedCells[targetIdx].images,
                isMerged: !!(cell.colSpan > 1 || cell.rowSpan > 1)
              };
            } else {
              formattedCells[targetIdx] = {
                value: cell.value !== undefined ? cell.value : '',
                images: incomingImages,
                isMerged: !!(cell.colSpan > 1 || cell.rowSpan > 1)
              };
              if (incomingImages.length > 0) {
                formattedCells[targetIdx].image = incomingImages[0];
              }
            }
          }
        });

        // Store metadata row representation for pairing
        const mappedRow = {
          sn: displaySN,
          description: rawDesc,
          qty: cleanNumber(rawQty),
          unit: rawUnit,
          rate: cleanNumber(rawRate),
          amount: cleanNumber(rawAmount),
          pageNum: row.page || pageNum,
          sectionLabel: row.sectionLabel || '',
          rowIdx: tableRows.length, // global index in the combined table
          image: {
            url: `/api/lazy-image/${uploadId}/${row.page || pageNum}/${tableRows.length}`,
            sn: displaySN
          },
          images: []
        };

        allRowsArr.push(mappedRow);

        tableRows.push({
          cells: formattedCells,
          pageNum: row.page || pageNum,
          sectionLabel: row.sectionLabel || '',
          isHeader: false,
          isSummary: false
        });
      }
    }
  }

  if (canonicalHeader === null) {
    canonicalHeader = ["S.N", "Image", "Description", "Qty", "Unit", "Rate", "Amount"];
  }

  // SAVE METADATA (Write immediately, pages layout will be filled by background promise)
  const metadata = {
    uploadId,
    pdfPath: path.resolve(filePath),
    rows: allRowsArr,
    pages: []
  };
  await fs.promises.writeFile(path.join(tempDir, 'metadata.json'), JSON.stringify(metadata, null, 2));

  // BACKGROUND POSITION MATCHING (Multi-image support)
  console.log(`[processTextTablesWithNativeImages] Scheduling background image matching for ${uploadId}`);
  setTimeout(async () => {
    try {
      const layouts = await layoutsPromise;
      if (!layouts || layouts.length === 0) {
        console.log(`  ⚠️ [Background] Layouts extraction empty or failed for ${uploadId}. Skipping pairing.`);
        return;
      }

      // Read latest metadata from disk to avoid race conditions
      let currentMeta = metadata;
      if (fs_sync.existsSync(path.join(tempDir, 'metadata.json'))) {
        try {
          currentMeta = JSON.parse(await fs.promises.readFile(path.join(tempDir, 'metadata.json'), 'utf8'));
        } catch (e) {
          console.error('[Background] Failed to read metadata from disk:', e);
        }
      }

      currentMeta.pages = layouts.map(l => ({
        page: l.page,
        textItems: l.textItems,
        nativeImages: l.extractedImages,
        viewport: l.viewport
      }));

      // Write layout pages to metadata immediately so lazy-image can access it
      await fs.promises.writeFile(path.join(tempDir, 'metadata.json'), JSON.stringify(currentMeta, null, 2));

      console.log(`  🖼️ [Background] Positional image pairing for ${uploadId}...`);

      for (const layout of layouts) {
        const pageNum = layout.page;
        if (!layout.extractedImages || layout.extractedImages.length === 0) continue;

        const isActualItem = (r) => {
          const hasQty = r.qty !== undefined && r.qty !== null && r.qty !== '';
          const hasRate = r.rate !== undefined && r.rate !== null && r.rate !== '';
          const hasAmount = r.amount !== undefined && r.amount !== null && r.amount !== '';
          return hasQty || hasRate || hasAmount;
        };

        const pageRows = currentMeta.rows
          .filter(r => r.pageNum === pageNum && isActualItem(r))
          .sort((a, b) => a.rowIdx - b.rowIdx);

        if (pageRows.length === 0) continue;

        let headerY = -1;
        const yGroups = {};
        for (const it of layout.textItems || []) {
          const y = Math.round(it.y / 10) * 10;
          if (!yGroups[y]) yGroups[y] = [];
          yGroups[y].push(String(it.str || '').toLowerCase());
        }

        const headerKeywordsForMatch = ['s.n', 'sl.no', 'description', 'qty', 'unit', 'rate', 'total'];
        let maxHits = 0;

        for (const [yStr, words] of Object.entries(yGroups)) {
          let hits = 0;
          const yPos = parseInt(yStr);
          for (const word of words) {
            if (headerKeywordsForMatch.some(k => word.includes(k))) hits++;
          }
          if (hits >= 2 && hits > maxHits) {
            maxHits = hits;
            if (headerY === -1 || yPos < headerY) headerY = yPos;
          }
        }

        const productImages = layout.extractedImages
          .filter(img => {
            const isSizeOk = img.h >= 20 && img.w >= 20;
            const isNotHeader = headerY === -1 || img.y >= (headerY - 10);
            if (isSizeOk && !isNotHeader) console.log(`    🚫 [Background] P${pageNum}: Skipping header image (y=${Math.round(img.y)} < headerY=${Math.round(headerY)})`);
            return isSizeOk && isNotHeader;
          })
          .sort((a, b) => a.y - b.y || a.x - b.x);

        console.log(`    📐 [Background] Page ${pageNum}: ${pageRows.length} rows, ${productImages.length} images (HeaderY: ${Math.round(headerY)})`);

        const textItems = layout.textItems || [];
        const normalize = (s) => String(s || '').replace(/[^a-z0-9]/gi, '').toLowerCase();

        // 1. Determine anchor Y for each row
        const rowAnchors = pageRows.map(row => {
          const targetSN = normalize(row.sn);

          // Find serial number match on the left side of the page (x < 150) and below table header
          const snMatch = textItems.find(it => {
            const norm = normalize(it.str);
            const isXOk = it.x !== undefined && it.x < 150;
            const isNotHeader = headerY === -1 || it.y >= (headerY - 10);
            return norm === targetSN && norm.length > 0 && isXOk && isNotHeader;
          });

          let descMatch = null;
          // Split description into words and find the first significant word (length > 3)
          const descWords = (row.description || '')
            .split(/\s+/)
            .map(w => normalize(w))
            .filter(w => w.length > 3);

          if (descWords.length > 0) {
            const firstTargetWord = descWords[0];
            // Find a match in textItems below the table header
            descMatch = textItems.find((it, itIdx) => {
              const normStr = normalize(it.str);
              if (normStr !== firstTargetWord) return false;

              const isNotHeader = headerY === -1 || it.y >= (headerY - 10);
              if (!isNotHeader) return false;

              // If there's a second word, verify if it matches one of the next few textItems
              if (descWords.length > 1) {
                const secondTargetWord = descWords[1];
                const limit = Math.min(textItems.length, itIdx + 6);
                for (let nextIdx = itIdx + 1; nextIdx < limit; nextIdx++) {
                  if (normalize(textItems[nextIdx].str) === secondTargetWord) {
                    return true;
                  }
                }
                return false;
              }
              return true;
            });
          }

          let anchorY = null;
          if (snMatch) {
            anchorY = snMatch.y;
          } else if (descMatch) {
            anchorY = descMatch.y;
          }
          return { row, anchorY };
        });

        // Fill in missing anchorY values using interpolation/extrapolation
        for (let i = 0; i < rowAnchors.length; i++) {
          if (rowAnchors[i].anchorY === null) {
            let prevIdx = -1;
            for (let j = i - 1; j >= 0; j--) {
              if (rowAnchors[j].anchorY !== null) { prevIdx = j; break; }
            }
            let nextIdx = -1;
            for (let j = i + 1; j < rowAnchors.length; j++) {
              if (rowAnchors[j].anchorY !== null) { nextIdx = j; break; }
            }

            if (prevIdx !== -1 && nextIdx !== -1) {
              const prevY = rowAnchors[prevIdx].anchorY;
              const nextY = rowAnchors[nextIdx].anchorY;
              rowAnchors[i].anchorY = prevY + (nextY - prevY) * (i - prevIdx) / (nextIdx - prevIdx);
            } else if (prevIdx !== -1) {
              const prevY = rowAnchors[prevIdx].anchorY;
              rowAnchors[i].anchorY = prevY + (i - prevIdx) * 100;
            } else if (nextIdx !== -1) {
              const nextY = rowAnchors[nextIdx].anchorY;
              rowAnchors[i].anchorY = Math.max(0, nextY - (nextIdx - i) * 100);
            } else {
              const startY = headerY !== -1 ? headerY + 50 : 100;
              rowAnchors[i].anchorY = startY + i * 120;
            }
          }
        }

        // 2. Define Y ranges for each row (Physical boundary matching)
        const rowRanges = rowAnchors.map((curr, idx) => {
          const next = rowAnchors[idx + 1];

          const offset = 45;
          let yMin = curr.anchorY - offset;
          if (idx === 0 && headerY !== -1) {
            yMin = Math.min(headerY, yMin);
          }

          let yMax;
          if (next) {
            yMax = next.anchorY - offset;
          } else {
            yMax = curr.anchorY + 600; // allow large range for last row
          }

          // Ensure bounds are valid
          if (yMax < yMin) {
            yMax = yMin + 100;
          }

          return {
            row: curr.row,
            anchorY: curr.anchorY,
            yMin,
            yMax,
            matchedImages: []
          };
        });

        // 3. Match each image to the row whose Y bounds it falls within
        for (let i = 0; i < productImages.length; i++) {
          const img = productImages[i];
          const imgCenterY = img.y + img.h / 2;

          let matchedRowRange = rowRanges.find(r => imgCenterY >= r.yMin && imgCenterY < r.yMax);

          if (!matchedRowRange) {
            let bestRange = null;
            let minDistance = Infinity;
            for (const r of rowRanges) {
              const dist = Math.abs(r.anchorY - imgCenterY);
              if (dist < minDistance) {
                minDistance = dist;
                bestRange = r;
              }
            }
            matchedRowRange = bestRange;
          }

          if (matchedRowRange) {
            matchedRowRange.matchedImages.push(img);
          }
        }

        // 4. Save and pair all matched images to their rows (Supporting multi-images per cell)
        for (const range of rowRanges) {
          const row = range.row;
          if (range.matchedImages.length === 0) continue;

          row.images = [];

          for (let i = 0; i < range.matchedImages.length; i++) {
            const img = range.matchedImages[i];
            const suffix = range.matchedImages.length > 1 ? `_${i}` : '';
            const filename = `page_${pageNum}_row_${row.rowIdx}${suffix}.jpg`;
            const imgLocalPath = path.join(tempDir, filename);

            try {
              if (img.path) {
                await fs.promises.copyFile(img.path, imgLocalPath);
              } else if (img.dataUrl) {
                const base64Data = img.dataUrl.replace(/^data:image\/\w+;base64,/, '');
                await fs.promises.writeFile(imgLocalPath, Buffer.from(base64Data, 'base64'));
              }

              const imgUrl = `/temp/extracted_images/${uploadId}/${filename}`;
              row.images.push({
                url: imgUrl,
                sn: row.sn
              });

              console.log(`    🔗 [Background] Paired multi-image [${i}] SN=${row.sn} (P${pageNum}/R${row.rowIdx}) → ${filename}`);
            } catch (err) {
              console.error(`    ❌ [Background] Failed to save multi-image [${i}] for P${pageNum} R${row.rowIdx}:`, err.message);
            }
          }

          if (row.images.length > 0) {
            row.image = row.images[0];
          }
        }
      }

      currentMeta.isReady = true;
      await fs.promises.writeFile(path.join(tempDir, 'metadata.json'), JSON.stringify(currentMeta, null, 2));
      console.log(`  ✅ [Background] Lazy image matching finished and metadata updated for ${uploadId}.`);
    } catch (e) {
      console.error('  ❌ [Background Error] Image matching failed:', e.message, e.stack);
    }
  }, 100);

  return {
    tables: [{
      sheetName: "AI Fast Extraction",
      header: canonicalHeader,
      rows: tableRows,
      columnCount: canonicalHeader.length,
      uploadId,
      engineUsed: fastapiRes.engineUsed || 'docling'
    }],
    totalTables: 1
  };
}

const activeLayoutPromises = new Map();

const app = express();
app.set('trust proxy', true);
const PORT = Number(process.env.BOQ_SERVER_PORT || process.env.PORT) || 3001;
let server;

// Initialize services
const cleanupService = new CleanupService();
const dbManager = new ExcelDbManager();

console.log('✅ [Server] All services initialized.');


// --- Configuration & Tasks (100% Supabase Native — Railway Retired) ---
const DOCLING_SERVICE_URL = (process.env.NODE_ENV === 'development' && (process.env.DOCLING_SERVICE_URL || process.env.PYTHON_SERVICE_URL)) || '';
const tasks = new Map();

function getTrustedStorageHosts() {
  const hosts = [];
  for (const raw of [process.env.SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_URL]) {
    if (!raw) continue;
    try {
      hosts.push(new URL(raw).hostname.toLowerCase());
    } catch { }
  }
  return hosts;
}

// Middleware
app.use(cors());
app.use(express.json({ limit: '100mb' }));
app.use(express.urlencoded({ limit: '100mb', extended: true }));

// Middleware to propagate request-scoped API keys & model selection via AsyncLocalStorage
// Priority: request headers (browser) → file store (ai-settings.json) → empty string
app.use('/api', (req, res, next) => {
  const sanitizeKey = (k) => (k || '').replace(/^\[|\]$/g, '').trim();
  const saved = readSettings();
  const store = {
    googleApiKey: sanitizeKey(req.headers['x-google-api-key']) || saved.googleApiKey || '',
    googleFreeKey: sanitizeKey(req.headers['x-google-free-key']) || saved.googleFreeKey || '',
    activeTier: req.headers['x-google-active-tier'] || saved.activeTier || 'free',
    googleModel: req.headers['x-google-model'] || req.headers['x-model-name'] || saved.googleModel || saved.model || '',
    aiProvider: req.headers['x-ai-provider'] || req.headers['x-provider'] || saved.engine || 'google',
    openrouterApiKey: sanitizeKey(req.headers['x-openrouter-key']) || saved.openrouterApiKey || '',
    openrouterModel: req.headers['x-openrouter-model'] || req.headers['x-model-name'] || saved.openrouterModel || '',
    nvidiaApiKey: sanitizeKey(req.headers['x-nvidia-key']) || saved.nvidiaApiKey || '',
    nvidiaModel: req.headers['x-nvidia-model'] || req.headers['x-model-name'] || saved.nvidiaModel || '',
    // Claude: the key comes with the request only (never from the file store)
    anthropicApiKey: sanitizeKey(req.headers['x-anthropic-key']),
    anthropicModel: req.headers['x-anthropic-model'] || (/^claude-/i.test(String(req.headers['x-model-name'] || '')) ? req.headers['x-model-name'] : ''),
    localUrl: req.headers['x-local-url'] || ''
  };
  // A Claude model name sent in the shared model header is not a Gemini model
  const isClaudeName = (m) => /^claude-/i.test(String(m || ''));
  if (isClaudeName(store.googleModel)) store.googleModel = isClaudeName(saved.googleModel) ? '' : (saved.googleModel || '');
  aiKeyStorage.run(store, () => {
    next();
  });
});

// Actions that write or call AI need a signed-in user; AI on the app's keys is capped per user (authGuard.js).
app.use('/api', authGuard);

// ── Catalogue review ─────────────────────────────────────────────────────────
// Routes that change the catalogue on purpose are for catalogue admins. Everything else runs in
// "review" mode: whatever matching, enrichment or discovery would write into the shared catalogue
// (brandStorage.saveBrand / addProductToBrand) is put up for review instead (server/catalogReview.js).
const CATALOG_ADMIN_ROUTES = [
  ['POST', /^\/brands\/?$/], ['DELETE', /^\/brands\/[^/]+$/], ['POST', /^\/brands\/[^/]+\/(import|refresh-official)$/],
  ['POST', /^\/brands\/(sync|enrich)$/], ['POST', /^\/scrape-(brand|ai|scrapling)$/],
  ['POST', /^\/catalog-review\/(approve|reject)$/],
  ['POST', /^\/fabrication-catalog$/], ['DELETE', /^\/fabrication-catalog\/[^/]+$/],
  ['POST', /^\/reset$/], ['POST', /^\/ai\/save-settings$/],
];
const isCatalogAdminRoute = (req) => CATALOG_ADMIN_ROUTES.some(([m, rx]) => m === req.method && rx.test(req.path));
const catalogWriteContext = new AsyncLocalStorage();
const adminOnly = requireCatalogAdmin({ getUser: userOf });
app.use('/api', (req, res, next) => {
  if (isCatalogAdminRoute(req)) return adminOnly(req, res, next);
  return catalogWriteContext.run({ review: true, userId: req.user?.id || null, path: req.path }, next);
});
const directSaveBrand = brandStorage.saveBrand.bind(brandStorage);
const directAddProduct = brandStorage.addProductToBrand.bind(brandStorage);
brandStorage.saveBrand = async (brand) => {
  if (brand && Array.isArray(brand.products) && !/fitout/i.test(String(brand.name || ''))) {
    const { products: cleanedProds } = cleanBrandProducts(brand.products);
    brand = { ...brand, products: cleanedProds };
  }
  const ctx = catalogWriteContext.getStore();
  if (ctx?.review && brand?.name) {
    const exists = (await brandStorage.getAllBrands().catch(() => [])).some((b) => String(b.name || '').toLowerCase().trim() === String(brand.name).toLowerCase().trim());
    const q = await queueCatalogChange({ kind: exists ? 'brand_update' : 'new_brand', brand: brand.name, budgetTier: brand.budgetTier || brand.budget_tier || 'mid', payload: brand, source: ctx.path, userId: ctx.userId });
    if (q.queued) return true;
  }
  return directSaveBrand(brand);
};
brandStorage.addProductToBrand = async (brandName, budgetTier, product) => {
  if (product && !/fitout/i.test(String(brandName || ''))) {
    const { mainCategory, subCategory } = normalizeCatalogCategory(product);
    product = {
      ...product,
      mainCategory,
      subCategory,
      category: mainCategory,
      normalization: {
        ...(product.normalization && typeof product.normalization === 'object' ? product.normalization : {}),
        category: mainCategory,
        subCategory
      }
    };
  }
  const ctx = catalogWriteContext.getStore();
  if (ctx?.review && brandName && product) {
    const q = await queueCatalogChange({ kind: 'new_product', brand: brandName, budgetTier, payload: product, source: ctx.path, userId: ctx.userId });
    if (q.queued) return true;
  }
  return directAddProduct(brandName, budgetTier, product);
};

/** Who is asking, and how many entries wait (the badge in Brand Management). */
app.get('/api/catalog-review/status', async (req, res) => {
  const user = await userOf(req);
  const admin = await isCatalogAdmin(user);
  let pending = 0;
  try { pending = admin ? await countPending() : 0; } catch { /* table missing: nothing to review */ }
  res.json({ signedIn: Boolean(user), isAdmin: admin, pending });
});

app.get('/api/catalog-review', async (req, res) => {
  const user = await userOf(req);
  if (!(await isCatalogAdmin(user))) return res.status(403).json({ code: 'CATALOG_ADMIN_ONLY', error: 'Only a catalogue admin can review entries.' });
  try {
    const status = ['pending', 'approved', 'rejected'].includes(req.query.status) ? req.query.status : 'pending';
    res.json({ entries: await listReview({ status, limit: Number(req.query.limit) || 100 }) });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

const reviewDecision = (decision) => async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((x) => typeof x === 'string').slice(0, 200) : [];
  if (!ids.length) return res.status(400).json({ error: 'ids required' });
  try {
    const out = await decide(ids, decision, {
      userId: req.user?.id || null,
      apply: async (entry) => {
        const ok = entry.kind === 'new_product'
          ? await directAddProduct(entry.brand, entry.budget_tier, entry.payload)
          : await directSaveBrand(entry.payload);
        if (ok === false) throw new Error('catalogue write was refused');
      },
    });
    res.json({ success: out.failed.length === 0, ...out });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
};
app.post('/api/catalog-review/approve', reviewDecision('approved'));
app.post('/api/catalog-review/reject', reviewDecision('rejected'));

app.use('/api/tender', tenderRouter);
app.use('/api/llm-proxy', llmProxyRouter);
app.use('/api/scanner', scannerRouter);

// Path logger
app.use((req, res, next) => {
  if (req.url !== '/api/health') {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
  }
  next();
});

// Static files
const isVercel = process.env.VERCEL === '1';
const uploadsPath = isVercel ? '/tmp/uploads' : path.join(__dirname, '../uploads');
app.use('/uploads', express.static(uploadsPath));

// Serve public directory for temp images and extracted assets
const publicPath = path.join(__dirname, '../public');
app.use(express.static(publicPath));
app.use('/temp', express.static(path.join(publicPath, 'temp')));

// Multer configuration
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dest = isVercel ? '/tmp/uploads' : path.join(__dirname, '../uploads');
    if (!fs_sync.existsSync(dest)) {
      fs_sync.mkdirSync(dest, { recursive: true });
    }
    cb(null, dest);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, uniqueSuffix + '-' + file.originalname);
  }
});

const upload = multer({
  storage: storage,
  fileFilter: (req, file, cb) => {
    const allowedTypes = [
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/pdf',
      'image/png',
      'image/jpeg',
      'image/jpg'
    ];
    if (allowedTypes.includes(file.mimetype) || file.originalname.match(/\.(xls|xlsx|xlsb|pdf|png|jpg|jpeg)$/i)) {
      cb(null, true);
    } else {
      cb(new Error('Only Excel, PDF, and Image files are allowed.'));
    }
  },
  limits: { fileSize: 50 * 1024 * 1024 }
});

const planUpload = multer({
  storage: storage,
  fileFilter: (req, file, cb) => {
    const allowedTypes = [
      'application/pdf',
      'image/png',
      'image/jpeg',
      'image/jpg'
    ];
    if (allowedTypes.includes(file.mimetype) || file.originalname.match(/\.(pdf|png|jpg|jpeg)$/i)) {
      cb(null, true);
    } else {
      cb(new Error('Only PDF and Image files are allowed.'));
    }
  },
  limits: { fileSize: 20 * 1024 * 1024 }
});

// --- API Endpoints ---

// Health check
app.get('/api/status', (req, res) => {
  res.json({
    status: 'online',
    version: '2.0.2 (Cloud-Ready)',
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || 'development'
  });
});

app.get('/api/health', async (req, res) => {
  const diagnostics = {
    uptime: process.uptime(),
    memory: process.memoryUsage(),
    env: {
      supabase_url: !!process.env.SUPABASE_URL,
      supabase_key: !!process.env.SUPABASE_ANON_KEY,
      kv_url: !!process.env.KV_REST_API_URL,
      node_env: process.env.NODE_ENV
    },
    storage: {
      supabase: !!supabase,
      kv: !!kv
    }
  };

  try {
    const brands = await brandStorage.getAllBrands();
    diagnostics.storage.brands_count = brands.length;
    diagnostics.storage.status = 'healthy';
  } catch (err) {
    diagnostics.storage.status = 'degraded';
    diagnostics.storage.error = err.message;
  }

  res.json(diagnostics);
});

// Serve temporary extracted images
app.get('/api/temp-image/:id', async (req, res) => {
  const { id } = req.params;
  const { tempImageStore } = await getPdfProductExtractor();
  const imageBuffer = tempImageStore.get(id);

  if (!imageBuffer) {
    return res.status(404).send('Image not found');
  }

  res.set('Content-Type', 'image/png');
  res.send(imageBuffer);
});

// Serve lazy extracted images from background processing
app.get('/api/lazy-image/:uploadId/:page/:rowId', async (req, res) => {
  const { uploadId, page, rowId } = req.params;
  const pNum = parseInt(page);
  const rIdx = parseInt(rowId);

  console.log(`🖼️ [Lazy Image] Request for Upload: ${uploadId} | Page: ${page} | Row: ${rowId}`);

  const baseTempDir = isVercel ? '/tmp/extracted_images' : path.join(process.cwd(), 'public', 'temp', 'extracted_images');
  const tempDir = path.join(baseTempDir, uploadId);
  const imgPath = path.join(tempDir, `page_${page}_row_${rowId}.jpg`);
  const metadataPath = path.join(tempDir, 'metadata.json');
  const fullPagePath = path.join(tempDir, `page_${page}_full.png`);

  // 1. Check if it already exists
  try {
    await fs.access(imgPath);
    return res.sendFile(imgPath);
  } catch (e) {
    // Continue to extraction if missing
  }

  try {
    // 2. Check metadata
    if (!fs_sync.existsSync(metadataPath)) {
      throw new Error("Session metadata.json not found");
    }
    const metadata = JSON.parse(await fs.readFile(metadataPath, 'utf8'));

    // 3. Find row and page info
    const rowInfo = metadata.rows.find(r => r.pageNum === pNum && r.rowIdx === rIdx);
    if (!rowInfo) throw new Error(`Row ${rIdx} on P${pNum} not found in metadata`);

    let pageLayout = metadata.pages.find(p => p.page === pNum);
    if (!pageLayout && activeLayoutPromises.has(uploadId)) {
      console.log(`⏳ [Lazy Image] Waiting for active layout extraction for uploadId: ${uploadId}...`);
      await activeLayoutPromises.get(uploadId).catch(() => []);
      if (fs_sync.existsSync(metadataPath)) {
        try {
          const updatedMeta = JSON.parse(await fs.readFile(metadataPath, 'utf8'));
          metadata.pages = updatedMeta.pages;
          metadata.rows = updatedMeta.rows;
        } catch (e) { }
      }
      pageLayout = metadata.pages.find(p => p.page === pNum);
    }

    if (!pageLayout) throw new Error(`Page ${pNum} layout data missing`);

    // PRIORITY STAGE: Check for Native (Layered) Image Match
    if (pageLayout.nativeImages && pageLayout.nativeImages.length > 0) {

      const isActualItem = (r) => {
        const hasQty = r.qty !== undefined && r.qty !== null && r.qty !== '';
        const hasRate = r.rate !== undefined && r.rate !== null && r.rate !== '';
        const hasAmount = r.amount !== undefined && r.amount !== null && r.amount !== '';
        return hasQty || hasRate || hasAmount;
      };

      // Get all rows on this page sorted by rowIdx (visual order)
      const sortedPageRows = metadata.rows
        .filter(r => r.pageNum === pNum && isActualItem(r))
        .sort((a, b) => a.rowIdx - b.rowIdx);

      // Sort native images top-to-bottom by Y (same as Python now does, but double-ensure)
      const productImages = pageLayout.nativeImages
        .filter(img => img.h >= 20 && img.w >= 20)
        .sort((a, b) => a.y - b.y || a.x - b.x);

      // Find the positional rank of this row among its page peers
      const rowPositionOnPage = sortedPageRows.findIndex(r => r.rowIdx === rIdx);

      // ── Strategy 1: Perfect positional (most reliable) ──────────────────
      if (productImages.length === sortedPageRows.length && rowPositionOnPage !== -1) {
        const matchedImg = productImages[rowPositionOnPage];
        if (matchedImg) {
          console.log(`    💎 [Lazy Image] Positional match P${pNum} R${rIdx} (rank ${rowPositionOnPage}) → ${matchedImg.path}`);
          await fs.copyFile(matchedImg.path, imgPath);
          return res.sendFile(imgPath);
        }
      }

      // ── Strategy 2: Closest-unused Y-center match ────────────────────────
      if (rowPositionOnPage !== -1 && productImages.length > 0) {
        // Build a set of indices already "claimed" by earlier rows
        const claimedIndices = new Set();
        for (let rank = 0; rank < rowPositionOnPage; rank++) {
          // Simple greedy: rank-th row claims rank-th image if within tolerance
          if (rank < productImages.length) claimedIndices.add(rank);
        }

        // Find best unclaimed image for this row
        const normalize = (s) => String(s || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
        const targetSN = normalize(rowInfo.sn);

        let computedHeaderY = -1;
        const yGroups = {};
        for (const it of pageLayout.textItems || []) {
          const y = Math.round(it.y / 10) * 10;
          if (!yGroups[y]) yGroups[y] = [];
          yGroups[y].push(String(it.str || '').toLowerCase());
        }
        const headerKeywordsForMatch = ['s.n', 'sl.no', 'description', 'qty', 'unit', 'rate', 'total'];
        let maxHits = 0;
        for (const [yStr, words] of Object.entries(yGroups)) {
          let hits = 0;
          const yPos = parseInt(yStr);
          for (const word of words) {
            if (headerKeywordsForMatch.some(k => word.includes(k))) hits++;
          }
          if (hits >= 2 && hits > maxHits) {
            maxHits = hits;
            if (computedHeaderY === -1 || yPos < computedHeaderY) computedHeaderY = yPos;
          }
        }

        const snMatch = pageLayout.textItems.find(it => {
          const norm = normalize(it.str);
          const isXOk = it.x !== undefined && it.x < 150;
          const isNotHeader = computedHeaderY === -1 || it.y >= (computedHeaderY - 10);
          return norm === targetSN && norm.length > 0 && isXOk && isNotHeader;
        });

        let descMatch = null;
        if (!snMatch) {
          const descWords = (rowInfo.description || '')
            .split(/\s+/)
            .map(w => normalize(w))
            .filter(w => w.length > 3);

          if (descWords.length > 0) {
            const firstTargetWord = descWords[0];
            descMatch = pageLayout.textItems.find((it, itIdx) => {
              const normStr = normalize(it.str);
              if (normStr !== firstTargetWord) return false;

              const isNotHeader = computedHeaderY === -1 || it.y >= (computedHeaderY - 10);
              if (!isNotHeader) return false;

              if (descWords.length > 1) {
                const secondTargetWord = descWords[1];
                const limit = Math.min(pageLayout.textItems.length, itIdx + 6);
                for (let nextIdx = itIdx + 1; nextIdx < limit; nextIdx++) {
                  if (normalize(pageLayout.textItems[nextIdx].str) === secondTargetWord) {
                    return true;
                  }
                }
                return false;
              }
              return true;
            });
          }
        }

        const anchorY = snMatch ? snMatch.y : (descMatch ? descMatch.y : null);

        let bestIdx = rowPositionOnPage; // Default to positional
        let bestDist = Infinity;

        for (let i = 0; i < productImages.length; i++) {
          if (claimedIndices.has(i)) continue;
          const img = productImages[i];
          const imgCenterY = img.y + img.h / 2;
          const dist = anchorY !== null
            ? Math.abs(imgCenterY - anchorY)
            : Math.abs(i - rowPositionOnPage) * 200;
          if (dist < bestDist) { bestDist = dist; bestIdx = i; }
        }

        if (bestIdx >= 0 && bestIdx < productImages.length) {
          const overlapImg = productImages[bestIdx];
          console.log(`    💎 [Lazy Image] Y-match P${pNum} R${rIdx} → img[${bestIdx}] dist=${Math.round(bestDist)}: ${overlapImg.path}`);
          await fs.copyFile(overlapImg.path, imgPath);
          return res.sendFile(imgPath);
        }
      }
    }

    // FALLBACK STAGE: Sharp Crop from Full Page
    // 4. On-Demand Render of the full page if missing
    if (!fs_sync.existsSync(fullPagePath)) {
      console.log(`    📸 [Lazy Image] Full page missing, rendering on-demand: ${fullPagePath}`);
      const { renderSinglePageFull } = await getPdfRenderer();
      await renderSinglePageFull(metadata.pdfPath, pNum, fullPagePath);
    }

    // ... rest of the cropping logic ...
    const normalize = (s) => String(s || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
    const targetSN = normalize(rowInfo.sn);

    let computedHeaderY = -1;
    const yGroups = {};
    for (const it of pageLayout.textItems || []) {
      const y = Math.round(it.y / 10) * 10;
      if (!yGroups[y]) yGroups[y] = [];
      yGroups[y].push(String(it.str || '').toLowerCase());
    }
    const headerKeywordsForMatch = ['s.n', 'sl.no', 'description', 'qty', 'unit', 'rate', 'total'];
    let maxHits = 0;
    for (const [yStr, words] of Object.entries(yGroups)) {
      let hits = 0;
      const yPos = parseInt(yStr);
      for (const word of words) {
        if (headerKeywordsForMatch.some(k => word.includes(k))) hits++;
      }
      if (hits >= 2 && hits > maxHits) {
        maxHits = hits;
        if (computedHeaderY === -1 || yPos < computedHeaderY) computedHeaderY = yPos;
      }
    }

    const snMatch = pageLayout.textItems.find(it => {
      const norm = normalize(it.str);
      const isXOk = it.x !== undefined && it.x < 150;
      const isNotHeader = computedHeaderY === -1 || it.y >= (computedHeaderY - 10);
      return norm === targetSN && norm.length > 0 && isXOk && isNotHeader;
    });

    let descMatch = null;
    if (!snMatch) {
      const descWords = (rowInfo.description || '')
        .split(/\s+/)
        .map(w => normalize(w))
        .filter(w => w.length > 3);

      if (descWords.length > 0) {
        const firstTargetWord = descWords[0];
        descMatch = pageLayout.textItems.find((it, itIdx) => {
          const normStr = normalize(it.str);
          if (normStr !== firstTargetWord) return false;

          const isNotHeader = computedHeaderY === -1 || it.y >= (computedHeaderY - 10);
          if (!isNotHeader) return false;

          if (descWords.length > 1) {
            const secondTargetWord = descWords[1];
            const limit = Math.min(pageLayout.textItems.length, itIdx + 6);
            for (let nextIdx = itIdx + 1; nextIdx < limit; nextIdx++) {
              if (normalize(pageLayout.textItems[nextIdx].str) === secondTargetWord) {
                return true;
              }
            }
            return false;
          }
          return true;
        });
      }
    }

    let targetY = snMatch ? snMatch.y : (descMatch ? descMatch.y : null);
    if (targetY === null) {
      const pageRows = metadata.rows.filter(r => r.pageNum === pNum).sort((a, b) => a.rowIdx - b.rowIdx);
      const idx = pageRows.findIndex(r => r.rowIdx === rIdx);
      if (idx !== -1) targetY = 400 + (idx * 160);
      else throw new Error("Could not determine crop Y position");
    }

    let dynamicHeight = 160;
    const pageRows = metadata.rows.filter(r => r.pageNum === pNum).sort((a, b) => a.rowIdx - b.rowIdx);
    const currentIdx = pageRows.findIndex(r => r.rowIdx === rIdx);
    if (currentIdx !== -1 && currentIdx < pageRows.length - 1) {
      const nextRow = pageRows[currentIdx + 1];
      const nextSN = normalize(nextRow.sn);
      const nextMatch = pageLayout.textItems.find(it => normalize(it.str) === nextSN && (it.x === undefined || it.x < 300));
      if (nextMatch && nextMatch.y > targetY) {
        dynamicHeight = Math.min(300, (nextMatch.y - targetY) + 30);
      }
    }

    // Sharp has been removed — images are now extracted natively by mupdf in pdfProductExtractor.
    // This lazy-image route only runs in local dev; in that case the PNG was pre-extracted by pdfjs.
    // If the file doesn't exist at this point, serve a 404 instead of crashing.
    console.warn(`    ⚠️ [Lazy Image] Pre-extracted file not found for P${pNum} R${rIdx} — no crop fallback (sharp removed).`);
    return res.status(404).json({ error: 'Image not pre-extracted. Use mupdf path.' });


  } catch (err) {
    console.error(`    ❌ [Lazy Image] Error: ${err.message}`);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/upload/metadata/:uploadId', async (req, res) => {
  const { uploadId } = req.params;
  const baseTempDir = isVercel ? '/tmp/extracted_images' : path.join(process.cwd(), 'public', 'temp', 'extracted_images');
  const tempDir = path.join(baseTempDir, uploadId);
  const metadataPath = path.join(tempDir, 'metadata.json');

  try {
    if (!fs_sync.existsSync(metadataPath)) {
      return res.status(404).json({ error: 'Metadata not found' });
    }

    const content = await fs.readFile(metadataPath, 'utf8');
    const metadata = JSON.parse(content);

    // If activeLayoutPromises has the uploadId, background image extraction is still running
    const isReady = metadata.isReady || !activeLayoutPromises.has(uploadId);

    res.json({
      ...metadata,
      isReady
    });
  } catch (err) {
    console.error(`Error reading metadata for ${uploadId}:`, err);
    res.status(500).json({ error: err.message });
  }
});


app.get('/api/scraper-config', async (req, res) => {
  const v2Active = await hasNormalizedSchema().catch(() => false);
  res.json({
    railwayRetired: true,
    supabaseReady: Boolean(supabaseAdmin || supabase),
    normalizedSchemaActive: v2Active,
    browserlessReady: Boolean(process.env.BROWSERLESS_API_KEY),
    methods: [
      { id: 'standard', name: 'Supabase Native (Sitemap + JSON-LD + Browserless)', description: 'Direct catalog extraction mirrored to Supabase Storage' },
      { id: 'architonic', name: 'Architonic / Official Hybrid Discovery', description: 'Intelligent mapping for design portals' },
      { id: 'py_universal', name: 'Fast Sync (Queued Immediate)', description: 'Ultra-fast direct feed harvesting' }
    ],
    engines: [
      { id: 'supabase', name: 'Supabase Native Engine (Active)', description: '100% Supabase Postgres + Storage + Browserless' }
    ]
  });
});

// ─── AI Settings Persistence (browser → file store) ─────────────────────────────
// Browser saves keys here → used by server background tasks & benchmark scripts

app.get('/api/ai/env-keys', (req, res) => {
  // Returns file-backed settings (masked for security)
  res.json(getPublicSettings());
});

app.get('/api/ai/saved-settings', (req, res) => {
  // Returns the full public view of saved settings (keys masked)
  res.json(getPublicSettings());
});

app.post('/api/ai/save-settings', (req, res) => {
  // Browser calls this on every Settings Save to persist keys server-side
  const payload = req.body || {};
  const result = writeSettings(payload);
  if (result.success) {
    res.json({ success: true, message: 'Settings saved to server file store.', savedAt: result.settings.savedAt });
  } else {
    res.status(500).json({ success: false, error: result.error });
  }
});


app.post('/api/ai/verify-provider-key', async (req, res) => {
  const { provider, apiKey, tier } = req.body;
  const cleanKey = (apiKey || '').replace(/^\[|\]$/g, '').trim();

  if (!cleanKey) {
    return res.status(400).json({ success: false, error: 'API key cannot be empty.' });
  }

  try {
    if (provider === 'google') {
      const response = await axios.get(`https://generativelanguage.googleapis.com/v1beta/models?key=${cleanKey}`, { timeout: 10000 });
      const models = (response.data.models || [])
        .filter(m => m.supportedGenerationMethods && m.supportedGenerationMethods.includes('generateContent'))
        .map(m => m.name.replace(/^models\//, ''));
      return res.json({ success: true, models, count: models.length });
    } else if (provider === 'openrouter') {
      // First verify the key is valid via auth/key endpoint
      await axios.get('https://openrouter.ai/api/v1/auth/key', {
        headers: { 'Authorization': `Bearer ${cleanKey}` },
        timeout: 10000
      });
      const response = await axios.get('https://openrouter.ai/api/v1/models', {
        headers: { 'Authorization': `Bearer ${cleanKey}` },
        timeout: 10000
      });
      const allModels = (response.data.data || []).map(m => m.id);
      return res.json({ success: true, models: allModels, count: allModels.length });
    } else if (provider === 'nvidia') {
      const response = await axios.get('https://integrate.api.nvidia.com/v1/models', {
        headers: { 'Authorization': `Bearer ${cleanKey}` },
        timeout: 10000
      });
      const allModels = (response.data.data || []).map(m => m.id);
      return res.json({ success: true, models: allModels, count: allModels.length });
    } else if (provider === 'anthropic') {
      // Claude's model list takes the key as x-api-key with a version header
      const models = await listClaudeModels(cleanKey);
      return res.json({ success: true, models, count: models.length });
    } else {
      return res.status(400).json({ success: false, error: `Unsupported provider: ${provider}` });
    }
  } catch (err) {
    const errMsg = err.response?.data?.error?.message || err.response?.data?.detail || err.response?.data?.message || err.message || 'Key verification failed';
    return res.status(400).json({ success: false, error: errMsg });
  }
});
async function executeExtractionPipeline({
  filePath,
  fileName,
  fileMimeType = '',
  sessionId = 'default',
  extractionMode = 'parallel',
  modelName = null,
  doclingOcr = false,
  options = null,
  pageRange = null
}) {
  const isPdf = fileName.toLowerCase().endsWith('.pdf') || fileMimeType === 'application/pdf';
  const isImage = fileMimeType.startsWith('image/') || fileName.toLowerCase().match(/\.(png|jpg|jpeg)$/);

  console.log(`[ExtractionPipeline] Processing: ${fileName} | isPdf: ${isPdf} | Mode: ${extractionMode} | OCR: ${doclingOcr}${modelName ? ` | Model: ${modelName}` : ''}${pageRange ? ` | Pages: ${pageRange.startPage}-${pageRange.endPage}` : ''}`);

  // Track file for cleanup
  cleanupService.trackFile(sessionId, filePath);

  let extractedData;
  if (isPdf) {
    // ── Shared helper: call FastAPI /extract and extract real error detail ──
    const fastApiExtract = async ({ usePaddleFallback = true, usePaddleOnly = false, pipeline = 'docling' } = {}) => {
      const fs = await import('fs');
      const FormData = (await import('form-data')).default;
      const form = new FormData();
      form.append('file', fs.createReadStream(filePath), { filename: fileName, contentType: 'application/pdf' });
      // Send 1/0 so FastAPI bool Form parsing works reliably
      form.append('use_paddle_fallback', usePaddleFallback ? '1' : '0');
      form.append('use_paddle_only', usePaddleOnly ? '1' : '0');
      form.append('do_ocr', doclingOcr ? '1' : '0');
      form.append('pipeline', pipeline);

      let fastapiRes;
      try {
        fastapiRes = await axios.post(`${DOCLING_SERVICE_URL}/extract`, form, {
          headers: form.getHeaders(),
          maxContentLength: Infinity,
          maxBodyLength: Infinity,
          timeout: 300000
        });
      } catch (axiosErr) {
        // Prefer the FastAPI response detail over the generic axios message
        const detail =
          axiosErr.response?.data?.detail ||
          axiosErr.response?.data?.error ||
          (typeof axiosErr.response?.data === 'string' ? axiosErr.response.data : null) ||
          axiosErr.message ||
          'FastAPI service unavailable';
        console.error('[FastAPI] Request failed:', detail);
        throw new Error(detail);
      }

      if (!fastapiRes.data?.success) {
        throw new Error(fastapiRes.data?.detail || fastapiRes.data?.error || 'FastAPI returned unsuccessful status');
      }
      return fastapiRes.data;
    };

    if (extractionMode === 'wordcom_vercel') {
      console.log(`[Upload] [wordcom_vercel] Starting Vercel-safe MuPDF hybrid extraction...`);
      try {
        const uploadId = crypto.randomUUID();
        const { extractPdfViaWordVercel } = await import('./wordExtractorServiceVercel.js');
        extractedData = await extractPdfViaWordVercel(filePath, (p) => {
          console.log(`[Upload] [wordcom_vercel] progress: ${p}%`);
        });
        if (extractedData && Array.isArray(extractedData.tables)) {
          extractedData.tables = extractedData.tables.map(t => ({
            ...t,
            uploadId,
            engineUsed: t.engineUsed || 'wordcom-vercel-safe'
          }));
        } else {
          throw new Error('Vercel-safe extraction could not extract table candidates.');
        }
      } catch (err) {
        console.error(`[Upload] [wordcom_vercel] Failed: ${err.message}`, err.stack);
        throw new Error(`Word Vercel-safe extraction failed: ${err.message}`);
      }
    } else if (extractionMode === 'wordcom_v22') {
      console.log(`[Upload] [wordcom_v22] Starting dynamic-header extraction...`);
      try {
        const uploadId = crypto.randomUUID();
        const { extractMultiplePdfsV21 } = await import('./universalPatternParsersVercel.js');
        extractedData = await extractMultiplePdfsV21([filePath], (p) => {
          console.log(`[Upload] [wordcom_v22] progress: ${p}%`);
        });
        if (extractedData && Array.isArray(extractedData.tables)) {
          extractedData.tables = extractedData.tables.map(t => ({
            ...t,
            uploadId,
            engineUsed: t.engineUsed || 'wordcom-v22-dynamic-header'
          }));
        } else {
          throw new Error('V22 dynamic-header extraction could not extract table candidates.');
        }
      } catch (err) {
        console.error(`[Upload] [wordcom_v22] Failed: ${err.message}`, err.stack);
        throw new Error(`Word V22 dynamic-header extraction failed: ${err.message}`);
      }
    } else if (extractionMode === 'wordcom') {
      console.log(`[Upload] [wordcom] Starting Word/LibreOffice hybrid extraction...`);
      try {
        const uploadId = crypto.randomUUID();
        const { extractPdfViaWord } = await getWordExtractorService();
        extractedData = await extractPdfViaWord(filePath, (p) => {
          console.log(`[Upload] [wordcom] progress: ${p}%`);
        }, (assets) => {
          if (Array.isArray(assets)) {
            assets.forEach(asset => asset?.url && cleanupService.trackBlob(sessionId, asset.url));
          }
        });
        if (extractedData && Array.isArray(extractedData.tables)) {
          const primaryBeforeMap = extractedData.tables[0];
          const auditBeforeMap = primaryBeforeMap?.serialAudit || primaryBeforeMap?.extractionAudit;

          console.log(
            `[Upload] [wordcom] extractorEngine=${extractedData.engineUsed || 'unknown'} ` +
            `tables=${extractedData.tables.length} ` +
            `rows=${primaryBeforeMap?.rows?.length || 0} ` +
            `cols=${primaryBeforeMap?.header?.length || 0}`
          );
          console.log(`[Upload] [wordcom] primaryTableEngine=${primaryBeforeMap?.engineUsed || 'unknown'}`);
          if (auditBeforeMap) {
            console.log(
              `[Upload] [wordcom] audit missing=${JSON.stringify(auditBeforeMap.missingSerials || [])} ` +
              `duplicates=${JSON.stringify(auditBeforeMap.duplicateSerials || [])} ` +
              `range=${auditBeforeMap.expectedStart || ''}-${auditBeforeMap.expectedEnd || ''}`
            );
          }

          extractedData.tables = extractedData.tables.map(t => ({ ...t, uploadId, engineUsed: t.engineUsed || extractedData.engineUsed || 'wordcom-hybrid' }));
        }
      } catch (err) {
        console.error(`[Upload] [wordcom] Failed: ${err.message}`, err.stack);
        if (isVercel || !process.platform.startsWith('win')) {
          console.warn(`[Upload] Falling back to Vercel-safe MuPDF extractor...`);
          const uploadId = crypto.randomUUID();
          const { extractPdfViaWordVercel } = await import('./wordExtractorServiceVercel.js');
          extractedData = await extractPdfViaWordVercel(filePath, () => { });
          if (extractedData && Array.isArray(extractedData.tables)) {
            extractedData.tables = extractedData.tables.map(t => ({ ...t, uploadId, engineUsed: 'wordcom-vercel-fallback' }));
            return extractedData;
          }
        }
        const safeMsg = (err.message || 'Unknown error').replace(/[A-Z]:\\\\[^\s]*/gi, '[path]').replace(/\/[^\s]*\//g, '[path]/');
        throw new Error(`Word extraction failed: ${safeMsg}`);
      }
    } else if (extractionMode === 'docling' || extractionMode === 'paddle' || extractionMode === 'opendataloader') {
      console.log(`[Upload] [${extractionMode}] Starting simultaneous extraction...`);
      const uploadId = crypto.randomUUID();

      // Start native image rendering in the background immediately (only if not on Vercel)
      let layoutsPromise = Promise.resolve([]);
      if (!isVercel) {
        try {
          const { renderPDFWithLayout } = await getPdfRenderer();
          layoutsPromise = renderPDFWithLayout(filePath).catch(err => {
            console.error('Layout Extraction Failed:', err.message);
            return [];
          });
          activeLayoutPromises.set(uploadId, layoutsPromise);
          layoutsPromise.finally(() => {
            setTimeout(() => {
              activeLayoutPromises.delete(uploadId);
            }, 300000); // 5 minutes cache
          });
        } catch (e) {
          console.error('Could not schedule local PDF layout rendering:', e.message);
        }
      }

      try {
        const fastapiRaw = await fastApiExtract({
          usePaddleFallback: extractionMode === 'paddle',
          usePaddleOnly: extractionMode === 'paddle',
          pipeline: extractionMode
        });
        console.log(`[Upload] [${extractionMode}] FastAPI OK. engineUsed: ${fastapiRaw.engineUsed}`);
        extractedData = await processTextTablesWithNativeImages(fastapiRaw, filePath, uploadId, sessionId, layoutsPromise);
      } catch (err) {
        console.error(`[Upload] [${extractionMode}] Failed: ${err.message}`);
        if (isVercel) {
          console.warn(`[Upload] FastAPI failed on Vercel, attempting Vercel-safe fallback...`);
          const uploadId = crypto.randomUUID();
          const { extractPdfViaWordVercel } = await import('./wordExtractorServiceVercel.js');
          const fallbackData = await extractPdfViaWordVercel(filePath, () => { });
          if (fallbackData && Array.isArray(fallbackData.tables)) {
            fallbackData.tables = fallbackData.tables.map(t => ({ ...t, uploadId, engineUsed: 'vercel-fastapi-fallback' }));
            return fallbackData;
          }
        }
        throw new Error(`${extractionMode} extraction failed: ${err.message}`);
      }
    } else if ((isVercel || pageRange) && extractionMode === 'parallel') {
      // AI Vision Extractor selected: call the chosen model first (PDF/chunk sent to the model, images
      // captured natively by MuPDF). The native parser is only the fallback if the AI call fails.
      console.log(`[Upload] AI Vision extraction with model: ${modelName || 'default'}${pageRange ? ` (pages ${pageRange.startPage}-${pageRange.endPage})` : ''}`);
      try {
        const uploadId = crypto.randomUUID();
        const { extractProductBoqFromPdf } = await getPdfProductExtractor();
        extractedData = await extractProductBoqFromPdf(filePath, () => { }, modelName, pageRange);
        if (!extractedData || !Array.isArray(extractedData.tables) || (!pageRange && extractedData.tables.length === 0)) {
          throw new Error('AI extraction returned no tables');
        }
        extractedData.tables = extractedData.tables.map(t => ({ ...t, uploadId: t.uploadId || uploadId, engineUsed: t.engineUsed || `ai-vision (${modelName || 'default model'})` }));
      } catch (aiErr) {
        console.warn(`[Upload] AI Vision extraction failed (${aiErr.message}).${pageRange && pageRange.startPage > 1 ? ' Skipping failed chunk.' : ' Falling back to native MuPDF parser...'}`);
        if (pageRange && pageRange.startPage > 1) {
          const uploadId = crypto.randomUUID();
          extractedData = {
            tables: [{
              sheetName: 'AI PDF BOQ',
              header: ['S.N', 'Image', 'Description', 'Qty', 'Unit', 'Rate', 'Total'],
              rows: [],
              columnCount: 7,
              uploadId,
              engineUsed: `ai-vision-chunk-failed (${String(aiErr.message).slice(0, 80)})`
            }],
            totalTables: 1,
            chunk: {
              startPage: pageRange.startPage,
              endPage: pageRange.endPage,
              done: false
            },
            chunkError: aiErr.message,
            aiFallbackReason: aiErr.message
          };
        } else {
          const uploadId = crypto.randomUUID();
          const { extractPdfViaWordVercel } = await import('./wordExtractorServiceVercel.js');
          extractedData = await extractPdfViaWordVercel(filePath, () => { });
          if (!extractedData || !Array.isArray(extractedData.tables) || extractedData.tables.length === 0) {
            throw new Error(`AI Vision extraction failed: ${aiErr.message}`);
          }
          extractedData.tables = extractedData.tables.map(t => ({ ...t, uploadId, engineUsed: `native-fallback (AI failed: ${String(aiErr.message).slice(0, 80)})` }));
          extractedData.aiFallbackReason = aiErr.message;
          extractedData.usedFallback = true;
          if (pageRange) {
            extractedData.chunk = { startPage: 1, endPage: extractedData.totalPages || pageRange.endPage, done: true };
          }
        }
      }
    } else if (isVercel) {
      console.log(`[Upload] Running in Vercel - Using Vercel-safe MuPDF hybrid extraction`);
      try {
        const uploadId = crypto.randomUUID();
        const { extractPdfViaWordVercel } = await import('./wordExtractorServiceVercel.js');
        extractedData = await extractPdfViaWordVercel(filePath, () => { });
        if (extractedData && Array.isArray(extractedData.tables) && extractedData.tables.length > 0) {
          extractedData.tables = extractedData.tables.map(t => ({ ...t, uploadId, engineUsed: 'wordcom-vercel-safe' }));
          return extractedData;
        }
      } catch (e) {
        console.warn('[Upload] wordExtractorServiceVercel failed, falling back to pdfjs:', e.message);
      }
      const { extractProductBoqFromPdf } = await getPdfProductExtractor();
      extractedData = await extractProductBoqFromPdf(filePath, () => { }, modelName);
    } else if (extractionMode === 'parallel') {
      // ── Legacy: try Docling+Paddle auto-fallback, then JS extractor ─────────
      try {
        console.log(`[Upload] [parallel] Attempting FastAPI Docling+Paddle extraction...`);
        const fastapiRaw = await fastApiExtract({ usePaddleFallback: true, usePaddleOnly: false, pipeline: 'docling' });
        console.log(`[Upload] [parallel] FastAPI OK. engineUsed: ${fastapiRaw.engineUsed}`);
        const uploadId = crypto.randomUUID();
        extractedData = await processTextTablesWithNativeImages(fastapiRaw, filePath, uploadId, sessionId);
      } catch (fastapiErr) {
        console.warn(`[Upload] [parallel] FastAPI failed (${fastapiErr.message}). Falling back to JS Parallel Extractor.`);
        const { extractParallelBOQData } = await getParallelBOQExtractor();
        extractedData = await extractParallelBOQData(filePath, 'application/pdf', () => { }, modelName, (file) => {
          cleanupService.trackFile(sessionId, file);
        }, (folder) => {
          cleanupService.trackFolder(sessionId, folder);
        });
      }
    } else {
      // Legacy vision path
      const { extractVisionBOQData } = await getVisionBOQExtractor();
      extractedData = await extractVisionBOQData(filePath, 'application/pdf', () => { }, modelName, (blob) => {
        cleanupService.trackBlob(sessionId, blob);
      });
    }
  } else if (isImage) {
    // Handle images directly uploaded to BOQ flow
    const { extractVisionBOQData } = await getVisionBOQExtractor();
    extractedData = await extractVisionBOQData(filePath, fileMimeType || 'image/png', () => { }, modelName, (blob) => {
      cleanupService.trackBlob(sessionId, blob);
    });
  } else {
    // Diagnostic check for file presence on disk
    const exists = fs_sync.existsSync(filePath);
    const stats = exists ? fs_sync.statSync(filePath) : null;
    console.log(`[Upload-Diagnostics] Processing Excel file. Path: ${filePath} | Exists: ${exists} | Size: ${stats ? stats.size : 'N/A'} bytes | Vercel: ${isVercel}`);

    if (!exists) {
      throw new Error(`Uploaded Excel file not found on disk at: ${filePath}. Multer might have failed to write it, or directory permissions are restrictive.`);
    }

    // Extract data from Excel
    extractedData = await extractExcelData(filePath, () => { }, (blob) => {
      cleanupService.trackBlob(sessionId, blob);
    }, sessionId);
  }

  return extractedData;
}

app.post('/api/upload', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    const filePath = req.file.path;
    const fileName = req.file.originalname;
    const sessionId = req.headers['x-session-id'] || 'default';
    const extractionMode = req.headers['x-extraction-mode'] || 'parallel';
    const modelName = req.headers['x-model-name'];
    const doclingOcr = req.headers['x-docling-ocr'] === '1';
    const hdrPageStart = parseInt(req.headers['x-page-start'], 10);
    const hdrPageEnd = parseInt(req.headers['x-page-end'], 10);
    const pageRange = Number.isFinite(hdrPageStart) && hdrPageStart > 0 && Number.isFinite(hdrPageEnd) && hdrPageEnd >= hdrPageStart
      ? { startPage: hdrPageStart, endPage: hdrPageEnd }
      : null;

    let options = null;
    if (req.body?.options) {
      try {
        options = typeof req.body.options === 'string' ? JSON.parse(req.body.options) : req.body.options;
      } catch (e) { }
    }

    const extractedData = await executeExtractionPipeline({
      filePath,
      fileName,
      fileMimeType: req.file.mimetype,
      sessionId,
      extractionMode,
      modelName,
      doclingOcr,
      options,
      pageRange
    });

    res.json({
      success: true,
      data: extractedData,
      isDirectExtraction: true,
      progress: 100,
      stage: 'Direct Extraction Complete'
    });

  } catch (error) {
    console.error('Error processing file:', error);
    res.status(500).json({
      error: 'Failed to process file',
      details: error.message
    });
  }
});

app.post('/api/extract/vision', planUpload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    const filePath = req.file.path;
    const sessionId = req.headers['x-session-id'] || 'default';

    console.log(`[Vision Upload] Processing: ${req.file.originalname}`);

    // Track file for cleanup
    cleanupService.trackFile(sessionId, filePath);

    const modelName = req.headers['x-model-name'];
    const { extractVisionBOQData } = await getVisionBOQExtractor();
    const extractedData = await extractVisionBOQData(filePath, req.file.mimetype, () => { }, modelName, (blob) => {
      cleanupService.trackBlob(sessionId, blob);
    });

    res.json({
      success: true,
      data: extractedData,
      progress: 100,
      stage: 'Complete'
    });

  } catch (error) {
    console.error('Error in vision extraction:', error);
    res.status(500).json({
      error: 'Failed to process file with Vision AI',
      details: error.message
    });
  }
});

// Blob Management API (for Blob Dashboard)
app.get('/api/admin/blobs', async (req, res) => {
  try {
    const blobs = await listSupabaseFiles('assets', 'manual-upload');
    res.json(blobs);
  } catch (error) {
    console.error('❌ [Asset API] List failed:', error.message);
    res.status(500).json({ error: 'Failed to list assets', details: error.message });
  }
});

app.delete('/api/admin/blobs', async (req, res) => {
  const { url } = req.body;
  if (!url) return res.status(400).json({ error: 'URL is required' });
  try {
    const filePath = new URL(url).pathname.split('/').slice(2).join('/');
    await deleteFromSupabase('assets', filePath);
    res.json({ success: true });
  } catch (error) {
    console.error('❌ [Asset API] Delete failed:', error.message);
    res.status(500).json({ error: 'Failed to delete asset', details: error.message });
  }
});

app.get('/api/blobs', async (req, res) => {
  try {
    const normalizeBlob = (b, bucket) => ({
      ...b,
      bucket,
      size: b.size ?? b.metadata?.size ?? 0,
      uploadedAt: b.uploadedAt || b.created_at || b.updated_at || null,
      pathname: b.pathname || b.name || '',
    });

    const assetFolders = ['', 'manual-upload', 'extracted-images', 'temp-uploads'];
    let allBlobs = [];

    for (const folder of assetFolders) {
      try {
        const blobs = await listSupabaseFiles('assets', folder);
        allBlobs.push(...blobs.filter(b => b.id).map(b => normalizeBlob(b, 'assets')));
      } catch (e) {
        console.warn(`⚠️ [Storage API] Could not list assets folder "${folder}":`, e.message);
      }
    }

    // List fabrication-assets (root + subfolders)
    try {
      const fabEntries = await listSupabaseFiles('fabrication-assets', '');
      allBlobs.push(...fabEntries.filter(b => b.id).map(b => normalizeBlob(b, 'fabrication-assets')));
      for (const sub of fabEntries.filter(b => !b.id && b.name)) {
        const subFiles = await listSupabaseFiles('fabrication-assets', sub.name);
        allBlobs.push(...subFiles.filter(b => b.id).map(b => normalizeBlob(b, 'fabrication-assets')));
      }
    } catch (e) {
      console.warn('⚠️ [Storage API] Could not list fabrication-assets:', e.message);
    }

    // List mirrored product-images (brand subfolders, capped at 120 files for UI responsiveness)
    try {
      const PRODUCT_IMAGE_CAP = 120;
      let productImageCount = 0;
      const rootEntries = await listSupabaseFiles('product-images', '');
      for (const b of rootEntries.filter(entry => entry.id)) {
        if (productImageCount >= PRODUCT_IMAGE_CAP) break;
        allBlobs.push(normalizeBlob(b, 'product-images'));
        productImageCount++;
      }
      for (const sub of rootEntries.filter(entry => !entry.id && entry.name)) {
        if (productImageCount >= PRODUCT_IMAGE_CAP) break;
        const subFiles = await listSupabaseFiles('product-images', sub.name);
        for (const b of subFiles.filter(entry => entry.id)) {
          if (productImageCount >= PRODUCT_IMAGE_CAP) break;
          allBlobs.push(normalizeBlob(b, 'product-images'));
          productImageCount++;
        }
      }
    } catch (e) {
      console.warn('⚠️ [Storage API] Could not list product-images:', e.message);
    }

    // Sort by uploadedAt/created_at desc
    allBlobs.sort((a, b) => new Date(b.uploadedAt || b.created_at || 0) - new Date(a.uploadedAt || a.created_at || 0));

    res.json({ success: true, blobs: allBlobs });
  } catch (error) {
    console.error('❌ [Storage API] List failed:', error.message);
    res.status(500).json({ error: 'Failed to list assets', details: error.message });
  }
});

app.post('/api/blobs/delete', async (req, res) => {
  const { url, path: filePath, bucket: requestedBucket } = req.body;
  if (!url && !filePath) return res.status(400).json({ error: 'URL or path is required' });
  try {
    if (supabase) {
      let targetBucket = requestedBucket || 'assets';
      let finalPath = filePath || '';
      if (!finalPath && url) {
        const pathname = new URL(url).pathname;
        const match = pathname.match(/\/storage\/v1\/object\/public\/([^/]+)\/(.+)$/);
        if (match) {
          targetBucket = requestedBucket || decodeURIComponent(match[1]);
          finalPath = decodeURIComponent(match[2]);
        } else {
          finalPath = decodeURIComponent(pathname.split('/').slice(2).join('/'));
        }
      }
      await deleteFromSupabase(targetBucket, finalPath);
    }
    res.json({ success: true });
  } catch (error) {
    console.error('❌ [Storage API] Delete failed:', error.message);
    res.status(500).json({ error: 'Failed to delete asset', details: error.message });
  }
});

app.post('/api/blobs/upload', planUpload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

    const fileBuffer = await fs.readFile(req.file.path);
    const fileName = `${Date.now()}-${req.file.originalname}`;
    let result;

    if (supabase) {
      result = await uploadToSupabase('assets', `${resolveSafeSessionPrefix(req)}/manual-upload/${fileName}`, fileBuffer, {
        contentType: req.file.mimetype
      });
    }

    // Cleanup local temp file
    try { await fs.unlink(req.file.path); } catch (e) { }

    res.json({ success: true, blob: result });
  } catch (error) {
    console.error('❌ [Storage API] Upload failed:', error.message);
    res.status(500).json({ error: 'Failed to upload asset', details: error.message });
  }
});

// Supabase Storage Helper for Browser
app.get('/api/storage/config', (req, res) => {
  res.json({
    url: process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL,
    anonKey: process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    bucket: 'assets'
  });
});

// Process a file that was already uploaded to Supabase / Vercel Blob (Big File Processing)
app.post('/api/process-blob', async (req, res) => {
  const { url, sessionId = 'default', fileName: clientFileName, fileType, pipeline, modelName: bodyModelName, options } = req.body;
  if (!url) return res.status(400).json({ error: 'URL is required' });

  try {
    await assertSafeExternalUrl(url, { allowedHosts: getTrustedStorageHosts() });
    console.log(`📦 [Process-Blob] Starting extraction for: ${url}`);

    // Stream the file directly from Blob to /tmp to avoid double-buffering large files in RAM
    const tempDir = isVercel ? '/tmp/uploads' : path.join(__dirname, '../uploads');
    await fs.mkdir(tempDir, { recursive: true });

    let rawName = clientFileName || '';
    if (!rawName && url) {
      try {
        const parsed = new URL(url);
        rawName = decodeURIComponent(path.basename(parsed.pathname));
      } catch (e) { }
    }

    const safeBaseName = (rawName ? path.basename(rawName, path.extname(rawName)) : `large_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '_');
    const tempDownloadPath = path.join(tempDir, `${safeBaseName}_${Date.now()}.part`);

    const response = await safeAxiosGet(
      axios,
      url,
      { responseType: 'stream', timeout: 120000 },
      { allowedHosts: getTrustedStorageHosts() }
    );
    await new Promise((resolve, reject) => {
      const writer = fs_sync.createWriteStream(tempDownloadPath);
      response.data.pipe(writer);
      writer.on('finish', resolve);
      writer.on('error', reject);
      response.data.on('error', reject);
    });

    const fdHead = await fs.open(tempDownloadPath, 'r');
    const headBuf = Buffer.alloc(8);
    const { bytesRead } = await fdHead.read(headBuf, 0, 8, 0);
    await fdHead.close();

    let ext = path.extname(rawName).toLowerCase();
    if (!ext || ext === '.bin' || ext === '.tmp') {
      if (bytesRead >= 4 && headBuf[0] === 0x25 && headBuf[1] === 0x50 && headBuf[2] === 0x44 && headBuf[3] === 0x46) {
        ext = '.pdf';
      } else if (bytesRead >= 4 && headBuf[0] === 0x50 && headBuf[1] === 0x4B && headBuf[2] === 0x03 && headBuf[3] === 0x04) {
        ext = '.xlsx';
      } else if (bytesRead >= 4 && headBuf[0] === 0xD0 && headBuf[1] === 0xCF && headBuf[2] === 0x11 && headBuf[3] === 0xE0) {
        ext = '.xls';
      } else if (bytesRead >= 4 && headBuf[0] === 0x89 && headBuf[1] === 0x50 && headBuf[2] === 0x4E && headBuf[3] === 0x47) {
        ext = '.png';
      } else if (bytesRead >= 3 && headBuf[0] === 0xFF && headBuf[1] === 0xD8 && headBuf[2] === 0xFF) {
        ext = '.jpg';
      } else {
        ext = rawName.toLowerCase().endsWith('.pdf') ? '.pdf' : '.xlsx';
      }
    }

    if (bytesRead >= 4 && headBuf[0] === 0x25 && headBuf[1] === 0x50 && headBuf[2] === 0x44 && headBuf[3] === 0x46) {
      ext = '.pdf';
    }

    const finalFileName = `${safeBaseName}_${Date.now()}${ext}`;
    const filePath = path.join(tempDir, finalFileName);
    await fs.rename(tempDownloadPath, filePath);

    const extractionMode = req.headers['x-extraction-mode'] || pipeline || 'parallel';
    const modelName = req.headers['x-model-name'] || bodyModelName || null;
    const doclingOcr = req.headers['x-docling-ocr'] === '1' || !!options?.doclingOcr;
    const bodyRange = req.body?.pageRange;
    const hdrStart = parseInt(req.headers['x-page-start'], 10);
    const hdrEnd = parseInt(req.headers['x-page-end'], 10);
    const pageRange = (bodyRange && Number(bodyRange.startPage) > 0 && Number(bodyRange.endPage) >= Number(bodyRange.startPage))
      ? { startPage: Number(bodyRange.startPage), endPage: Number(bodyRange.endPage) }
      : (Number.isFinite(hdrStart) && hdrStart > 0 && Number.isFinite(hdrEnd) && hdrEnd >= hdrStart
        ? { startPage: hdrStart, endPage: hdrEnd }
        : null);

    let parsedOptions = options;
    if (typeof parsedOptions === 'string') {
      try { parsedOptions = JSON.parse(parsedOptions); } catch (e) { }
    }

    const extractedData = await executeExtractionPipeline({
      filePath,
      fileName: rawName || finalFileName,
      fileMimeType: fileType || (ext === '.pdf' ? 'application/pdf' : (ext === '.xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : '')),
      sessionId,
      extractionMode,
      modelName,
      doclingOcr,
      options: parsedOptions,
      pageRange
    });

    res.json({
      success: true,
      data: extractedData,
      isDirectExtraction: true,
      progress: 100,
      stage: 'Direct Extraction Complete'
    });
  } catch (error) {
    console.error('Blob processing error:', error);
    const status = error.statusCode || 500;
    res.status(status).json({ error: status === 403 ? 'Blocked URL' : 'Failed to process blob file', details: error.message });
  }
});

// Health check fallback for some UI integrations


// Build browsable virtual system catalogs (FitOut V2 + Custom Fabrication) for UI dropdowns & search
async function buildSystemCatalogBrands(req) {
  const catalogs = [];
  const buildTree = (items) => {
    const tree = {};
    for (const p of items) {
      const mc = p.mainCategory || 'General';
      const sc = p.subCategory || mc;
      if (!tree[mc]) tree[mc] = {};
      if (!tree[mc][sc]) tree[mc][sc] = [];
      tree[mc][sc].push(p.model);
    }
    return tree;
  };

  try {
    const fitoutRows = await listFitoutCatalog();
    const fitoutProducts = (fitoutRows || []).map((r) => {
      const mainCategory = r.trade || 'Architectural Fit-Out';
      const subCategory = r.sub_trade || mainCategory;
      const rawImg = r.image_url || '';
      return {
        id: r.id || r.code,
        code: r.code,
        skuCode: r.code,
        brand: 'FitOut V2',
        model: r.code,
        name: r.name || r.code,
        family: String(r.code || '').split('-')[0] || 'FITOUT',
        mainCategory,
        category: mainCategory,
        subCategory,
        unit: r.unit || 'SQM',
        price: Number(r.rate_mid ?? r.rate_budgetary ?? 0),
        rateBudgetary: Number(r.rate_budgetary ?? 0),
        rateMid: Number(r.rate_mid ?? 0),
        rateHigh: Number(r.rate_high ?? 0),
        currency: r.currency || 'OMR',
        description: `${r.name || r.code} — ${r.spec_mid || r.spec_budgetary || ''}`.trim(),
        imageUrl: rawImg ? toProxiedImageUrl(req, rawImg) : '',
        productUrl: `fitout://${r.code}`,
        normalization: { category: mainCategory, subCategory },
      };
    });
    if (fitoutProducts.length > 0) {
      const tree = buildTree(fitoutProducts);
      catalogs.push({
        id: 'system-fitout-v2',
        name: 'FitOut V2',
        type: 'fitout',
        budgetTier: 'mid',
        isSystemCatalog: true,
        isFitoutCatalog: true,
        logo: '',
        products: fitoutProducts,
        productCount: fitoutProducts.length,
        categoryTree: tree,
        categoryList: Object.keys(tree),
      });
    }
  } catch (e) {
    console.warn('⚠️ [/api/brands] FitOut V2 catalog build warning:', e.message);
  }

  try {
    const fabRows = await listFabricationCatalog();
    const fabProducts = (fabRows || []).map((r) => {
      const mainCategory = 'Custom Fabrication';
      const subCategory = r.category || 'Joinery & Millwork';
      const rawImg = r.image_url || r.imageUrl || '';
      return {
        id: r.id || r.sku_code,
        code: r.sku_code || r.code || '',
        skuCode: r.sku_code || r.code || '',
        brand: 'Custom Fabrication',
        model: r.name || r.sku_code,
        name: r.name || r.sku_code,
        family: subCategory,
        mainCategory,
        category: mainCategory,
        subCategory,
        unit: r.unit || 'Nos',
        price: Number(r.rate_mid ?? r.base_rate_mid ?? r.rate_budgetary ?? 0),
        currency: r.currency || 'OMR',
        description: `${r.name || ''} — ${r.spec_mid || r.description_template || ''}`.trim(),
        imageUrl: rawImg ? toProxiedImageUrl(req, rawImg) : '',
        productUrl: `fab://${r.sku_code || r.id || r.name}`,
        normalization: { category: mainCategory, subCategory },
      };
    });
    if (fabProducts.length > 0) {
      const tree = buildTree(fabProducts);
      catalogs.push({
        id: 'system-custom-fabrication',
        name: 'Custom Fabrication',
        budgetTier: 'mid',
        isSystemCatalog: true,
        isFabricationCatalog: true,
        logo: '',
        products: fabProducts,
        productCount: fabProducts.length,
        categoryTree: tree,
        categoryList: Object.keys(tree),
      });
    }
  } catch (e) {
    console.warn('⚠️ [/api/brands] Custom Fabrication catalog build warning:', e.message);
  }

  return catalogs;
}

// Brand Management
app.get('/api/brands', async (req, res) => {
  try {
    const [brands, systemCatalogs] = await Promise.all([
      brandStorage.getAllBrands(),
      buildSystemCatalogBrands(req),
    ]);
    const systemNames = new Set(systemCatalogs.map(s => String(s?.name || '').toLowerCase().trim()));
    const enrichedBrands = brands
      .filter(b => b && !systemNames.has(String(b.name || '').toLowerCase().trim()))
      .map(b => {
        const logo = resolveBrandLogo(b) || b.logo || '';
        return { ...b, logo };
      });
    // Place unified live FitOut V2 & Custom Fabrication system catalogs cleanly at the top (no 3x legacy FitOut duplicates)
    for (let i = systemCatalogs.length - 1; i >= 0; i--) {
      enrichedBrands.unshift(systemCatalogs[i]);
    }
    res.json(enrichedBrands);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch brands' });
  }
});

app.post('/api/brands', async (req, res) => {
  try {
    const brand = req.body;
    if (!brand.id || !brand.name) return res.status(400).json({ error: 'Invalid brand data' });
    await brandStorage.saveBrand(brand);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to save brand' });
  }
});

app.get('/api/brands/:id/taxonomy', async (req, res) => {
  try {
    const brandId = req.params.id;
    const brands = await brandStorage.getAllBrands();
    let brand = brands.find(b => String(b.id) === String(brandId) || (b.name && b.name.toLowerCase().trim() === String(brandId).toLowerCase().trim()));
    if (!brand) {
      const systemCatalogs = await buildSystemCatalogBrands(req);
      brand = systemCatalogs.find(b => String(b.id) === String(brandId) || (b.name && b.name.toLowerCase().trim() === String(brandId).toLowerCase().trim()));
    }
    if (!brand) return res.status(404).json({ error: 'Brand not found' });

    res.json({
      brandId: brand.id,
      brandName: brand.name,
      categoryTree: brand.categoryTree || {},
      categories: brand.categoryList || Object.keys(brand.categoryTree || {}),
      productCount: (brand.products || []).length
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch brand taxonomy' });
  }
});

// Models availability

// Provide the current available model lists for frontend selection
app.get('/api/models/available', async (req, res) => {
  const contextStore = aiKeyStorage.getStore() || {};
  const activeKey = (contextStore.activeTier === 'billed' ? contextStore.googleApiKey : contextStore.googleFreeKey)
    || process.env.GOOGLE_FREE_KEY || process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY;

  let googleModels = [];
  if (activeKey) {
    try {
      const response = await axios.get(`https://generativelanguage.googleapis.com/v1beta/models?key=${activeKey}&pageSize=200`, { timeout: 10000 });
      if (response.data && Array.isArray(response.data.models)) {
        // Feed full live model metadata directly into the dynamic Free-Tier pipeline router
        ingestLiveGoogleModels(response.data.models, 'live_api');
        googleModels = response.data.models
          .filter(m => m.supportedGenerationMethods && m.supportedGenerationMethods.includes('generateContent'))
          .map(m => m.name.replace(/^models\//, ''));
      }
    } catch (err) {
      console.warn('[Server] Failed to fetch available models from Google API, using default fallbacks:', err.message);
    }
  }

  // If no models were fetched (offline, key invalid, etc.), use verified Free-Tier defaults
  if (googleModels.length === 0) {
    googleModels = ['gemini-3.5-flash-lite', 'gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-3-flash-preview'];
  }

  const dynamicRouting = getRouterHealthSnapshot(aiKeyStorage);
  res.json({
    google: googleModels,
    openrouter: VALID_OPENROUTER_MODELS,
    nvidia: VALID_NVIDIA_MODELS,
    defaults: {
      google: dynamicRouting.activeAssignments.matching?.[0] || googleModels[0] || 'gemini-3.5-flash-lite',
      openrouter: OPENROUTER_MODEL,
      nvidia: NVIDIA_MODEL
    },
    routing: dynamicRouting
  });
});

// Inspect live dynamically-discovered per-pipeline model assignments and active failover cooldowns
app.get('/api/models/routing-status', async (req, res) => {
  const contextStore = aiKeyStorage.getStore() || {};
  const activeKey = (contextStore.activeTier === 'billed' ? contextStore.googleApiKey : contextStore.googleFreeKey)
    || process.env.GOOGLE_FREE_KEY || process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY || '';
  await ensureLiveCatalogSynced(activeKey);
  res.json(getRouterHealthSnapshot(aiKeyStorage));
});

// Force-refresh live Google model catalog on demand (0 generation tokens consumed)
app.post('/api/models/refresh-routing', async (req, res) => {
  const contextStore = aiKeyStorage.getStore() || {};
  const activeKey = (contextStore.activeTier === 'billed' ? contextStore.googleApiKey : contextStore.googleFreeKey)
    || process.env.GOOGLE_FREE_KEY || process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY || '';
  await refreshLiveGoogleCatalog(activeKey, { force: true });
  res.json(getRouterHealthSnapshot(aiKeyStorage));
});

// Self-contained binary GLB 2.0 endpoint backed by our 68-model commercial CC-BY-4.0 PBR
// library (full Meshopt + 1024px WebP PBR textures preserved, legacy Poly Haven IDs
// upgraded transparently), with Poly Haven fallback only for unmapped legacy IDs.
const GLB_MEMORY_CACHE = new Map();
app.get('/api/models/glb/:id', async (req, res) => {
  const cleanId = String(req.params.id || '').replace(/\.glb$/i, '');
  if (!/^[A-Za-z0-9_-]{2,80}$/.test(cleanId)) {
    return res.status(400).json({ error: 'Invalid model id' });
  }
  const upstream = resolveGlbUpstreamSource(cleanId);
  const cacheKey = upstream.slug;
  const cached = GLB_MEMORY_CACHE.get(cacheKey);
  if (cached) {
    res.setHeader('Content-Type', 'model/gltf-binary');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'public, max-age=604800, s-maxage=2592000');
    res.setHeader('X-Model-License', upstream.license);
    if (upstream.upgradedFrom) res.setHeader('X-Model-Upgraded-From', upstream.upgradedFrom);
    return res.send(cached);
  }
  try {
    let glb = null;
    if (upstream.kind === 'commercial-glb' && upstream.urls.length) {
      let lastErr = null;
      for (const url of upstream.urls) {
        try {
          const r = await axios.get(url, {
            responseType: 'arraybuffer',
            timeout: 20000,
            headers: { 'User-Agent': 'BOQFlowCommercialGLB/1.0' },
          });
          const buf = Buffer.from(r.data);
          if (buf.length >= 28 && buf.readUInt32LE(0) === 0x46546c67) {
            glb = buf;
            break;
          }
        } catch (err) {
          lastErr = err;
        }
      }
      if (!glb) throw lastErr || new Error(`Commercial GLB fetch failed for ${cacheKey}`);
    } else {
      const filesRes = await axios.get(`https://api.polyhaven.com/files/${encodeURIComponent(cleanId)}`, { timeout: 15000 });
      const gltfEntry = filesRes.data?.gltf?.['1k']?.gltf;
      const gltfUrl = gltfEntry?.url;
      if (!gltfUrl || !/^https:\/\/dl\.polyhaven\.org\//.test(gltfUrl)) {
        return res.status(404).json({ error: 'Model glTF not found' });
      }
      const gltfRes = await axios.get(gltfUrl, { timeout: 15000 });
      const gltf = gltfRes.data;
      const binName = gltf?.buffers?.[0]?.uri || '';
      const binUrl = (binName && gltfEntry?.include?.[binName]?.url) || (binName ? new URL(binName, gltfUrl).toString() : '');
      if (!binUrl || !/^https:\/\/dl\.polyhaven\.org\//.test(binUrl)) {
        return res.status(404).json({ error: 'Model geometry buffer not found' });
      }
      const binRes = await axios.get(binUrl, { responseType: 'arraybuffer', timeout: 15000 });
      glb = packShapeOnlyGlb(gltf, Buffer.from(binRes.data));
    }
    if (GLB_MEMORY_CACHE.size >= 64) GLB_MEMORY_CACHE.delete(GLB_MEMORY_CACHE.keys().next().value);
    GLB_MEMORY_CACHE.set(cacheKey, glb);
    res.setHeader('Content-Type', 'model/gltf-binary');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'public, max-age=604800, s-maxage=2592000');
    res.setHeader('X-Model-License', upstream.license);
    if (upstream.upgradedFrom) res.setHeader('X-Model-Upgraded-From', upstream.upgradedFrom);
    return res.send(glb);
  } catch (err) {
    return res.status(502).json({ error: err.message || 'GLB fetch failed' });
  }
});

/**
 * 💎 AI ENRICHMENT & HARDENING ENDPOINT
 * Triggers online search and saves results permanently to the brand database.
 */
app.post('/api/models/enrich', async (req, res) => {
  const { brandName, modelName, budgetTier = 'mid' } = req.body;

  if (!brandName || !modelName) {
    return res.status(400).json({ error: 'Brand name and Model name are required' });
  }

  console.log(`🌐 [API] Enrichment request for: ${brandName} "${modelName}" (${budgetTier})`);

  try {
    const enrichment = await searchAndEnrichModel(brandName, modelName, budgetTier);

    if (enrichment.status === 'success' && enrichment.product) {
      // PERMANENTLY SAVE TO DATABASE
      const saved = await brandStorage.addProductToBrand(brandName, budgetTier, enrichment.product);

      return res.json({
        status: 'success',
        product: enrichment.product,
        hardened: saved
      });
    }

    res.status(404).json({
      status: 'error',
      message: enrichment.error_message || 'Model details not found online.'
    });
  } catch (err) {
    console.error('❌ [API] Enrichment failed:', err.message);
    res.status(500).json({ status: 'error', message: err.message });
  }
});

app.delete('/api/brands/:id', async (req, res) => {
  try {
    await brandStorage.deleteBrand(req.params.id);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to delete brand' });
  }
});

// Excel Export/Import for Brands
app.get('/api/brands/:id/export', async (req, res) => {
  try {
    const brand = await brandStorage.getBrandById(req.params.id);
    if (!brand) return res.status(404).json({ error: 'Brand not found' });

    const workbook = await dbManager.exportToExcel(brand);

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename=${brand.name.replace(/\s+/g, '_')}_products.xlsx`
    );

    await workbook.xlsx.write(res);
    res.end();
  } catch (error) {
    console.error('Export error:', error);
    res.status(500).json({ error: 'Export failed: ' + error.message });
  }
});

app.post('/api/brands/:id/import', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

    let filePath = req.file.path;
    const isXls = req.file.originalname.toLowerCase().endsWith('.xls');

    if (isXls) {
      console.log('🔄 Converting legacy .xls to .xlsx...');
      try {
        filePath = await convertXlsToXlsx(filePath);
      } catch (convErr) {
        console.error('Conversion failed, trying direct import:', convErr.message);
      }
    }

    const brand = await brandStorage.getBrandById(req.params.id);
    if (!brand) return res.status(404).json({ error: 'Brand not found' });

    const importedProducts = await dbManager.importFromExcel(filePath);

    // Merge Logic: Preserve existing metadata, only update price
    const existingProducts = brand.products || [];
    const mergedProducts = [...existingProducts];
    let updatedCount = 0;
    let addedCount = 0;

    importedProducts.forEach(newP => {
      if (!newP.model) return;

      const existingIndex = mergedProducts.findIndex(p =>
        p.model && String(p.model).trim().toLowerCase() === String(newP.model).trim().toLowerCase()
      );

      if (existingIndex !== -1) {
        // Update price only, preserve everything else
        mergedProducts[existingIndex].price = newP.price;
        updatedCount++;
      } else {
        // User requested: "excel sheet purpose is only to update the price, nothing else to be changed"
        // So we skip adding new products that are not already in the database
        addedCount++;
      }
    });

    brand.products = mergedProducts;
    brand.updatedAt = new Date();

    console.log(`📊 [Import] Brand "${brand.name}" merge complete. Updated: ${updatedCount}, Skipped (New): ${addedCount}, Total Products: ${mergedProducts.length}`);

    // Ensure brand integrity before saving
    if (!brand.name || !brand.id) {
      console.error('❌ [Import] Aborting save: Brand object lost its identity during processing.');
      return res.status(500).json({ error: 'Data integrity error: Brand identity lost.' });
    }

    const saveSuccess = await brandStorage.saveBrand(brand);
    if (!saveSuccess) {
      throw new Error('Failed to save updated brand data to Supabase/Local storage.');
    }

    // Cleanup temp file
    try { await fs.unlink(req.file.path); } catch (e) { }
    if (isXls && filePath !== req.file.path) {
      try { await fs.unlink(filePath); } catch (e) { }
    }

    res.json({
      success: true,
      count: importedProducts.length,
      updatedCount,
      skippedCount: addedCount,
      brandName: brand.name
    });
  } catch (error) {
    console.error('Import error:', error);
    res.status(500).json({ error: 'Import failed: ' + error.message });
  }
});

// ──────────────────────────────────────────────────────────────────────────────
// FF&E SPECIALIST AI ENDPOINT — 3-Stage Workflow
// ──────────────────────────────────────────────────────────────────────────────
//
//  Stage 1: AI (with web search) → \"Best ONE model for [desc] from [brand]?\"
//  Stage 2: Fuzzy search in local brand DB JSON for that model name
//  Stage 3: If missing or price is 0 → AI fetches full product from web → saves permanently
//
// ──────────────────────────────────────────────────────────────────────────────
const SCRAPED_CHROME_MODELS = /^(products?|furniture|seating|walls|previous|next|colour chart|color chart|find out more|filter|whistleblowing|privacy policy|contact us|environment|executive systems?|operative systems?|collaborative systems?|collaborative seating|armchairs and sofas|chairs and stools|we make space.*)$/i;

function isScrapedChromeEntry(p, knownModelSet = null) {
  if (!p || !p.model) return true;
  const m = String(p.model).trim();
  const s = String(p.subCategory || '').trim();
  if (SCRAPED_CHROME_MODELS.test(m) || /^(find out more|whistleblowing)$/i.test(s)) return true;
  // Exclude secondary subtitle/designer cards when subCategory itself names another real model (e.g. "Paolo Pampanoni [DIVO]")
  if (knownModelSet && s) {
    const mNorm = m.toLowerCase().replace(/[^a-z0-9]/g, '');
    const sNorm = s.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (sNorm && mNorm !== sNorm && knownModelSet.has(sNorm)) return true;
  }
  return false;
}

function cleanBracketedTagsFromMatchQuery(text = '') {
  const raw = String(text || '').trim();
  const stripped = raw.replace(/^(\s*\[[^\]]{1,45}\]\s*)+/, '').trim();
  return stripped.split(/\s+/).length >= 3 ? stripped : raw;
}

const ARCHETYPE_BUCKETS = new Set([
  'pod', 'windowTreatment', 'fitout', 'screen', 'highStool', 'highTable', 'coffeeTable',
  'foldingTable', 'conferenceTable', 'receptionDesk', 'workstation', 'desking', 'sofa',
  'armchair', 'seating', 'storage', 'bed'
]);

function getArchetypeBucket(text = '', extraProduct = null) {
  const raw = String(text || '');
  // Strip paint/color compounds like "coffee-colored" so finish colors never trigger coffeeTable
  const s = raw.toLowerCase().replace(/\bcoffee[-\s]+(?:colored|coloured|brown|matte|paint|finish)\b/g, 'brown finish');
  const firstLine = !extraProduct ? raw.split(/[\r\n|]+/)[0].trim().toLowerCase() : '';
  const prodDescPrefix = extraProduct ? String(extraProduct.description || '').trim().slice(0, 60).toLowerCase() : '';
  const prodDescFull = extraProduct ? String(extraProduct.description || '').toLowerCase() : '';
  const prodSub = extraProduct ? String(extraProduct.subCategory || '').toLowerCase() : '';
  const prodModel = extraProduct ? String(extraProduct.model || '').toLowerCase() : '';

  const hasPod = !/\b(sofa booth|booth seating|banquette)\b/.test(s)
    && (/\b(acoustic pods?|phone booths?|meeting pods?|work pods?|soundproof booths?|acoustic booths?|silence booths?|silent\s*room|room-in-room|sonus)\b/.test(s)
      || /\b(acoustic\s*pods?|phone\s*booths?|pods?|booths?)\b/.test(prodSub));
  if (hasPod) return 'pod';

  const hasWindowTreatment = /\b(electric\s*curtain|motorized\s*curtain|motorized\s*lift\s*curtain|curtain\s*(?:blackout|sunscreen|roller|track|lift)|roller\s*blinds?|blackout\s*blinds?|sunscreen\s*blinds?|venetian\s*blinds?|vertical\s*blinds?|window\s*blinds?|window\s*curtains?|drapery|sheer\s*curtain)\b/.test(s)
    || /\bwindow\s*treatments?\b/.test(prodSub);
  if (hasWindowTreatment) return 'windowTreatment';

  const hasFitout = /\b(carpet tile|carpet flooring|tufted nylon carpet|prayer room carpet|carpet with underlay|carpet for\b|porcelain tile|ceramic tile|tile flooring|vinyl flooring|marble flooring|stone flooring|gypsum ceiling|false ceiling|mineral fiber ceiling|acoustic ceiling|partition wall|drywall partition|glass partition|swing door|sliding door|skirting|wall cladding|pantry cabinet|pantry sink)\b/.test(s)
    && !/\b(mobile|freestanding|desk screen|privacy screen|conference table|meeting table|task chair|office chair|workstation|credenza|cupboard|bookcase|wardrobe|locker|pedestal)\b/.test(s);
  if (hasFitout) return 'fitout';

  // Beds (bunk / single / hostel beds) never cross-match seating, desks or storage
  if (isBedSpecHeadline(extraProduct ? `${prodModel} ${prodSub}` : (firstLine || s.slice(0, 160)))) return 'bed';

  // Product-level strict opening-sentence overrides (Bistro / Standing / Media Walls / Folding Flip-Top)
  if (extraProduct) {
    if (/^media\s*walls?\./i.test(prodDescPrefix) || /\bmedia\s*conference\s*wall\b/.test(prodModel)) return 'screen';
    if (/^bistro\s*tables?\./i.test(prodDescPrefix) || /\bzoo\s*zoo\b|\bzoozoo\b/.test(prodModel)) return 'coffeeTable';
    if (/^standing\s*tables?\./i.test(prodDescPrefix) || /\bhigh\s*tables?\b/.test(prodSub)) return 'highTable';
    if (/\b(flip[-\s]?top|foldable\s*(?:conference|meeting|training)?\s*(?:table|desk)|folding\s*(?:conference|meeting|training)?\s*(?:table|desk)|tilt[-\s]?top)\b/.test(`${prodModel} ${prodSub} ${prodDescFull}`)
      || (/\b(table|desk)\b/.test(`${prodModel} ${prodSub}`) && /\b(desktop\s+that\s+can\s+be\s+flipped|flip[-\s]?top\s+lock|foldable\s+conference)\b/.test(prodDescFull))) {
      return 'foldingTable';
    }
  }

  // Primary-subject headline overrides for multi-line BOQ specs (avoid footnotes like "refer to desk" or "- modesty panel" overriding the item)
  if (!extraProduct && firstLine) {
    if (/^(?:(?:high|low|filing)\s+)?cabinets?\b|^storage\b|\b(tv\s*(?:tables?|stands?|units?|consoles?|cabinets?)|media\s*(?:units?|consoles?|tables?)|filing\s*racks?|mobile\s*filing|mobile\s*shelving|compactor|shoe\s*rack|coat\s*rack|storage\s*(?:rack|unit|small|cabinet)|wardrobes?|cupboards?|cupords?|credenzas?|sideboards?|bookcases?|lockers?)\b/.test(firstLine)) {
      return 'storage';
    }
    if (/\b(podium|lectern)\b/.test(firstLine)) return 'desking';
    if (/\b(high\s*table|standing\s*table|bar\s*table|cocktail\s*table)\b/.test(firstLine)) return 'highTable';
    if (/\b(movable|mobile|folding|foldable|flip[-\s]?top|tilt[-\s]?top|nesting)\s+(?:\w+\s+){0,2}(table|desk)s?\b/.test(firstLine)
      && !/\b(chair|chairs|stool|stools)\b/.test(firstLine)) {
      return 'foldingTable';
    }
    if (/\b(office\s*desk|executive\s*desk|manager(?:ial)?\s*desk|l[-\s]?shape(?:d)?\s*desk|single\s*desk|staff\s*desk|workstation|study\s*desk|computer\s*desk|height\s*adjustable\s*desk|sit[-\s]?stand\s*desk)\b/.test(firstLine)
      && !/\b(desk\s*screen|privacy\s*screen|acoustic\s*screen|desk\s*lamp|desk\s*pad|desk\s*mat|desk\s*organizer|cable\s*tray)\b/.test(firstLine)) {
      return 'workstation';
    }
    if (/\b(meeting\s*(?:room\s*)?table|conference\s*table|boardroom\s*table|training\s*table)\b/.test(firstLine)) {
      const hasExplicitWheelOrFoldBody = /\b(flip[-\s]?top|foldable|folding|tilt[-\s]?top|wheels?\s+with|with\s+wheels|castors?|casters?)\b/.test(s)
        && !/\b([89]|[1-9]\d+)\s*[-\s]?(pax|persons?|people|seaters?|seats?)\b|\bboardroom\b/.test(s);
      return hasExplicitWheelOrFoldBody ? 'foldingTable' : 'conferenceTable';
    }
    if (/\b(single\s*seater|1[\s-]?seater|one\s*seater|arm\s*chairs?|armchairs?|lounge\s*chair|club\s*chair|tub\s*chair|poufs?|pouffes?|puffs?(?:\s*seat(?:ing|s)?)?|ottomans?|custom\s*fabric\s*seats?)\b/.test(firstLine)
      && !/\b(2[\s-]?seater|3[\s-]?seater|two\s*seater|three\s*seater)\b/.test(firstLine)) {
      return 'armchair';
    }
    if (/\b(chair|chairs|stool|stools)\b/.test(firstLine) && !/\b(table|desk|sofa|arm\s*chair|armchair|lounge\s*chair)\b/.test(firstLine)) {
      if (/\b(high\s*chair|bar\s*stool|counter\s*stool|pantry\s*stool|stool\s*[-–]\s*pantry)\b/.test(firstLine) || /^stool\b/.test(firstLine)) return 'highStool';
      return 'seating';
    }
  }

  const hasScreenOrAccessory = /\b(acoustic\s*screens?|desk\s*screens?|privacy\s*screens?|divider\s*screens?|room\s*dividers?|modesty\s*panels?|acoustic\s*panels?|baffles?|cable\s*(trays?|management|grommets?|channels?)|wire\s*management|monitor\s*arms?|cpu\s*holders?|power\s*modules?)\b/.test(s)
    || /\b(acoustic\s*screens?|screens?|partitions?|dividers?|accessories|cable\s*management|wire\s*management)\b/.test(prodSub);
  const isStandaloneScreenHeadline = /\b(acoustic\s*screen|desk\s*screen|privacy\s*screen|room\s*divider|divider\s*screen|modesty\s*panel\s*only|cable\s*tray|wire\s*management|monitor\s*arm|power\s*box\s*only)\b/.test(firstLine);
  const isDeskWithAddon = !extraProduct && !isStandaloneScreenHeadline
    && /\b(desk|workstation|table|bench)\b/.test(firstLine || s)
    && /\b(modesty|screen|cable|wire\s*box|panel|power|drawer|pedestal)\b/.test(s);
  if (hasScreenOrAccessory && !isDeskWithAddon) return 'screen';

  const hasHighStool = /^bar\s*stools?\./i.test(prodDescPrefix)
    || /\b(high chair|high chairs|bar stool|bar stools|counter stool|counter stools|bar chair|tall stool)\b/.test(s)
    || /\bhigh\s*chairs?\b/.test(prodSub);
  if (hasHighStool) return 'highStool';

  const hasCoffeeTable = /^coffee\s*tables?\./i.test(prodDescPrefix)
    || (!/\bwith\s+(?:a\s+)?(side|coffee)\s*table\b/.test(s) && /\b(coffee table|coffee tables|side table|center table|occasional table|low table)\b/.test(s))
    || /\b(coffee|low|side)\s*tables?\b/.test(prodSub);
  if (hasCoffeeTable) return 'coffeeTable';

  const hasReception = /^counters?\./i.test(prodDescPrefix)
    || /\b(reception counter|reception desk|reception furniture)\b/.test(s)
    || /\breception\b/.test(prodSub);
  if (hasReception) return 'receptionDesk';

  const hasFoldingTable = !/\b(chair|chairs|stool|stools)\b/.test(s) && (
    /\b(flip[-\s]?top|foldable\s*(?:meeting|conference|training)?\s*(?:table|desk)|folding\s*(?:meeting|conference|training)?\s*(?:table|desk)|movable\s*(?:meeting|conference|training)?\s*table)\b/.test(s)
    || (/\b(training|meeting|conference)\s*table\b/.test(s) && /\b(black\s*wheels|wheels?\s+with|lockable\s*wheels|castors?|casters?)\b/.test(s) && !/\b([89]|[1-9]\d+)\s*[-\s]?(pax|persons?|people|seaters?|seats?)\b|\bboardroom\b/.test(s))
  );
  if (hasFoldingTable) return 'foldingTable';

  const hasConfTable = /\b(conference table|conference tables|meeting table|meeting tables|meeting room table|boardroom table)\b/.test(s)
    || /\b(conference|meeting)\s*tables?\b/.test(prodSub);
  const hasWorkstation = /^desks?\./i.test(prodDescPrefix)
    || /\b(workstation|workstations|bench system|benching|cluster desk|executive desk|executive furniture|manager desk|manager office desk|office desk|rectangular\s+(?:\w+\s+)?desk|study desk|l-shaped desk|desk\s*\d+)\b/.test(s)
    || /\b(desks|benching|workstations|manager tables)\b/.test(prodSub);
  const hasGenericTable = /\b(desk|table|lectern|podium)\b/.test(s);
  const hasStorage = /\b(cabinet|cabinets|locker|lockers|credenza|credenzas|pedestal|pedestals|bookcase|shelving|storage|filing\s*racks?|mobile\s*filing|systemfile|lateral\s*files?|shoe\s*rack)\b/.test(s);
  const hasSofa = /^sofas?\./i.test(prodDescPrefix)
    || (/\b(sofa|sofas|couch|two seater|three seater|2-seater|3-seater|l-shaped modular lounge|modular lounge seating)\b/.test(s)
      && !/\b(armchair|single\s*seater|1[\s-]?seater|one\s*seater|tub chair)\b/.test(s));
  const hasArmchair = /^(armchairs?|poufs?)\./i.test(prodDescPrefix)
    || (/\b(arm\s*chairs?|armchairs?|pouf|poufs|pouffes?|puffs?|ottoman|custom\s*fabric\s*seats?|lounge chair|tub chair|single\s*seater|1[\s-]?seater|one\s*seater)\b/.test(s)
      && !/\b(2[\s-]?seater|3[\s-]?seater|two\s*seater|three\s*seater)\b/.test(s))
    || /\b(armchairs|poufs|ottomans|lounge chairs|lounges)\b/.test(prodSub);
  const hasChair = /\b(chair|chairs|seating|stool|stools)\b/.test(s);

  if (hasArmchair && (extraProduct || !hasSofa)) return 'armchair';
  if (hasSofa && !hasChair) return 'sofa';
  if (hasConfTable && !hasChair) return 'conferenceTable';
  if (hasWorkstation && !hasChair) return 'workstation';
  if (hasGenericTable && !hasChair) return 'desking';
  if ((hasChair || hasArmchair || hasSofa) && !hasGenericTable && !hasStorage) {
    if (hasArmchair && !hasChair) return 'armchair';
    if (hasSofa) return 'sofa';
    return 'seating';
  }
  if (hasStorage && !hasChair && !hasGenericTable && !hasWorkstation && !hasConfTable) return 'storage';
  return '';
}

function isArchetypeConflict(targetTextOrBucket, product) {
  if (!targetTextOrBucket || !product) return false;
  const targetStr = String(targetTextOrBucket || '').trim();
  const targetBucket = ARCHETYPE_BUCKETS.has(targetStr) ? targetStr : getArchetypeBucket(targetStr);

  // Inspect model + taxonomy + opening descriptor sentence only (avoid downstream "also offers reception/storage" blurbs)
  const descOpening = String(product.description || '').split(/\.\s+/)[0].slice(0, 60);
  const prodDescFull = String(product.description || '').toLowerCase();
  const prodModelLower = String(product.model || '').toLowerCase();
  const prodSubLower = String(product.subCategory || '').toLowerCase();
  const prodText = `${product.model || ''} ${product.mainCategory || ''} ${product.subCategory || ''} ${descOpening}`;
  const candBucket = getArchetypeBucket(prodText, product);

  // Acoustic pods / phone booths must NEVER match non-pod specifications even when targetBucket is broad/empty
  if (candBucket === 'pod' && targetBucket !== 'pod') {
    return true;
  }

  // Window treatments (curtains, roller blinds) must NEVER cross-match furniture (counters, desks, chairs, storage)
  if ((targetBucket === 'windowTreatment' && candBucket !== 'windowTreatment')
    || (candBucket === 'windowTreatment' && targetBucket !== 'windowTreatment')) {
    return true;
  }

  if (!targetBucket) return false;

  // Guard workstations against products whose photo is a storage cabinet
  if (targetBucket === 'workstation' && /storage-cabinet/i.test(String(product.imageUrl || ''))) {
    return true;
  }

  // Large multi-pax conference/boardroom tables must match fixed contract conference/meeting tables,
  // NEVER small round tables, bistro/coffee tables, single flip-top/folding desks, media walls, or plain single desks.
  if (!ARCHETYPE_BUCKETS.has(targetStr) && targetBucket === 'conferenceTable') {
    const tLower = targetStr.toLowerCase();
    const wantsLargeBoardroom = (/\b([89]|[1-9]\d+)\s*[-\s]?(pax|persons?|people|seaters?|seats?)\b|\bw?\s*([3-9]\d{3}|[1-9]\d{4})\s*[x×]|\b(rectangular|boat[-\s]?shaped|boardroom)\b/i.test(tLower))
      && !/\bround\b/i.test(tLower);
    if (wantsLargeBoardroom) {
      const isRoundProd = /\bround\b/i.test(prodModelLower) || /\bround\s+tabletops?\b/i.test(prodDescFull);
      const isFoldingProd = /\b(flip[-\s]?top|foldable|folding|casters?|castors?)\b/i.test(`${prodModelLower} ${prodDescFull}`);
      const isBistroOrCoffeeProd = /\b(bistro\s*tables?|coffee\s*tables?|zoo\s*zoo|zoozoo)\b/i.test(`${prodModelLower} ${prodDescFull}`);
      const isPlainSingleDesk = /^desks?\./i.test(prodDescFull.trim())
        && !/\bconference\s*tables?\b/i.test(prodSubLower)
        && !/\bexecutive\s+furniture\b/i.test(prodDescFull);
      if (isRoundProd || isFoldingProd || isBistroOrCoffeeProd || isPlainSingleDesk) {
        return true;
      }
    }
  }

  // Heavy-duty / mechanical mobile / steel filing systems must NEVER match open decorative room-divider shelving or tiny underdesk pedestals
  if (!ARCHETYPE_BUCKETS.has(targetStr) && targetBucket === 'storage') {
    const tLower = targetStr.toLowerCase();
    const wantsClosedOrMobileFiling = /\b(mechanical\s*mobile\s*filing|mobile\s*filing|mobile\s*shelving|compactor|high[\s-]?density\s*(?:filing|shelving)|filing\s*racks?|arch\s*file|box\s*file|udl\s*load|steel\s*filing|metal\s*filing|lockable\s*filing)\b/i.test(tLower);
    if (wantsClosedOrMobileFiling) {
      const prodCombined = `${prodModelLower} ${prodSubLower} ${prodDescFull}`;
      const isOpenDividerOrUnrelated = /\b(conference\s*walls?|shaping\s+and\s+dividing\s+spaces|room\s*divider|open\s+modular\s+divider|combus|phylo|coat\s*rack|clothes\s*rack|coat\s*hanger|magazine\s*rack|mainframe\s*bracket|easel|planter|personal\s*pedestal|underdesk|desk\s*storage)\b/i.test(prodCombined)
        || (/^pedestals?\./i.test(prodDescFull.trim()) && !/\btall\b/i.test(prodModelLower))
        || (/\bpedestals?\b/i.test(prodSubLower) && !/\btall\b/i.test(prodModelLower));
      if (isOpenDividerOrUnrelated) {
        return true;
      }
    }
  }

  // Visitor / Cantilever / 4-Leg chairs must not match 5-star swivel task/staff chairs
  if (!ARCHETYPE_BUCKETS.has(targetStr) && targetBucket === 'seating') {
    const tLower = targetStr.toLowerCase();
    const wantsVisitorCantilever = /\b(visitor\s*chair|guest\s*chair|cantilever|4[\s-]?leg|sled\s*base)\b/i.test(tLower)
      && !/\b(task\s*chair|swivel|5[\s-]?star|operator\s*chair|ergonomic\s*task)\b/i.test(tLower);
    if (wantsVisitorCantilever) {
      const isSwivelTaskCand = /\b(task\s*chairs?|staff\s*chairs?|operator\s*chairs?|swivel\s*task)\b/i.test(`${prodModelLower} ${prodSubLower} ${prodDescFull.slice(0, 120)}`)
        && !/\b(visitor|guest|cantilever|conference\s*chair|4[\s-]?leg|sled)\b/i.test(`${prodModelLower} ${prodSubLower} ${prodDescFull.slice(0, 140)}`);
      if (isSwivelTaskCand) return true;
    }
  }

  if (!candBucket) return false;
  if (candBucket === targetBucket) return false;

  // Allow compatible subtypes within broad umbrellas while blocking genuine category mismatches
  if (targetBucket === 'desking' && ['workstation', 'conferenceTable', 'receptionDesk'].includes(candBucket)) return false;
  if (candBucket === 'desking' && ['workstation', 'conferenceTable', 'receptionDesk'].includes(targetBucket)) return false;
  if (targetBucket === 'seating' && candBucket === 'armchair') {
    return !/\b(lounge|club|tub|waiting|reception)\b/i.test(targetStr);
  }
  return true;
}

function filterValidFitoutProducts(products = []) {
  if (!Array.isArray(products)) return [];
  const valid = products.filter(p => {
    if (!p || !p.model) return false;
    const price = parseFloat(p.price || 0);
    const desc = String(p.description || '');
    if (price <= 0 && /not publicly available|could not be found|no official product/i.test(desc)) return false;
    return true;
  });
  return valid.length > 0 ? valid : products;
}

const FITOUT_DETERMINISTIC_RULES = [
  { rx: /\b(electric\s*curtain|motorized\s*curtain|window\s*curtain|roller\s*blinds?|blackout\s*blinds?|sunscreen\s*blinds?|venetian\s*blinds?|vertical\s*blinds?|window\s*blinds?|drapery|curtain)\b/i, subRx: /window\s*treatment/i },
  { rx: /\b(prayer\s*room\s*carpet|wall[\s-]?to[\s-]?wall\s*carpet|carpet\s*with\s*underlay|carpet\s*tile|broadloom|carpet)\b/i, subRx: /carpet/i },
  { rx: /\b(marble|stone\s*floor|granite|porcelain|ceramic)\b/i, subRx: /stone\s*floor|wet\s*work/i },
  { rx: /\b(self\s*leveling|screed)\b/i, subRx: /preparation/i },
  { rx: /\b(wood\s*slat|timber\s*ceiling|wood\s*ceiling)\b/i, subRx: /wood\s*ceiling/i },
  { rx: /\b(acoustic\s*ceiling|gypsum\s*ceiling|false\s*ceiling|suspended\s*ceiling|mineral\s*fiber)\b/i, subRx: /acoustic\s*ceiling|ceiling/i },
  { rx: /\b(frosted\s*glass)\b/i, subRx: /specialized\s*glass/i },
  { rx: /\b(glass\s*partition|toughened\s*glass)\b/i, subRx: /glass\s*partition/i },
  { rx: /\b(acoustic\s*partition|acoustic\s*panel)\b/i, subRx: /acoustic\s*partition/i },
  { rx: /\b(gypsum\s*partition|drywall|masonry)\b/i, subRx: /masonry|gypsum/i },
  { rx: /\b(wood\s*cladding|veneer\s*cladding|fluted\s*panel)\b/i, subRx: /wood\s*cladding/i },
  { rx: /\b(metal\s*cladding|stainless\s*steel\s*trim)\b/i, subRx: /metal\s*cladding|finishing/i },
  { rx: /\b(sliding\s*door|swing\s*door|glass\s*door|wooden\s*door)\b/i, subRx: /door/i },
  { rx: /\b(skirting)\b/i, subRx: /skirting/i },
  { rx: /\b(wallpaper)\b/i, subRx: /wallpaper/i },
  { rx: /\b(mirror)\b/i, subRx: /mirror/i },
  { rx: /\b(artwork|art\s*work|painting)\b/i, subRx: /artwork/i },
  { rx: /\b(pantry\s*cabinet|custom\s*cabinet|overhead\s*cabinet|base\s*cabinet)\b/i, subRx: /custom\s*cabinet/i },
  { rx: /\b(whiteboard)\b/i, subRx: /specialized\s*unit/i },
  { rx: /\b(ablution|sink|vanity|sanitary)\b/i, subRx: /plumbing|sanitary/i }
];

function matchFitoutCatalogDeterministic(desc = '', internalProducts = []) {
  if (!desc || !Array.isArray(internalProducts) || internalProducts.length === 0) return null;
  const low = String(desc).toLowerCase();
  const matchedRule = FITOUT_DETERMINISTIC_RULES.find(r => r.rx.test(low));
  const tokens = low.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(t => t.length >= 3);

  let best = null;
  let bestScore = 0;

  for (const p of internalProducts) {
    const sub = String(p.subCategory || '').toLowerCase();
    const text = `${p.model || ''} ${p.mainCategory || ''} ${sub} ${p.description || ''}`.toLowerCase();
    let score = 0;
    if (matchedRule && matchedRule.subRx.test(sub)) {
      score += 100;
    }
    if (/\bwall[\s-]?to[\s-]?wall|underlay|prayer\s*room\b/.test(low) && /\bwall\s*to\s*wall|underlay\b/.test(text)) {
      score += 20;
    }
    for (const t of tokens) {
      if (text.includes(t)) score += 3;
    }
    if (score > bestScore) {
      bestScore = score;
      best = p;
    }
  }

  if (!best || bestScore < 50) return null;
  return {
    status: 'success',
    product: {
      ...best,
      brand: 'FitOut V2',
      matchScore: Math.min(0.95, bestScore / 120),
      logic: `Deterministic FitOut catalog match (${best.subCategory || best.model})`
    }
  };
}

function inferMainCategoryFromSubCategory(subCat = '') {
  if (!subCat) return '';
  const target = String(subCat).toLowerCase().trim();
  for (const [mainKey, subMap] of Object.entries(TAXONOMY)) {
    if (subMap && Object.keys(subMap).some(s => s.toLowerCase().trim() === target)) {
      return mainKey;
    }
  }
  return '';
}

async function resolveFitoutCatalogMatch(req, desc, requestedTier = 'mid', provider = 'google', providerModel = null, { normalizeCategory = true, skipLlm = false, unitHint = '' } = {}) {
  const tierNorm = normalizeBudgetTier(requestedTier);
  const topCandidates = await searchFitoutHybrid({
    queryText: desc,
    tier: tierNorm,
    unitHint,
    topK: 4
  });

  if (!topCandidates || topCandidates.length === 0) return null;

  let chosen = topCandidates[0];
  if (!skipLlm && topCandidates.length > 1 && (chosen.score || 0) < 0.72) {
    try {
      const llmPick = await matchFitoutItem(desc, topCandidates, tierNorm, provider, providerModel);
      if (llmPick?.status === 'success' && llmPick.product?.model) {
        const hit = topCandidates.find(c => c.model.toLowerCase() === String(llmPick.product.model).toLowerCase());
        if (hit) chosen = hit;
      }
    } catch (llmFitoutErr) {
      console.warn(`  ⚡ [VE Fitout Retrieval Fallback] Using top deterministic fitout hit (${llmFitoutErr.message}).`);
    }
  }

  const p = { ...chosen };
  let subCat = p.subCategory || 'full height partition wall';
  let mainCat = p.mainCategory || p.category || inferMainCategoryFromSubCategory(subCat) || 'Partitions & Wall Cladding';
  if (normalizeCategory) {
    mainCat = Object.keys(TAXONOMY).find(c => c.toLowerCase() === mainCat.toLowerCase()) || mainCat || 'Partitions & Wall Cladding';
    const subCats = TAXONOMY[mainCat] ? Object.keys(TAXONOMY[mainCat]) : [];
    subCat = subCats.find(s => s.toLowerCase() === subCat.toLowerCase()) || subCat || (subCats[0] || 'full height partition wall');
  }

  if (p.imageUrl) p.imageUrl = toProxiedImageUrl(req, p.imageUrl);
  if (Array.isArray(p.images)) {
    p.images = p.images.map(img => toProxiedImageUrl(req, img));
  }

  console.log(`  ✨ [VE Fitout V2 Success] Matched "${p.model}" [${tierNorm}: ${p.price} ${p.currency}/${p.unit}] (${mainCat} / ${subCat})`);
  return {
    status: 'success',
    product: {
      ...p,
      brand: 'FitOut V2',
      code: p.skuCode || p.model || '',
      brandLogo: '',
      mainCategory: mainCat,
      subCategory: subCat,
      finishes: resolveItemFinishes({
        brand: 'FitOut V2',
        code: p.skuCode || '',
        model: p.model || '',
        description: p.description || '',
        finishes: p.finishes
      })
    },
    identifiedModel: p.model,
    source: 'fitout-catalog-v2'
  };
}

function buildCatalogHints(rawProducts = []) {
  const subtitleHints = new Map();
  const knownModelSet = new Set();

  for (const p of rawProducts) {
    if (!p?.model || SCRAPED_CHROME_MODELS.test(String(p.model).trim())) continue;
    if (/^(seating|furniture|desks|office chairs|visitor chairs|conference chairs|task chairs|executive chairs|meeting tables|conference tables|tables|discovery)$/i.test(String(p.subCategory || '').trim())) {
      knownModelSet.add(String(p.model).toLowerCase().replace(/[^a-z0-9]/g, ''));
    }
  }

  for (const p of rawProducts) {
    if (!p?.model || !p?.subCategory) continue;
    const mNorm = String(p.model).toLowerCase().replace(/[^a-z0-9]/g, '');
    const sNorm = String(p.subCategory).toLowerCase().replace(/[^a-z0-9]/g, '');
    if (sNorm && mNorm !== sNorm && knownModelSet.has(sNorm)) {
      const m = String(p.model).trim();
      if (!/^(previous|next|colour chart|color chart|csr .+)$/i.test(m) && !subtitleHints.has(sNorm)) {
        subtitleHints.set(sNorm, m);
      }
    }
  }
  return { knownModelSet, subtitleHints };
}

function deriveProductHint(p, subtitleHints) {
  const modelClean = String(p.model || '').replace(/\s*#\d+\s*$/, '').trim();
  const desc = String(p.description || '').replace(/\s+/g, ' ').trim();
  if (desc && desc.length >= 18 && desc.toLowerCase() !== modelClean.toLowerCase()) {
    return desc.length > 55 ? `${desc.slice(0, 52).trim()}...` : desc;
  }
  const mNorm = modelClean.toLowerCase().replace(/[^a-z0-9]/g, '');
  const subHint = subtitleHints?.get(mNorm) || '';
  let fileHint = '';
  if (p.imageUrl && /^https?:/i.test(p.imageUrl)) {
    try {
      const base = new URL(p.imageUrl).pathname.split('/').pop().replace(/\.[a-z0-9]+$/i, '');
      const cleaned = base.replace(/[-_]+/g, ' ').replace(/\b(thumb|ok|scaled|\d+)\b/gi, '').replace(/\s+/g, ' ').trim();
      if (cleaned && cleaned.toLowerCase() !== mNorm && cleaned.length >= 4) {
        fileHint = cleaned;
      }
    } catch { }
  }
  return [subHint, fileHint].filter(Boolean).join('; ');
}

function scoreCatalogMatchPriority(p, boqTokens, fullText) {
  let score = p.verified ? 2 : 0;
  if (/^discovery$/i.test(String(p.subCategory || '').trim())) score -= 12;
  if (/img\.architonic\.com\/img_pro/i.test(String(p.imageUrl || ''))) score -= 12;
  for (const tok of boqTokens) {
    if (fullText.includes(tok)) score += 3;
  }
  return score;
}

function scopeCatalogProductsForQuery(rawProducts = [], enrichedDescription = '') {
  const { knownModelSet, subtitleHints } = buildCatalogHints(rawProducts);
  let products = rawProducts.filter(p => !isScrapedChromeEntry(p, knownModelSet) && !isArchetypeConflict(enrichedDescription, p));

  const validImaged = products.filter(p =>
    p.imageUrl &&
    !isBadOrLogoUrl(p.imageUrl) &&
    !/img\.architonic\.com\/img_pro/i.test(p.imageUrl) &&
    !/^ai-suggested$/i.test(p.source || '') &&
    p.verified !== false
  );
  if (validImaged.length >= 6) {
    products = validImaged;
  }

  const hintOf = (p) => deriveProductHint(p, subtitleHints);
  const fullTextOf = (p) => `${p.model || ''} ${p.mainCategory || ''} ${p.subCategory || ''} ${p.description || ''} ${hintOf(p)}`.toLowerCase();

  const wantArchetype = getArchetypeBucket(enrichedDescription);
  const wantsIndividualChair = /\bchair\b/i.test(enrichedDescription) && !/\b(bench|sofa|couch|loveseat|booth|pod|stool)\b/i.test(enrichedDescription);
  const wantsDeskOrTable = ['desking', 'workstation', 'conferenceTable', 'coffeeTable', 'receptionDesk'].includes(wantArchetype);

  if (wantArchetype === 'seating') {
    let seatingProds = products.filter(p => /\b(chair|seating|stool|armchair|sofa|pouf|bench|seduta|sedie|poltrona)\b/.test(fullTextOf(p)));
    if (wantsIndividualChair) {
      const chairOnly = seatingProds.filter(p => {
        const txt = fullTextOf(p);
        const isLoungeOrBenchOrStool = /\b(sofa|couch|pouf|ottoman|bench|soft seating|collaborative seating|armchairs and sofas|lounge chair|waiting zone|waiting area|bar stool|high stool|low stool|high chair)\b/.test(txt);
        const isTaskTrainingVisitor = /\b(training|nesting|stacking|visitor|conference|task chair|office chair|executive chair|operative|seduta operativa|chair 4 legs|chairs and stools)\b/.test(txt);
        return !isLoungeOrBenchOrStool || (isTaskTrainingVisitor && !/\b(lounge chair|bar stool|bench)\b/.test(txt));
      });
      if (chairOnly.length >= 2) seatingProds = chairOnly;
    }
    if (seatingProds.length >= 2) products = seatingProds;
  } else if (wantsDeskOrTable) {
    const deskingProds = products.filter(p => {
      const txt = fullTextOf(p);
      const isNonDesk = /\b(seating|chair|stool|armchair|sofa|pouf|phone booth|acoustic booth|reception counter|counters)\b/.test(txt);
      const isDesk = /\b(desk|table|workstation|flip-top|folding|conference table|meeting table)\b/.test(txt);
      return isDesk || !isNonDesk;
    });
    if (deskingProds.length >= 2) products = deskingProds;
  }

  // Rank best matching archetype/keyword candidates first so prompt cap keeps the top candidates without bloating LLM latency
  const boqTokens = [...new Set(
    String(enrichedDescription || '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(t => t.length >= 3 && !/^(the|and|for|with|from|qty|unit|nos|mm|cm)$/.test(t))
  )];
  if (products.length > 100 && boqTokens.length > 0) {
    products = [...products]
      .sort((a, b) => scoreCatalogMatchPriority(b, boqTokens, fullTextOf(b)) - scoreCatalogMatchPriority(a, boqTokens, fullTextOf(a)))
      .slice(0, 120);
  }

  return { products, subtitleHints, hintOf };
}

function fuzzyFindModel(products, targetModelName, targetCategory = '') {
  if (!products || !Array.isArray(products) || !targetModelName) return null;

  const { knownModelSet } = buildCatalogHints(products);
  const cleanProducts = products.filter(p => !isScrapedChromeEntry(p, knownModelSet));
  const pool = cleanProducts.length > 0 ? cleanProducts : products;

  const SYNONYMS = {
    'stool': ['chair', 'seat', 'barstool', 'bench'],
    'chair': ['stool', 'seat', 'armchair', 'sidechair'],
    'desk': ['table', 'workstation', 'bench'],
    'table': ['desk', 'workstation', 'bench'],
    'sofa': ['couch', 'bench', 'ottoman', 'pouf'],
    'cabinet': ['cupboard', 'storage', 'wardrobe']
  };

  const normalize = (s) => String(s || '')
    .toLowerCase()
    .replace(/#\d+/g, '')          // strip Architonic IDs
    .replace(/[^a-z0-9]/g, ' ')   // swap special chars for spaces
    .replace(/\s+/g, ' ')         // collapse spaces
    .trim();

  const target = normalize(targetModelName);
  if (!target) return null;

  const GENERIC_SERIES_WORDS = new Set([
    'chair', 'chairs', 'seating', 'stool', 'stools', 'sofa', 'sofas', 'couch', 'armchair', 'armchairs',
    'desk', 'desks', 'table', 'tables', 'meeting', 'conference', 'coffee', 'side', 'lounge',
    'reception', 'counter', 'counters', 'furniture', 'system', 'systems', 'unit', 'units',
    'cabinet', 'cabinets', 'pedestal', 'pedestals', 'credenza', 'pod', 'booth',
    'cantilever', 'visitor', 'executive', 'manager', 'managerial', 'task', 'staff', 'swivel',
    'mesh', 'high', 'low', 'mid', 'back', 'wooden', 'wood', 'plastic', 'leather', 'fabric',
    'modular', 'curved', 'round', 'rectangular', 'boat', 'shaped', 'single', 'two', 'three',
    'seater', 'pax', 'office', 'open', 'area', 'room', 'cafe', 'dining', 'pantry'
  ]);
  const targetTokens = target.split(' ').filter(Boolean);
  // "4 tier" also reads "four tier" so counted features rank the right variant
  const fuseTarget = normalize(expandNumberWords(targetModelName));
  const numberWordTokens = fuseTarget.split(' ').filter(t => t && !targetTokens.includes(t) && !GENERIC_SERIES_WORDS.has(t));
  const coreSeriesTokens = targetTokens.length <= 6
    ? [...targetTokens.filter(t => !GENERIC_SERIES_WORDS.has(t) && (t.length >= 2 || /^[a-z0-9]$/.test(t))), ...new Set(numberWordTokens)]
    : [];

  const isCompatibleBucket = (p) => !isArchetypeConflict(targetCategory ? `${targetModelName} ${targetCategory}` : targetModelName, p);
  const hasCoreSeriesToken = (p) => {
    if (coreSeriesTokens.length === 0) return true;
    const candTokens = normalize(`${p.model || ''} ${p.family || ''}`).split(' ').filter(Boolean);
    const candJoined = candTokens.join(' ');
    const strongTokens = coreSeriesTokens.filter(t => t.length >= 3);
    const checkList = strongTokens.length > 0 ? strongTokens : coreSeriesTokens;
    return checkList.some(tok => candTokens.includes(tok) || (tok.length >= 4 && candJoined.includes(tok)));
  };

  // 1. Exact Match Check (preferring non-Discovery verified entries with compatible functional archetype)
  const isNonDiscovery = (p) => !/^discovery$/i.test(String(p?.subCategory || '').trim());
  const exactCompatibleHits = pool.filter(p => normalize(p.model) === target && isCompatibleBucket(p));
  if (exactCompatibleHits.length > 0) {
    return exactCompatibleHits.find(isNonDiscovery) || exactCompatibleHits[0];
  }
  const exactAny = pool.find(p => normalize(p.model) === target);
  if (exactAny && isCompatibleBucket(exactAny)) return exactAny;

  // Exact match on stripped core series (e.g. "Boom Sofa" -> "Boom #20327564", excluding generic Discovery stubs)
  if (coreSeriesTokens.length > 0) {
    const corePhrase = coreSeriesTokens.join(' ');
    const coreExact = pool.find(p => normalize(p.model) === corePhrase && isCompatibleBucket(p) && isNonDiscovery(p));
    if (coreExact) return coreExact;
  }

  // 2. Fuse.js Implementation
  const options = {
    keys: [
      { name: 'model', weight: 2.0 },
      { name: 'mainCategory', weight: 0.3 },
      { name: 'subCategory', weight: 0.3 },
      { name: 'description', weight: 0.1 }
    ],
    threshold: 0.4, // Strictness: lower is stricter
    includeScore: true,
    ignoreLocation: true,
    findAllMatches: true,
    minMatchCharLength: 2
  };

  const fuse = new Fuse(pool, options);
  let results = fuse.search(fuseTarget);

  // 3. Synonym Expansion (Fallback if no strong match)
  if (results.length === 0 || results[0].score > 0.3) {
    const words = target.split(' ');
    const expandedQuery = words.map(w => {
      const syns = SYNONYMS[w] || [];
      return syns.length ? `${w} ${syns.join(' ')}` : w;
    }).join(' ');

    const synonymResults = fuse.search(expandedQuery);
    if (synonymResults.length > 0) {
      if (results.length === 0 || synonymResults[0].score < results[0].score) {
        results = synonymResults;
      }
    }
  }

  if (results.length === 0) return null;

  const coreOverlapCount = (p) => {
    if (coreSeriesTokens.length === 0) return 0;
    const candTokens = normalize(`${p.model || ''} ${p.family || ''}`).split(' ').filter(Boolean);
    const candJoined = candTokens.join(' ');
    return coreSeriesTokens.filter(tok => candTokens.includes(tok) || (tok.length >= 4 && candJoined.includes(tok))).length;
  };
  const rankFuzzy = (arr) => [...arr].sort((a, b) => {
    const overlapDiff = coreOverlapCount(b.item) - coreOverlapCount(a.item);
    if (overlapDiff !== 0) return overlapDiff;
    const discA = /^discovery$/i.test(String(a.item.subCategory || '').trim()) ? 1 : 0;
    const discB = /^discovery$/i.test(String(b.item.subCategory || '').trim()) ? 1 : 0;
    if (discA !== discB) return discA - discB;
    return a.score - b.score;
  });

  // 4. Category Boosting & Archetype + Core Series Token Safety
  if (targetCategory && targetCategory.length > 2) {
    const cat = targetCategory.toLowerCase().trim();
    const catMatches = rankFuzzy(results.filter(r => {
      const mc = (r.item.mainCategory || '').toLowerCase();
      const sc = (r.item.subCategory || '').toLowerCase();
      return (mc.includes(cat) || sc.includes(cat) || cat.includes(mc) || cat.includes(sc))
        && isCompatibleBucket(r.item)
        && hasCoreSeriesToken(r.item);
    }));
    if (catMatches.length > 0 && catMatches[0].score < 0.5) {
      return catMatches[0].item;
    }
  }

  const compatibleMatches = rankFuzzy(results.filter(r => r.score <= 0.45 && isCompatibleBucket(r.item) && hasCoreSeriesToken(r.item)));
  if (compatibleMatches.length > 0) return compatibleMatches[0].item;

  // 5. Final Threshold Verification (never match wrong series on generic words alone)
  const best = results[0];
  return (best.score <= 0.35 && isCompatibleBucket(best.item) && hasCoreSeriesToken(best.item)) ? best.item : null;
}


app.post('/api/auto-match-ai', async (req, res) => {
  try {
    const {
      description,
      qty,
      unit,
      tier,
      budgetTier,
      availableBrands = [],
      brand,            // single brand legacy param
      provider = 'google',
      providerModel = null,
      scope = 'Furniture', // Default to furniture
      brandCategoryRules = null,
      allowTierFallback = false
    } = req.body;

    const finalTier = normalizeBudgetTier(tier || budgetTier || 'mid');

    // ── SPECIALIZED FITOUT WORKFLOW (3-Tier Supabase / Clean Seed) ──────────
    if (scope?.toLowerCase().includes('fitout')) {
      console.log(`\n🏗️ [Fitout Logic V2] Match: "${(description || '').substring(0, 50)}..." [Tier: ${finalTier}]`);
      try {
        const fitoutRes = await resolveFitoutCatalogMatch(req, description, finalTier, provider, providerModel, { normalizeCategory: false, unitHint: unit || '' });
        if (fitoutRes && fitoutRes.status === 'success' && fitoutRes.product) {
          return res.json({
            status: 'success',
            isFitout: true,
            product: fitoutRes.product,
            source: fitoutRes.source || 'fitout-catalog-v2',
            identifiedModel: fitoutRes.product.model
          });
        }
      } catch (err) {
        console.error('  ❌ [Fitout Logic V2] Database error:', err.message);
      }

      return res.json({
        status: 'no_match',
        isFitout: true,
        message: 'No suitable item found in Fitout database.'
      });
    }

    if (!description) {
      return res.status(400).json({ status: 'error', error_message: 'Missing description' });
    }

    // Build a clean matching description (strip leading [Location]/[Code] tags if substantial spec text follows)
    const effectiveMatchDesc = cleanBracketedTagsFromMatchQuery(description);
    const sizeContext = [qty && `Qty: ${qty}`, unit && `Unit: ${unit}`].filter(Boolean).join(', ');
    const enrichedDescription = sizeContext ? `${effectiveMatchDesc} | ${sizeContext}` : effectiveMatchDesc;

    // ── EARLY CUSTOM FABRICATION INTERCEPT (Bespoke Joinery / Counters / Banquettes) ──
    const allLocalBrands = await brandStorage.getAllBrands();
    const specBrand = detectSpecifiedBrandInText(enrichedDescription, allLocalBrands);
    const hasExplicitBrand = Boolean(specBrand?.brand && !/^(generic|custom|local|unknown|amazon|noon|ikea|fitout)/i.test(specBrand.brand));
    const fabDetect = detectCustomFabrication(enrichedDescription, scope, allLocalBrands);
    if (fabDetect.isCustomFabrication && !hasExplicitBrand) {
      const fabMatches = await searchFabricationHybrid({
        queryText: enrichedDescription,
        tier: finalTier,
        designBuildKind: fabDetect.designBuildKind,
        shape: fabDetect.shape,
        parsedDimsMm: fabDetect.parsedDimsMm,
        qty: parseFloat(qty) || 1,
        unit: unit || 'Nos',
        topK: 2
      });
      if (fabMatches.length > 0) {
        const top = fabMatches[0];
        return res.json({
          status: 'success',
          fulfillmentType: 'custom_fabrication',
          source: 'fabrication-catalog',
          identifiedModel: top.name,
          product: {
            brand: 'Custom Fabrication',
            brandLogo: '',
            model: top.name,
            skuCode: top.sku_code,
            fabricationId: top.id || top.sku_code,
            family: top.category,
            mainCategory: 'Custom Fabrication',
            subCategory: top.category,
            description: `${top.name} — ${top.computedMaterialSpec || top.description_template}`,
            imageUrl: top.image_url ? toProxiedImageUrl(req, top.image_url) : '',
            price: top.computedRate,
            currency: top.computedCurrency || 'OMR',
            priceSource: 'parametric_fabrication',
            designBuildKind: top.design_build_kind || fabDetect.designBuildKind,
            shape: top.shape || fabDetect.shape,
            dimensionsMm: fabDetect.parsedDimsMm?.raw || '',
            materialSpec: top.computedMaterialSpec || '',
            workshopTrade: top.workshop_trade || 'Joinery',
            leadTimeDays: top.lead_time_days || 21,
          }
        });
      }
    }

    // Normalize brand candidates: support both array and single string
    const brandCandidates = Array.isArray(availableBrands)
      ? availableBrands
      : brand
        ? [brand]
        : [];

    if (brandCandidates.length === 0) {
      return res.status(400).json({ status: 'error', error_message: 'No brands provided' });
    }

    console.log(`\n🤖 [AI AutoFill] "${enrichedDescription.substring(0, 70)}" | Tier: ${finalTier} | Brands: ${brandCandidates.join(', ')} | Provider: ${provider}`);

    // ── STRICT TIER ISOLATION (Restored) ───────────────────────────────────
    const strictTierMatches = brandCandidates.filter((name) => {
      const dbEntry = allLocalBrands.find(b => b.name && b.name.toLowerCase().trim() === String(name).toLowerCase().trim());
      if (!dbEntry) return true; // allow explicit requested brand if not yet categorized
      return normalizeBudgetTier(dbEntry.budgetTier || dbEntry.budget_tier) === finalTier;
    });
    const tierIsolatedCandidates = strictTierMatches.length > 0
      ? strictTierMatches
      : (allowTierFallback ? brandCandidates : brandCandidates.slice(0, 3));
    const usedTierFallback = strictTierMatches.length === 0 && brandCandidates.length > 0;


    if (tierIsolatedCandidates.length === 0) {
      return res.json({
        status: 'error',
        error_message: `No brands for tier "${finalTier}" were selected. Please switch to the correct tier tab.`
      });
    }

    console.log(`  ✅ [Tier Filter] Allowed brands (${finalTier}): ${tierIsolatedCandidates.join(', ')}`);
    // ── END TIER ISOLATION ─────────────────────────────────────────────────────

    // ── OPTIMIZED BRAND PROCESSING ──────────────────
    console.log(`\n  ⚡ [Optimization] Running parallel identification for ${tierIsolatedCandidates.length} brands...`);

    // 1. Run Identification (Stage 1) for ALL brands in parallel with Natural Taxonomy awareness
    const identificationPromises = tierIsolatedCandidates.map(async (candidateBrand) => {
      try {
        const dbEntry = allLocalBrands.find(b =>
          b.name.toLowerCase().trim() === candidateBrand.toLowerCase().trim()
        );
        const { products, hintOf } = scopeCatalogProductsForQuery(dbEntry?.products || [], enrichedDescription);

        const knownCategories = [...new Set(products.map(p => p.subCategory || p.mainCategory).filter(c => c && !/^(find out more|whistleblowing|products?)$/i.test(c)))];
        const modelList = products.slice(0, 120).map(p => {
          const catTag = [p.mainCategory, p.subCategory].filter(c => c && !/^(products?|find out more|whistleblowing)$/i.test(c)).join(' / ');
          const baseLabel = catTag ? `${p.model} [${catTag}]` : p.model;
          const hint = hintOf(p);
          return hint ? `${baseLabel} — ${hint}` : baseLabel;
        });
        const budgetTier = dbEntry?.budgetTier || 'mid';

        // Add brandCategoryRules at the end of this line
        const identity = await identifyModel(enrichedDescription, candidateBrand, provider, knownCategories, modelList, budgetTier, providerModel, brandCategoryRules);
        if (identity?.model) {
          identity.model = String(identity.model).replace(/\s*\[[^\]]*\]$/, '').trim();
        }
        return { candidateBrand, identity, knownCategories };
      } catch (err) {
        return { candidateBrand, identity: { status: 'error' }, knownCategories: [] };
      }
    });

    const identificationResults = await Promise.all(identificationPromises);
    const validIdentities = identificationResults.filter(r =>
      r.identity.status === 'success' && r.identity.model && r.identity.model !== 'FAILED'
    );

    if (validIdentities.length === 0) {
      console.warn(`  ℹ️ [AutoFill] No brands matched at Stage 1 for: "${description}"`);
      return res.json({
        status: 'no_match',
        message: `Could not identify a matching product from current candidate brands.`
      });
    }

    // 2. Sequential Processing of Validated Identities (Prioritizing Order)
    for (const { candidateBrand, identity, knownCategories } of validIdentities) {
      const identifiedModel = identity.model.trim();
      const identifiedBrand = identity.brand || candidateBrand;
      const identifiedCategory = identity.mainCategory || '';
      const identifiedSubCategory = identity.subCategory || '';

      console.log(`\n  🎯 [Processing] ${identifiedBrand} → "${identifiedModel}" (Nat. Cat: ${identifiedSubCategory})`);

      // ── STAGE 2: LOCAL DB SEARCH (Zero-Cost Cache) ──
      console.log(`  📂 [Stage 2] Searching verified local DB cache for "${identifiedModel}"...`);
      const brandMatches = allLocalBrands.filter(b =>
        b.name.toLowerCase().trim() === identifiedBrand.toLowerCase().trim()
      );
      const localBrand = brandMatches.find(b => (b.budgetTier || 'mid').toLowerCase() === finalTier.toLowerCase()) || brandMatches[0];

      if (localBrand && localBrand.products?.length > 0) {
        const eligibleStage2 = localBrand.products.filter(p => !isScrapedChromeEntry(p) && !isArchetypeConflict(enrichedDescription, p));
        const dbProduct = fuzzyFindModel(eligibleStage2, identifiedModel, identifiedSubCategory || identifiedCategory);

        if (dbProduct) {
          console.log(`  ✨ [Stage 2] CACHE HIT: "${dbProduct.model}" loaded from local DB.`);
          let cachedImg = dbProduct.imageUrl || (dbProduct.images && dbProduct.images[0]) || '';
          if (cachedImg && !dbProduct.verified && !await verifyImageUrl(cachedImg, dbProduct.websiteUrl || localBrand.websiteUrl || '')) {
            console.warn(`  ⚠️ [Stage 2] Cached unverified image failed live HTTP check: "${cachedImg}". Replacing via live enrichment.`);
            cachedImg = '';
          }

          const liveMerged = await resolveAndMergeLiveProduct({
            req,
            brand: identifiedBrand,
            model: dbProduct.model,
            boqDescription: enrichedDescription,
            directUrl: dbProduct.officialProductUrl || dbProduct.productUrl || dbProduct.websiteUrl || '',
            localBrand,
            categoryHint: dbProduct.mainCategory || identifiedCategory,
            subCategoryHint: dbProduct.subCategory || identifiedSubCategory,
            familyHint: dbProduct.family || '',
            providerModel,
            currentImageUrl: cachedImg,
            currentDescription: dbProduct.description || '',
            currentPrice: dbProduct.price || 0,
            currentCurrency: dbProduct.currency || 'USD',
            persistToCatalog: true,
            requirePrice: false
          });

          return res.json({
            status: 'success',
            product: {
              ...dbProduct,
              brand: identifiedBrand,
              brandLogo: liveMerged.brandLogo || resolveBrandLogo(localBrand),
              imageUrl: liveMerged.imageUrl,
              websiteUrl: liveMerged.websiteUrl,
              productUrl: liveMerged.websiteUrl,
              description: liveMerged.description,
              price: liveMerged.price,
              currency: liveMerged.currency,
              mainCategory: liveMerged.mainCategory,
              subCategory: liveMerged.subCategory,
              family: liveMerged.family
            },
            source: 'local-database',
            identifiedModel: dbProduct.model
          });
        }
        console.log(`  📂 [Stage 2] Miss: No validated local entry for "${identifiedModel}".`);
      }

      // ── STAGE 3: DEEP SEARCH (Web Discovery + Live Official-Site Enricher) ──
      console.log(`  🌐 [Stage 3] Deep Discovery Engine engaged: searching live web for ${identifiedBrand} ${identifiedModel}...`);
      const webResult = await fetchProductDetails(identifiedBrand, identifiedModel, finalTier, provider, providerModel);
      const wp = (webResult.status === 'success' && webResult.product) ? webResult.product : {};

      const liveMerged = await resolveAndMergeLiveProduct({
        req,
        brand: identifiedBrand,
        model: wp.model || identifiedModel,
        boqDescription: enrichedDescription,
        directUrl: (wp.websiteUrl && /^https?:\/\//i.test(wp.websiteUrl)) ? wp.websiteUrl : '',
        localBrand,
        categoryHint: wp.mainCategory || identifiedCategory,
        subCategoryHint: wp.subCategory || identifiedSubCategory,
        familyHint: wp.family || '',
        providerModel,
        currentImageUrl: (wp.imageUrl && wp.imageUrl !== 'FAILED') ? wp.imageUrl : '',
        currentDescription: wp.description || '',
        currentPrice: parseFloat(wp.price) || 0,
        currentCurrency: wp.currency || 'USD',
        persistToCatalog: false,
        requirePrice: false
      });

      if (liveMerged.rawImageUrl || wp.model) {
        const newProduct = {
          ...wp,
          brand: identifiedBrand,
          model: wp.model || identifiedModel,
          family: liveMerged.family,
          mainCategory: liveMerged.mainCategory,
          subCategory: liveMerged.subCategory,
          description: liveMerged.description,
          price: liveMerged.price,
          currency: liveMerged.currency,
          websiteUrl: liveMerged.websiteUrl,
          productUrl: liveMerged.websiteUrl,
          officialProductUrl: liveMerged.websiteUrl,
          imageUrl: liveMerged.rawImageUrl || '',
          verified: Boolean(liveMerged.rawImageUrl),
          lastUpdated: new Date().toISOString(),
          source: 'AI-Discovery-Engine'
        };

        // Only persist newly discovered products to catalog DB if a live verified photo was confirmed
        if (liveMerged.rawImageUrl) {
          try {
            if (localBrand) {
              console.log(`  💾 [Stage 3] Permanently adding "${newProduct.model}" to ${identifiedBrand}...`);
              await brandStorage.addProductToBrand(identifiedBrand, localBrand.budgetTier || finalTier, newProduct);
            } else {
              console.log(`  💾 [Stage 3] Creating NEW brand "${identifiedBrand}" for permanence...`);
              const newBrand = {
                id: Date.now(),
                name: identifiedBrand,
                logo: resolveBrandLogo({ name: identifiedBrand, websiteUrl: newProduct.websiteUrl }, newProduct.websiteUrl),
                budgetTier: finalTier,
                origin: 'AI-Discovery',
                products: [newProduct],
                createdAt: new Date().toISOString()
              };
              await brandStorage.saveBrand(newBrand);
            }
          } catch (saveErr) {
            console.error(`  ⚠️  [Stage 3] Persistence failed:`, saveErr.message);
          }
        }

        const responseProduct = {
          ...newProduct,
          imageUrl: liveMerged.imageUrl || '',
          brandLogo: liveMerged.brandLogo || resolveBrandLogo(localBrand || { name: identifiedBrand, websiteUrl: newProduct.websiteUrl })
        };
        if (responseProduct.images && Array.isArray(responseProduct.images)) {
          responseProduct.images = responseProduct.images.map(img => toProxiedImageUrl(req, img)).filter(Boolean);
        }

        return res.json({
          status: 'success',
          product: responseProduct,
          source: 'ai-discovery-hardened',
          identifiedModel: newProduct.model
        });
      }
      console.warn(`  ❌ [Stage 3] Web fetch failed for ${identifiedBrand}.`);
    }

    // All brands exhausted
    console.warn(`  ℹ️ [AutoFill] No match found across all brands for: "${description}"`);
    return res.json({
      status: 'no_match',
      message: `Could not identify a matching product from current candidate brands.`
    });
  } catch (error) {
    console.error('🔥 [AI Endpoint Error]:', error.message, error.stack);
    res.status(500).json({ status: 'error', error_message: error.message });
  }
});

// High-Speed 3-Tier Multi-Budget Batch Endpoint (Shared Embeddings + Strict Tier Isolation + Single Batched Rerank)
app.post('/api/multi-budget/match-batch', async (req, res) => {
  try {
    const { rows = [], tiers = ['budgetary', 'mid', 'high'], brandsByTier = {}, allowTierFallback = false, providerModel = null } = req.body || {};
    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ status: 'error', error_message: 'Missing rows array' });
    }
    const apiKey = req.headers['x-google-api-key'] || req.headers['x-google-free-key'] || null;
    const out = await matchMultiBudgetBatch({ rows, tiers, brandsByTier, allowTierFallback, providerModel, apiKey });
    res.json(out);
  } catch (error) {
    console.error('🔥 [MultiBudget Batch Error]:', error.message);
    res.status(500).json({ status: 'error', error_message: error.message });
  }
});

// Custom-Made / Fabrication Products Catalog APIs (Supabase Postgres + Storage)
app.get('/api/fabrication-catalog', async (req, res) => {
  try {
    const { q = '', category = '', designBuildKind = '', shape = '' } = req.query || {};
    const items = await listFabricationCatalog({ q, category, designBuildKind, shape });
    res.json({ status: 'success', count: items.length, items });
  } catch (error) {
    res.status(500).json({ status: 'error', error_message: error.message, items: [] });
  }
});

app.post('/api/fabrication-catalog', async (req, res) => {
  try {
    const saved = await createFabricationItem(req.body || {});
    res.json({ status: 'success', item: saved });
  } catch (error) {
    res.status(400).json({ status: 'error', error_message: error.message });
  }
});

app.delete('/api/fabrication-catalog/:id', async (req, res) => {
  try {
    await deleteFabricationItem(req.params.id);
    res.json({ status: 'success' });
  } catch (error) {
    res.status(500).json({ status: 'error', error_message: error.message });
  }
});

/**
 * 🐝 SWARM MATCHING ENDPOINT
 * Handles batch processing of multiple items for a single brand using parallel agents.
 */
app.post('/api/auto-match-swarm', async (req, res) => {
  try {
    const {
      items, // Array of { description, qty, unit, id }
      brand,
      provider = 'google',
      providerModel = null,
      scope = 'Furniture'
    } = req.body;

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ status: 'error', error_message: 'Missing or invalid items array' });
    }

    if (!brand) {
      return res.status(400).json({ status: 'error', error_message: 'Missing brand' });
    }

    console.log(`\n🐝 [Swarm Match] Starting swarm for ${items.length} items | Brand: ${brand} | Provider: ${provider}`);

    // Load brand data for context
    const allLocalBrands = await brandStorage.getAllBrands();
    const dbEntry = allLocalBrands.find(b => b.name.toLowerCase().trim() === brand.toLowerCase().trim());
    const products = dbEntry?.products || [];
    const knownCategories = [...new Set(products.map(p => p.subCategory).filter(Boolean))];
    const modelList = products.map(p => p.model);
    const budgetTier = dbEntry?.budgetTier || 'mid';

    // Call the swarm function from llmUtils
    const swarmResult = await autoMatchSingleBrand(
      items,
      brand,
      {
        provider,
        providerModel,
        tier: budgetTier,
        knownCategories,
        modelList
      }
    );

    if (swarmResult.status !== 'success') {
      throw new Error(swarmResult.error_message || 'Swarm matching failed');
    }

    // Map results back to original items and attach product data if found
    const matches = swarmResult.matches || [];
    const finalResults = items.map(item => {
      const match = matches.find(r => r.id === item.id);
      if (match && match.status === 'success' && match.model) {
        // Find full product data from local DB
        const product = fuzzyFindModel(products, match.model, match.mainCategory || '');
        if (product) {
          return {
            originalId: item.id,
            status: 'success',
            product: {
              ...product,
              brand: brand,
              brandLogo: dbEntry?.logo || '',
              images: (product.images || []).map(img =>
                img && img.startsWith('http') ? toProxiedImageUrl(req, img) : img
              )
            },
            identifiedModel: match.model,
            logic: match.logic
          };
        }
      }
      return { originalId: item.id, status: 'no_match' };
    });

    res.json({ status: 'success', results: finalResults });
  } catch (err) {
    console.error('❌ [Swarm Match] Error:', err);
    res.status(500).json({ status: 'error', error_message: err.message });
  }
});

/**
 * 🐝 MULTI-BRAND SWARM MATCHING ENDPOINT
 * Handles batch processing of multiple items against multiple brands using parallel agents.
 */
app.post('/api/auto-match-multi-swarm', async (req, res) => {
  try {
    const {
      items, // Array of { description, qty, unit, id }
      availableBrands,
      provider = 'google',
      providerModel = null,
      tier = 'mid'
    } = req.body;

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ status: 'error', error_message: 'Missing or invalid items array' });
    }

    if (!availableBrands || !Array.isArray(availableBrands) || availableBrands.length === 0) {
      return res.status(400).json({ status: 'error', error_message: 'No brands provided' });
    }

    console.log(`\n🐝 [Multi-Swarm Match] Starting swarm for ${items.length} items | Brands: ${availableBrands.join(', ')} | Provider: ${provider}`);

    // Call the multi-brand swarm function from llmUtils
    const swarmResult = await autoMatchMultiBrand(
      items,
      availableBrands,
      {
        provider,
        providerModel,
        tier
      }
    );

    if (swarmResult.status !== 'success') {
      throw new Error(swarmResult.error_message || 'Multi-Swarm matching failed');
    }

    // Map results back to original items and attach product data if found
    const allLocalBrands = await brandStorage.getAllBrands();
    const matches = swarmResult.matches || [];

    const finalResults = items.map(item => {
      const match = matches.find(r => r.id === item.id);
      if (match && match.status === 'success' && match.model) {
        const matchedBrandName = match.brand;
        const dbEntry = allLocalBrands.find(b => b.name.toLowerCase().trim() === matchedBrandName.toLowerCase().trim());
        const products = dbEntry?.products || [];
        const product = products.find(p => p.model.toLowerCase() === match.model.toLowerCase());

        if (product) {
          return {
            originalId: item.id,
            status: 'success',
            product: {
              ...product,
              brand: matchedBrandName,
              brandLogo: dbEntry?.logo || '',
              images: (product.images || []).map(img =>
                img && img.startsWith('http') ? toProxiedImageUrl(req, img) : img
              )
            },
            identifiedModel: match.model,
            logic: match.logic
          };
        }
      }
      return { originalId: item.id, status: 'no_match' };
    });

    res.json({ status: 'success', results: finalResults });
  } catch (err) {
    console.error('❌ [Multi-Swarm Match] Error:', err);
    res.status(500).json({ status: 'error', error_message: err.message });
  }
});



// ─────────────────────────────────────────────────────────────────────────────
// AI SEMANTIC MATCH ASSISTANT (Gemini Embeddings Engine)
// ─────────────────────────────────────────────────────────────────────────────
app.post('/api/ai/semantic-match', async (req, res) => {
  try {
    const {
      description,
      brand,
      category = null,
      topK = 3
    } = req.body;

    if (!description || !description.trim()) {
      return res.status(400).json({ status: 'error', error_message: 'Description is required' });
    }

    const clientApiKey = req.headers['x-google-api-key'] || req.headers['x-google-free-key'] || null;

    let targetProducts = [];

    if (brand && brand.trim() && brand.toLowerCase() !== 'all') {
      const allBrands = await brandStorage.getAllBrands();
      const targetBrand = allBrands.find(b => b.name && b.name.toLowerCase().trim() === brand.toLowerCase().trim());
      if (targetBrand) {
        targetProducts = (targetBrand.products || []).map(p => ({
          ...p,
          brand: targetBrand.name,
          brandLogo: targetBrand.logo || ''
        }));
      }
    } else {
      // Search across all brands in the catalog
      const allBrands = await brandStorage.getAllBrands();
      allBrands.forEach(b => {
        if (b.products && Array.isArray(b.products)) {
          targetProducts.push(...b.products.map(p => ({
            ...p,
            brand: b.name,
            brandLogo: b.logo || ''
          })));
        }
      });
    }

    if (targetProducts.length === 0) {
      return res.json({
        status: 'no_match',
        message: `No catalog products available for brand "${brand || 'All'}".`,
        matches: []
      });
    }

    const matches = await findSemanticMatches({
      description,
      brandName: brand || 'Catalog',
      products: targetProducts,
      category,
      topK: Math.min(10, Math.max(1, parseInt(topK) || 3)),
      apiKey: clientApiKey
    });

    const proxyBase = getProxyBase(req);
    const formattedMatches = matches.map(m => ({
      ...m,
      imageUrl: m.imageUrl && m.imageUrl.startsWith('https://') && !m.imageUrl.includes('image-proxy')
        ? `${proxyBase}${encodeURIComponent(m.imageUrl)}`
        : m.imageUrl,
      images: (m.images || []).map(img =>
        img && img.startsWith('https://') && !img.includes('image-proxy')
          ? `${proxyBase}${encodeURIComponent(img)}`
          : img
      )
    }));

    return res.json({
      status: 'success',
      description,
      brand: brand || 'All',
      matches: formattedMatches
    });
  } catch (error) {
    console.error('❌ [API Semantic Match Error]:', error);
    res.status(500).json({ status: 'error', error_message: error.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// VALUE ENGINEERED OFFER — Dedicated AI Matching Endpoint
// Bypasses tier isolation; uses the exact VE prompt spec:
//   Option 0 (prescan)  : Quick global scan of table to discover contract brands & models
//   Option 1 (simple)   : "What is the best Model for [desc] from [brand]?"
//   Option 2 (advanced) : "What is the best Model for [desc] from [category] from [brand]?"
// ─────────────────────────────────────────────────────────────────────────────
const MATERIAL_MAKER_NAMES = /^(camira|kvadrat|gabriel|maharam|designtex|kinnasand|febrik|bute|instyle|sunbrella|romo|rohleder|dedar|rubelli|alcantara|ultrafabrics|spradling|vescom|morbern|panaz|sedus\s+fabrics?|corian|hi-?macs|staron|formica|egger|kronospan|polyrey|abet\s+laminati|arpa|fenix|dekton|silestone|caesarstone|neolith|laminam|cleaf|alvic|xylocleaf|interface|tarkett|forbo|gerflor|desso|milliken)\b/i;
const MATERIAL_HINT = /\b(fabric|textile|upholstery\s+material|leather|vinyl|laminate|veneer|surfac(?:e|ing)|solid\s+surface|worktop\s+material|finish(?:es)?|flooring|carpet|paint|coating)\b/i;
function isMaterialMaker(name = '', categoryHint = '') {
  return MATERIAL_MAKER_NAMES.test(String(name).trim()) || MATERIAL_HINT.test(String(categoryHint || ''));
}

app.post('/api/ve-prescan-brands', async (req, res) => {
  try {
    const { items, providerModel, budgetTier = 'mid' } = req.body;

    if (!items || !Array.isArray(items)) {
      return res.status(400).json({ status: 'error', error_message: 'Items array is required' });
    }

    console.log(`\n🔍 [VE Pre-Scan] Running global document brand discovery across ${items.length} items...`);
    const prescanResult = await vePrescanBrands(items, providerModel);

    const discoveredBrands = prescanResult.brands || [];
    let provisionedCount = 0;

    const allCurrentBrands = await brandStorage.getAllBrands();
    const seenQueued = new Set();
    let queuedCount = 0;

    // Resolve against canonical brands ONLY — NEVER insert 0-product / unverified stub rows directly!
    // Truly new manufacturers are queued durably in Supabase `scrape_jobs` for verified ingestion.
    for (const dBrand of discoveredBrands) {
      const bName = (dBrand.name || '').trim();
      const bNameLower = bName.toLowerCase();

      if (!bName || seenQueued.has(bNameLower) || /^(amazon|noon|desertcart|ubuy|marketplace|ikea|homedepot|fahmy|kr furniture|al jassar|gear4music|attf|assarain|acp|automatic terrazzo|generic|unknown|dealer|trader|supplier|distributor)/i.test(bNameLower)) {
        continue;
      }
      // Makers of covers and surfaces (fabric, leather, laminate, solid surface) are named in a
      // BOQ as finishes of a product; they are not furniture makers to add to the catalogue.
      if (isMaterialMaker(bName, dBrand.categoryHint)) {
        console.log(`  ⏭️ [VE Pre-Scan] "${bName}" is a material maker (${dBrand.categoryHint || 'finish'}); not queued as a furniture brand.`);
        continue;
      }
      seenQueued.add(bNameLower);

      const existingBrand = findBrandInCatalog(bName, allCurrentBrands);
      if (!existingBrand) {
        const canonicalSite = dBrand.websiteUrl || getCanonicalBrandWebsite(bName) || '';
        await enqueueScrapeJob({
          jobType: 'brand_enrich',
          brandName: bName,
          targetUrl: canonicalSite,
          payload: { models: (dBrand.models || []).slice(0, 25), categoryHint: dBrand.categoryHint || 'Furniture', budgetTier }
        });
        queuedCount++;
      } else {
        const verifiedCount = (existingBrand?.products || []).filter(p => p.verified === true && p.imageUrl).length;
        const hasImageGaps = (existingBrand?.products || []).some(p => !p.imageUrl);
        if (verifiedCount < 3 && hasImageGaps) {
          await enqueueScrapeJob({
            jobType: 'brand_enrich',
            brandName: existingBrand.name,
            targetUrl: existingBrand.websiteUrl || getCanonicalBrandWebsite(existingBrand.name) || ''
          });
          queuedCount++;
        }
      }
    }

    res.json({
      status: 'success',
      discoveredBrands,
      provisionedCount: 0,
      queuedEnrichmentCount: queuedCount,
      allBrands: allCurrentBrands
    });
  } catch (error) {
    console.error('❌ [VE Pre-Scan Error]:', error.message);
    res.status(500).json({ status: 'error', error_message: error.message });
  }
});

/**
 * Split glued words for display: "AccessoiresLaterne" -> "Accessoires Laterne",
 * "dala_accessoires" -> "Dala Accessoires". Keeps codes ("LF-001") and
 * all-caps acronyms ("WC") intact.
 */
function cleanModelName(raw) {
  let s = String(raw || '').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(/([a-zäöüß])([A-ZÄÖÜ])/g, '$1 $2');
  s = s.replace(/([A-ZÄÖÜ]{2,})([A-ZÄÖÜ][a-zäöü])/g, '$1 $2');
  return s.replace(/\s+/g, ' ').trim();
}

/**
 * Enrich one catalog brand by name: crawl its official site, verify live
 * products, merge proven ones (deduped + normalized). Shared by the manual
 * endpoint and the automatic prescan hook below.
 * Vercel note: serverless caps at 60s, so on Vercel we check at most 3 pages
 * and skip the Architonic second source (official site only).
 */
async function enrichBrandByName(brandName, maxPages = 6) {
  const ON_VERCEL = process.env.VERCEL === '1';
  const pages = ON_VERCEL ? Math.min(maxPages, 3) : maxPages;
  const brands = await brandStorage.getAllBrands(true);
  const target = brands.find((b) => String(b.name || '').toLowerCase().trim() === String(brandName).toLowerCase().trim());
  if (!target) return { success: false, error: `brand "${brandName}" not in catalog` };
  // Skip expired/dead and already-rich brands
  if (target.discovery?.expired) return { success: false, error: `brand "${brandName}" expired — skipping` };
  const verifiedCount = (target.products || []).filter((p) => p.verified === true && p.imageUrl).length;
  if (verifiedCount >= 3) return { success: true, brand: target.name, skipped: 'already-rich', verified: verifiedCount, added: 0, checked: 0 };
  const prodUrls = (target.products || []).map((p) => p.websiteUrl || p.officialProductUrl || '').filter(Boolean);
  let domain = (() => {
    try { return new URL(target.websiteUrl || target.url || (target.registry?.officialDomain && `https://${target.registry.officialDomain}`) || prodUrls[0] || '').hostname; }
    catch { return target.registry?.officialDomain || ''; }
  })();
  if (!domain) {
    const discoveredOrigin = await discoverOfficialOriginViaWeb(target.name);
    if (discoveredOrigin) {
      try {
        domain = new URL(discoveredOrigin).hostname;
        target.websiteUrl = discoveredOrigin;
        target.logo = target.logo || getCanonicalBrandLogo(target.name, discoveredOrigin);
        await brandStorage.saveBrand(target);
      } catch { /* ignore */ }
    }
  }
  const found = domain
    ? await enrichBrandFromOfficialSite({ domain, brandName: target.name, maxPages: pages })
    : { ok: false, products: [], checked: 0, sitemap: null };
  let pool = [...(found.products || [])];
  let poolSource = found.sitemap || null;
  // Second source: Architonic brand page whenever the official site yields little or has no sitemap.
  if (!ON_VERCEL && pool.length < 2) {
    try {
      console.log(`[BrandEnrich] "${target.name}": official site gave ${pool.length} verified from ${found.checked || 0} checked, trying Architonic...`);
      const archi = await enrichBrandFromArchitonic({ brandName: target.name, maxPages: pages });
      for (const p of (archi.products || [])) {
        if (!pool.some((q) => String(q.model || '').toLowerCase().trim() === String(p.model || '').toLowerCase().trim())) pool.push(p);
      }
      if (!poolSource && archi.brandPageUrl) poolSource = archi.brandPageUrl;
    } catch (e) { console.log(`[BrandEnrich] Architonic fallback missed (${e.message})`); }
  }
  if (!domain && pool.length === 0) return { success: false, error: `brand "${brandName}" has no website or Architonic listing to enrich from` };
  let added = 0;
  let failed = 0;
  for (const p of pool) {
    try {
      const model = cleanModelName(p.model);
      if (!p.imageUrl) continue;
      const ok = await brandStorage.addProductToBrand(target.name, target.budgetTier || target.budget_tier || 'mid', {
        brand: target.name,
        model,
        family: '',
        mainCategory: p.category || 'Furniture',
        subCategory: '',
        description: p.description || model,
        price: parseFloat(p.price) || 0,
        currency: p.currency || 'USD',
        imageUrl: p.imageUrl || '',
        websiteUrl: p.officialProductUrl || target.websiteUrl || target.url || '',
        officialProductUrl: p.officialProductUrl || '',
        source: p.source || 'brand-enrich',
        verified: true,
        lastUpdated: new Date().toISOString()
      });
      if (ok) added++;
      else failed++;
    } catch (e) {
      failed++;
      console.log(`[BrandEnrich] ${target.name}: product "${p.model}" add failed (${e.message})`);
    }
  }

  // Also backfill existing un-imaged stub products (e.g. VE-Prescan-Discovery)
  const stubProducts = (target.products || []).filter(p => p && (!p.imageUrl || !p.description)).slice(0, ON_VERCEL ? 2 : 5);
  for (const stub of stubProducts) {
    try {
      const liveStub = await enrichProductFromLiveWeb({
        brand: target.name,
        model: stub.model,
        description: stub.description || stub.model,
        directUrl: stub.officialProductUrl || stub.websiteUrl || target.websiteUrl || '',
        localBrand: target,
        categoryHint: stub.mainCategory || ''
      });
      if (liveStub.imageUrl || liveStub.description) {
        const ok = await brandStorage.addProductToBrand(target.name, target.budgetTier || target.budget_tier || 'mid', {
          ...stub,
          description: liveStub.description || stub.description || stub.model,
          imageUrl: liveStub.imageUrl || stub.imageUrl || '',
          price: liveStub.price > 0 ? liveStub.price : (stub.price || 0),
          currency: liveStub.currency || stub.currency || 'USD',
          websiteUrl: liveStub.websiteUrl || stub.websiteUrl || '',
          officialProductUrl: liveStub.websiteUrl || stub.officialProductUrl || '',
          verified: Boolean(liveStub.imageUrl || stub.imageUrl),
          source: liveStub.source || stub.source
        });
        if (ok) added++;
      }
    } catch (stubErr) {
      console.warn(`[BrandEnrich] stub backfill failed for "${stub.model}":`, stubErr.message);
    }
  }
  brandStorage.invalidateCache();
  return {
    success: true, brand: target.name, domain,
    checked: (found.checked || 0), verified: pool.length, added, failed,
    sitemap: poolSource, reason: pool.length ? null : (found.reason || null)
  };
}

// Auto-enrich queue: newly provisioned brands get live products in the
// background, one at a time (polite), never blocking the prescan response.
let enrichQueue = Promise.resolve();
function queueBrandEnrich(brandName) {
  enrichQueue = enrichQueue.then(async () => {
    try {
      console.log(`[AutoEnrich] background enrich for "${brandName}"...`);
      const out = await enrichBrandByName(brandName, 5);
      console.log(`[AutoEnrich] "${brandName}":`, out.success
        ? (out.skipped || `checked ${out.checked}, verified ${out.verified}, added ${out.added}`)
        : `skipped (${out.error})`);
    } catch (e) {
      console.warn(`[AutoEnrich] "${brandName}" failed:`, e.message);
    }
    await new Promise((r) => setTimeout(r, 5000)); // breathing room between brands
  });
}

/**
 * POST /api/maker/verify { url, brand?, model? } — live-check a maker page from
 * the spec (never typed into Lens; Lens would keyword-search the URL string).
 * Fetches the page's product facts and confirms the model/brand actually live
 * there. Always 200; { verified:false + reason } on any doubt. Silent helper
 * for the modal's maker card — never blocks matching.
 */
app.post('/api/maker/verify', async (req, res) => {
  try {
    const { url, brand = '', model = '' } = req.body || {};
    if (!url || !String(url).startsWith('http')) return res.json({ success: false, verified: false, reason: 'bad-url' });
    const facts = await fetchProductFacts(String(url));
    if (!facts.ok) return res.json({ success: true, verified: false, reason: facts.reason || 'fetch-fail' });
    const page = `${facts.product?.model || ''} ${facts.product?.brand || ''} ${facts.product?.category || ''}`.toLowerCase();
    const toks = `${model} ${brand}`.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 2);
    const hits = toks.filter((t) => page.includes(t));
    const verified = toks.length > 0 && hits.length > 0;
    return res.json({
      success: true, verified,
      pageModel: facts.product?.model || '', pageBrand: facts.product?.brand || '',
      reason: verified ? null : 'model-not-on-page', via: facts.via || null
    });
  } catch (err) {
    return res.json({ success: false, verified: false, reason: String(err.message || err).slice(0, 80) });
  }
});

/**
 * POST /api/brands/enrich { brandName, maxPages? } — Phase 3 demand-driven enrichment.
 * Takes a quarantined (prescan-discovered) brand, crawls its official site's
 * sitemap for product pages, verifies each via JSON-LD/OG, and merges the
 * proven products into the catalog (model-deduped, taxonomy-normalized).
 * Explicit per-brand call, plus automatic via the prescan hook — never bulk.
 * On Vercel maxPages is clamped to 3 (60s serverless cap).
 */
app.post('/api/brands/enrich', async (req, res) => {
  try {
    const { brandName, maxPages = 6 } = req.body || {};
    if (!brandName || !String(brandName).trim()) {
      return res.status(400).json({ success: false, error: 'brandName required' });
    }
    const out = await enrichBrandByName(brandName, maxPages);
    if (!out.success) return res.status(out.error?.includes('not in catalog') ? 404 : 422).json(out);
    return res.json(out);
  } catch (err) {
    console.error('[BrandEnrich] failed:', err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/ve-route', async (req, res) => {
  try {
    const { items, providerModel } = req.body;

    if (!items || !Array.isArray(items)) {
      return res.status(400).json({ status: 'error', error_message: 'Items array is required' });
    }

    const result = await veRouteCategories(items, providerModel);
    res.json({ status: 'success', categoryMap: result });
  } catch (error) {
    console.error('[VE Route Error]:', error.message);
    res.status(500).json({ status: 'error', error_message: error.message });
  }
});

app.post('/api/ve-match', async (req, res) => {
  try {
    const {
      description,
      qty,
      unit,
      brand,          // Required: selected brand name (or 'Custom Fabrication' / 'Local Vendor')
      category,       // Optional: category label for Option 2 (Categorized)
      providerModel = null,
      imageUrl = null,
      lensCandidates = [],
      respectExplicitBrand = true
    } = req.body;

    if (!description || !description.trim()) {
      return res.status(400).json({ status: 'error', error_message: 'Missing item description' });
    }
    if (!brand || !brand.trim()) {
      return res.status(400).json({ status: 'error', error_message: 'Missing brand name' });
    }

    // Enrich description with qty/unit context (same as auto-match-ai)
    const sizeContext = [qty && `Qty: ${qty}`, unit && `Unit: ${unit}`].filter(Boolean).join(', ');
    const effectiveMatchDesc = cleanBracketedTagsFromMatchQuery(description);
    const enrichedDesc = sizeContext ? `${effectiveMatchDesc} | ${sizeContext}` : effectiveMatchDesc;

    // 🏗️ FITOUT BRAND ISOLATION ROUTING
    if (brand && (brand.toLowerCase().trim() === 'fitout v2' || brand.toLowerCase().includes('fitout'))) {
      console.log(`\n🏗️ [VE Fitout Interceptor] Selected brand is fitout! Routing "${description}" to internal Fitout DB...`);
      try {
        const fitoutRes = await resolveFitoutCatalogMatch(req, enrichedDesc, req.body.tier || req.body.budgetTier || 'mid', 'google', providerModel);
        if (fitoutRes) {
          return res.json({
            ...fitoutRes,
            source: 'local-database'
          });
        }
        console.log(`  ⚠️ [VE Fitout] No match returned by matchFitoutItem. Falling back.`);
      } catch (fitoutErr) {
        console.error('  ❌ [VE Fitout Interceptor Error]:', fitoutErr.message);
      }
    }

    // Load local catalog & auto-detect if a brand or model is ALREADY specified in the BOQ description
    const allLocalBrands = await brandStorage.getAllBrands();
    const detectedSpec = detectSpecifiedBrandInText(enrichedDesc, allLocalBrands);
    const hasExplicitBrandInDesc = Boolean(
      detectedSpec?.brand &&
      !/^(generic|custom|local|unknown|fitout)/i.test(detectedSpec.brand)
    );

    let effectiveBrand = brand.trim();
    let autoDetectedFromDesc = false;
    if (respectExplicitBrand && hasExplicitBrandInDesc) {
      effectiveBrand = detectedSpec.brand;
      autoDetectedFromDesc = true;
      console.log(`  🔎 [VE Explicit Brand Auto-Detect] Description names "${effectiveBrand}"${detectedSpec.model ? ` (${detectedSpec.model})` : ''} — overriding "${brand}"`);
    }

    // 🛠️ CUSTOM FABRICATION / LOCAL VENDOR ROUTING
    const isCustomBrand = /^(custom\s*fabrication|local\s*vendor|local\s*joinery|custom\s*joinery|bespoke)/i.test(effectiveBrand);
    const isCustomCategory = /^(custom|customized)/i.test(String(category || '').trim());
    const fabDetect = detectCustomFabrication(enrichedDesc, req.body.scope || '', allLocalBrands);
    if ((isCustomBrand || (isCustomCategory && !hasExplicitBrandInDesc) || (fabDetect.isCustomFabrication && !hasExplicitBrandInDesc && Boolean(category))) ) {
      try {
        const fabMatches = await searchFabricationHybrid({
          queryText: enrichedDesc,
          tier: req.body.tier || req.body.budgetTier || 'mid',
          designBuildKind: fabDetect.designBuildKind,
          shape: fabDetect.shape,
          parsedDimsMm: fabDetect.parsedDimsMm,
          qty: parseFloat(qty) || 1,
          unit: unit || 'Nos',
          topK: 2
        });
        if (fabMatches.length > 0) {
          const top = fabMatches[0];
          console.log(`  🛠️ [VE Custom Fabrication] Matched "${top.sku_code} - ${top.name}" (${top.computedRate} ${top.computedCurrency})`);
          return res.json({
            status: 'success',
            fulfillmentType: 'custom_fabrication',
            source: 'fabrication-catalog',
            identifiedModel: top.name,
            product: {
              brand: 'Custom Fabrication',
              brandLogo: '',
              model: top.name,
              skuCode: top.sku_code,
              fabricationId: top.id || top.sku_code,
              family: top.category,
              mainCategory: 'Custom Fabrication',
              subCategory: top.category,
              description: `${top.name} — ${top.computedMaterialSpec || top.description_template}`,
              imageUrl: top.image_url ? toProxiedImageUrl(req, top.image_url) : '',
              price: top.computedRate,
              currency: top.computedCurrency || 'OMR',
              priceSource: 'parametric_fabrication',
              designBuildKind: top.design_build_kind || fabDetect.designBuildKind,
              shape: top.shape || fabDetect.shape,
              dimensionsMm: fabDetect.parsedDimsMm?.raw || '',
              materialSpec: top.computedMaterialSpec || '',
              workshopTrade: top.workshop_trade || 'Joinery',
              leadTimeDays: top.lead_time_days || 21,
              finishes: resolveItemFinishes({
                brand: 'Custom Fabrication',
                model: top.name,
                description: top.computedMaterialSpec || enrichedDesc,
                category: top.category
              })
            }
          });
        }
      } catch (fabErr) {
        console.warn(`  ⚠️ [VE Custom Fabrication] Fallback notice: ${fabErr.message}`);
      }
      if (isCustomBrand) {
        // Generic custom item fallback with realistic local vendor record
        return res.json({
          status: 'success',
          fulfillmentType: 'custom_fabrication',
          source: 'local-custom-vendor',
          identifiedModel: effectiveMatchDesc.slice(0, 80),
          product: {
            brand: 'Local Vendor (Custom)',
            brandLogo: '',
            model: effectiveMatchDesc.slice(0, 80),
            mainCategory: 'Custom Fabrication',
            subCategory: 'Bespoke Joinery & Custom Works',
            description: `Custom-fabricated local GCC/Oman workshop specification: ${effectiveMatchDesc}`,
            imageUrl: imageUrl || '',
            price: 0,
            currency: 'OMR'
          }
        });
      }
    }

    // Build catalog hint from local DB (cache-boost — no blocking)
    const localBrand = findBrandInCatalog(effectiveBrand, allLocalBrands, detectedSpec?.model || '')
      || allLocalBrands.find(b => b.name && b.name.toLowerCase().trim() === effectiveBrand.toLowerCase().trim());
    // Only the brand's products of the line's item (its task chairs for a task chair line). A brand
    // with none of that item leaves the AI to name the brand's model via Google Grounded Search below.
    const lineItem = lineItemOf(req.body, effectiveMatchDesc);
    const itemPick = productsForItem(localBrand?.products || [], lineItem.itemType);
    const brandProducts = setsForLine(
      keepIndoor(itemPick.products, effectiveMatchDesc, (p) => `${p.model} ${p.subCategory || ''} ${String(p.description || '').slice(0, 160)} ${p.productUrl || p.officialProductUrl || ''}`),
      effectiveMatchDesc,
      { seats: lineItem.seats },
    );
    const itemNote = itemPick.fit === 'near' ? { itemFit: 'near', matchNote: closestNote(lineItem.itemType) } : (itemPick.fit ? { itemFit: itemPick.fit } : {});
    const modelList = brandProducts.map(p => p.model).filter(Boolean);
    const imageEvidence = imageUrl ? [{ source: 'boq_cell_image', imageUrl }] : [];
    const matchOpts = {
      useSearch: true, // Unified Web-First Google Search Grounding across ALL matching modes (One-Brand & Categorized)
      lensCandidates: Array.isArray(lensCandidates) ? lensCandidates : [],
      officialSite: getCanonicalBrandWebsite(effectiveBrand) || localBrand?.websiteUrl || ''
    };

    let identityResult;
    let llmFallbackMode = false;

    try {
      if (category && category.trim() && !autoDetectedFromDesc) {
        // ── OPTION 2: Categorized Scope ─────────────────────────────
        console.log(`\n🔷 [VE Endpoint] Categorized | Brand: ${effectiveBrand} | Category: ${category}`);
        identityResult = await veMatchAdvanced(enrichedDesc, effectiveBrand, category, modelList, providerModel, imageEvidence, matchOpts);
      } else {
        // ── OPTION 1: Global Brand / Explicit Brand Scope ───────────
        console.log(`\n🔷 [VE Endpoint] Single/Explicit Brand | Brand: ${effectiveBrand}`);
        identityResult = await veMatchSimple(enrichedDesc, effectiveBrand, modelList, providerModel, imageEvidence, matchOpts);
      }
      // If catalog had products but returned NO_CATALOG_MATCH, retry with live Google Grounded Search
      if (identityResult?.status === 'no_match' && modelList.length > 0) {
        console.log(`  🌐 [VE Endpoint] Model not in local cache for "${effectiveBrand}" — retrying with Google Grounded Search...`);
        identityResult = (category && category.trim() && !autoDetectedFromDesc)
          ? await veMatchAdvanced(enrichedDesc, effectiveBrand, category, [], providerModel, imageEvidence, { ...matchOpts, useSearch: true })
          : await veMatchSimple(enrichedDesc, effectiveBrand, [], providerModel, imageEvidence, { ...matchOpts, useSearch: true });
      }
    } catch (veErr) {
      llmFallbackMode = true;
      console.warn(`  ⚡ [VE Endpoint Fallback] LLM unavailable (${veErr.message?.slice(0, 80)}); resolving "${effectiveBrand}" from local Supabase catalog.`);
      identityResult = localBrand && brandProducts.length
        ? { status: 'success', brand: localBrand.name, model: detectedSpec?.model || effectiveMatchDesc, mainCategory: category || '' }
        : null;
    }

    if (!identityResult || identityResult.status !== 'success' || !identityResult.model || /^(no[_\s-]*catalog[_\s-]*match|failed|unknown|none|n\/a)$/i.test(String(identityResult.model).trim())) {
      return res.json({
        status: 'no_match',
        message: llmFallbackMode
          ? `AI temporarily unavailable and "${effectiveBrand}" has no local catalog fallback.`
          : `AI could not identify a model for "${effectiveBrand}"${category ? ` [${category}]` : ''}.`
      });
    }

    const identifiedModel = identityResult.model.trim();
    const identifiedBrand = identityResult.brand || effectiveBrand;
    const identifiedCategory = identityResult.mainCategory || category || '';

    console.log(`  🎯 [VE Endpoint] Identified: ${identifiedBrand} → "${identifiedModel}"${llmFallbackMode ? ' (fallback)' : ''}`);

    // ── STAGE 2: LOCAL DB CACHE LOOKUP (Zero-Cost) ──────────────────────────
    if (localBrand && brandProducts.length > 0) {
      console.log(`  🔍 [VE Stage 2] Searching for "${identifiedModel}" in local cache (Category Hint: ${identifiedCategory})...`);

      let best = fuzzyFindModel(brandProducts, identifiedModel, identifiedCategory);

      // Semantic Embedding Matcher Fallback for missing/generic models
      if (!best && brandProducts.length > 0) {
        console.log(`  🧠 [VE Stage 2 Embeddings] Trying Gemini Semantic Vector match for "${enrichedDesc.slice(0, 60)}" in "${brand}"...`);
        try {
          const semanticResults = await findSemanticMatches({
            description: enrichedDesc,
            brandName: brand,
            products: brandProducts,
            category: identifiedCategory,
            topK: 1,
            apiKey: req.headers['x-google-api-key'] || req.headers['x-google-free-key'] || null
          });
          if (semanticResults && semanticResults.length > 0 && semanticResults[0].confidenceScore >= (llmFallbackMode ? 40 : 50)) {
            best = semanticResults[0];
            console.log(`  ✨ [VE Semantic Vector Hit] "${best.model}" matched with confidence ${best.confidenceScore}%`);
          }
        } catch (embErr) {
          console.warn('  ⚠️ [VE Embedding Match Error]:', embErr.message);
        }
      }

      // Deterministic token overlap fallback if LLM was unavailable
      if (!best && llmFallbackMode) {
        const qToks = enrichedDesc.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length >= 3);
        let bestScore = 0;
        for (const cand of brandProducts) {
          if (!cand?.model || isArchetypeConflict(enrichedDesc, cand)) continue;
          const hay = `${cand.model} ${cand.mainCategory || ''} ${cand.subCategory || ''} ${cand.family || ''} ${cand.description || ''}`.toLowerCase();
          let s = 0;
          for (const tok of qToks) {
            if (hay.includes(tok)) s += (String(cand.model).toLowerCase().includes(tok) ? 6 : 2);
          }
          if (cand.imageUrl) s += 1;
          if (s > bestScore) {
            bestScore = s;
            best = cand;
          }
        }
        if (best) {
          console.log(`  ⚡ [VE Stage 2 Deterministic Fallback] Matched "${best.model}" in "${brand}" (score ${bestScore})`);
        }
      }

      if (best) {
        console.log(`  ✨ [VE Cache Hit] "${best.model}" loaded from local DB.`);
        let cachedImg = best.imageUrl || (best.images && best.images[0]) || '';
        const stage2Urls = (identityResult?.searchSources || []).map(s => s?.url).filter(Boolean);
        const liveMerged = await resolveAndMergeLiveProduct({
          req,
          brand: identifiedBrand,
          model: best.model,
          boqDescription: enrichedDesc,
          directUrl: best.officialProductUrl || best.productUrl || best.websiteUrl || '',
          candidateUrls: stage2Urls,
          localBrand,
          categoryHint: best.mainCategory || identifiedCategory,
          subCategoryHint: best.subCategory || '',
          familyHint: best.family || '',
          providerModel,
          currentImageUrl: cachedImg,
          currentDescription: best.description || '',
          currentPrice: best.price || 0,
          currentCurrency: best.currency || 'USD',
          persistToCatalog: true,
          requirePrice: false
        });
        return res.json({
          status: 'success',
          product: {
            ...best,
            brand: identifiedBrand,
            brandLogo: liveMerged.brandLogo || resolveBrandLogo(localBrand || { name: identifiedBrand }),
            imageUrl: liveMerged.imageUrl || (cachedImg ? toProxiedImageUrl(req, cachedImg) : ''),
            websiteUrl: liveMerged.websiteUrl || best.websiteUrl || best.productUrl || '',
            productUrl: liveMerged.websiteUrl || best.productUrl || best.websiteUrl || '',
            description: liveMerged.description || best.description || '',
            price: liveMerged.price || best.price || 0,
            currency: liveMerged.currency || best.currency || 'USD',
            mainCategory: liveMerged.mainCategory || best.mainCategory || identifiedCategory,
            subCategory: liveMerged.subCategory || best.subCategory || '',
            family: liveMerged.family || best.family || '',
            modelGlbUrl: resolveProductGlbUrl({ ...best, itemType: lineItem.itemType, itemShape: lineItem.shape }).modelGlbUrl || undefined,
            finishes: resolveItemFinishes({
              brand: identifiedBrand,
              model: best.model,
              description: liveMerged.description || best.description || enrichedDesc,
              category: liveMerged.mainCategory || best.mainCategory || identifiedCategory,
              finishes: best.finishes
            })
          },
          source: 'local-database',
          identifiedModel: best.model || identifiedModel,
          ...itemNote
        });
      }
      if (llmFallbackMode) {
        return res.json({
          status: 'no_match',
          message: `No compatible item found in "${effectiveBrand}" during LLM fallback.`
        });
      }
      console.log(`  📂 [VE Stage 2] Miss: No local entry for "${identifiedModel}".`);
    }

    // ── STAGE 3: WEB DISCOVERY (Google Grounded Search + Live Official-Site Enricher) ──
    console.log(`  🌐 [VE Stage 3] Fetching live grounded details for ${identifiedBrand} ${identifiedModel}...`);
    const detailResult = await veGetProductDetails(identifiedBrand, identifiedModel, providerModel, '', identifiedCategory, imageEvidence);
    const wp = (detailResult.status === 'success' && detailResult.product) ? detailResult.product : {};

    const stage3GroundedUrls = Array.from(new Set([
      identityResult?.websiteUrl && /^https?:\/\//i.test(identityResult.websiteUrl) ? identityResult.websiteUrl : '',
      ...((identityResult?.searchSources || []).map(s => s?.url).filter(Boolean)),
      ...((wp?.searchSources || []).map(s => s?.url).filter(Boolean))
    ].filter(u => u && /^https?:\/\//i.test(u))));

    const liveMerged = await resolveAndMergeLiveProduct({
      req,
      brand: identifiedBrand,
      model: wp.model || identifiedModel,
      boqDescription: enrichedDesc,
      directUrl: (wp.websiteUrl && /^https?:\/\//i.test(wp.websiteUrl)) ? wp.websiteUrl : (stage3GroundedUrls[0] || ''),
      candidateUrls: stage3GroundedUrls,
      localBrand,
      categoryHint: wp.mainCategory || identifiedCategory,
      subCategoryHint: wp.subCategory || '',
      familyHint: wp.family || '',
      providerModel,
      currentImageUrl: (wp.imageUrl && !isBadOrLogoUrl(wp.imageUrl)) ? wp.imageUrl : '',
      currentDescription: wp.description || '',
      currentPrice: parseFloat(wp.price) || 0,
      currentCurrency: wp.currency || 'USD',
      persistToCatalog: false,
      requirePrice: false
    });

    if (liveMerged.rawImageUrl || wp.model || identifiedModel) {
      const normStage3Cat = normalizeCatalogCategory({
        model: liveMerged.model || wp.model || identifiedModel,
        mainCategory: liveMerged.mainCategory || identifiedCategory || 'Furniture',
        subCategory: liveMerged.subCategory || wp.subCategory || '',
        family: liveMerged.family || wp.family || '',
        description: liveMerged.description || wp.description || enrichedDesc
      });
      const newProduct = {
        ...wp,
        brand: identifiedBrand,
        model: liveMerged.model || wp.model || identifiedModel,
        family: liveMerged.family || wp.family || '',
        mainCategory: normStage3Cat.mainCategory,
        subCategory: normStage3Cat.subCategory,
        category: normStage3Cat.mainCategory,
        normalization: { category: normStage3Cat.mainCategory, subCategory: normStage3Cat.subCategory },
        description: liveMerged.description || wp.description || identityResult.logic || '',
        price: liveMerged.price || parseFloat(wp.price) || 0,
        currency: liveMerged.currency || wp.currency || 'USD',
        websiteUrl: liveMerged.websiteUrl || wp.websiteUrl || stage3GroundedUrls[0] || '',
        productUrl: liveMerged.websiteUrl || wp.websiteUrl || stage3GroundedUrls[0] || '',
        officialProductUrl: liveMerged.websiteUrl || wp.websiteUrl || stage3GroundedUrls[0] || '',
        imageUrl: liveMerged.rawImageUrl || '',
        verified: Boolean(liveMerged.rawImageUrl),
        officialRefreshedAt: new Date().toISOString(),
        lastUpdated: new Date().toISOString(),
        source: 'VE-WebFirst-Discovery'
      };

      // Only persist to catalog DB if a verified live photo was confirmed
      if (liveMerged.rawImageUrl) {
        try {
          if (localBrand) {
            await brandStorage.addProductToBrand(identifiedBrand, localBrand.budgetTier || 'mid', newProduct);
          } else {
            await brandStorage.saveBrand({
              id: Date.now(),
              name: identifiedBrand,
              logo: resolveBrandLogo({ name: identifiedBrand, websiteUrl: newProduct.websiteUrl }, newProduct.websiteUrl),
              budgetTier: 'mid',
              origin: 'VE-Discovery',
              products: [newProduct],
              createdAt: new Date().toISOString()
            });
          }
        } catch (saveErr) {
          console.warn(`  ⚠️  [VE Stage 3] Persistence failed (non-fatal):`, saveErr.message);
        }
      }

      return res.json({
        status: 'success',
        product: {
          ...newProduct,
          imageUrl: liveMerged.imageUrl || (imageUrl || ''),
          brandLogo: liveMerged.brandLogo || resolveBrandLogo(localBrand || { name: identifiedBrand, websiteUrl: newProduct.websiteUrl }, newProduct.websiteUrl),
          modelGlbUrl: resolveProductGlbUrl({ ...newProduct, itemType: lineItem.itemType, itemShape: lineItem.shape }).modelGlbUrl || undefined,
          finishes: resolveItemFinishes({
            brand: identifiedBrand,
            model: newProduct.model,
            description: newProduct.description || enrichedDesc,
            category: newProduct.mainCategory,
            finishes: wp.finishes
          })
        },
        source: liveMerged.rawImageUrl ? 've-ai-discovery' : 've-identity-only',
        identifiedModel: newProduct.model,
        ...itemNote
      });
    }

  } catch (error) {
    console.error('🔥 [VE Endpoint Error]:', error.message, error.stack);
    res.status(500).json({ status: 'error', error_message: error.message });
  }
});

/**
 * Resolves identified brands to their canonical existing name to prevent duplicate brand files,
 * model-to-brand hallucinations (e.g. "Nova Wood" -> "Narbutas"), and minor spelling variants.
 */
function resolveCanonicalBrand(identifiedBrand, identifiedModel, allLocalBrands) {
  if (!identifiedBrand) return { brand: 'Generic', brandObj: null, isNew: false };

  const idBrandLower = identifiedBrand.toLowerCase().trim();
  const idModelLower = (identifiedModel || '').toLowerCase().trim();

  // Reject known model words and non-brand keywords from ever being recognized as brand
  if (NON_BRAND_MODEL_WORDS.has(idBrandLower) || NON_BRAND_MODEL_WORDS.has(idModelLower)) {
    return { brand: 'Generic', brandObj: null, isNew: false };
  }

  // 1-3. Dynamic canonical, alias, origin-stripped & catalog quality lookup (shared helper)
  const catalogMatch = findBrandInCatalog(identifiedBrand, allLocalBrands, identifiedModel);
  if (catalogMatch) {
    if (catalogMatch.name.toLowerCase().trim() !== idBrandLower) {
      console.log(`🎯 [VE Brand Resolver] Mapped "${identifiedBrand}" to catalog "${catalogMatch.name}".`);
    }
    return { brand: catalogMatch.name, brandObj: catalogMatch, isNew: false };
  }

  const aliasCanonical = BRAND_ALIASES[idBrandLower] || null;
  if (aliasCanonical) {
    return { brand: aliasCanonical, brandObj: null, isNew: true };
  }

  // 3. Genuine contract manufacturer check
  if (isGenuineContractBrand(identifiedBrand, allLocalBrands)) {
    const canonicalNew = BRAND_ALIASES[idBrandLower] || (identifiedBrand.charAt(0).toUpperCase() + identifiedBrand.slice(1));
    return { brand: canonicalNew, brandObj: null, isNew: true };
  }

  // 4. Reverse Lookup: check if the identified brand is actually a model name inside an existing brand!
  const genericWords = ['desk', 'chair', 'table', 'sofa', 'stool', 'light', 'wood', 'glass', 'metal'];
  if (idBrandLower.length >= 4 && !genericWords.includes(idBrandLower)) {
    for (const b of allLocalBrands) {
      if (b.products && Array.isArray(b.products)) {
        const modelMatch = b.products.some(p => {
          const pModelLower = (p.model || '').toLowerCase().trim();
          return pModelLower.startsWith(idBrandLower) || pModelLower.includes(idBrandLower);
        });
        if (modelMatch) {
          console.log(`🎯 [VE Brand Resolver] Prevented brand creation! Resolved model-as-brand "${identifiedBrand}" to parent brand "${b.name}".`);
          return { brand: b.name, brandObj: b, isNew: false };
        }
      }
    }
  }

  return { brand: 'Generic', brandObj: null, isNew: false };
}

// ─────────────────────────────────────────────────────────────────────────────
// VALUE ENGINEERED OFFER — Dedicated Auto-Detect API Endpoints
// ─────────────────────────────────────────────────────────────────────────────

function getProxyBase(req) {
  const forwardedProto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const host = req?.get?.('host') || req?.headers?.host || '';
  const isLocalHost = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host);
  const proto = forwardedProto === 'https'
    ? 'https'
    : ((process.env.VERCEL === '1' || (!isLocalHost && host)) ? 'https' : (req?.protocol || 'http'));
  return host ? `${proto}://${host}/api/image-proxy?url=` : '/api/image-proxy?url=';
}

function toProxiedImageUrl(req, url) {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (trimmed.includes('/api/image-proxy')) {
    const qIdx = trimmed.indexOf('/api/image-proxy');
    const host = req?.get?.('host') || req?.headers?.host || '';
    const base = getProxyBase(req).replace(/\/api\/image-proxy\?url=$/, '');
    return host ? `${base}${trimmed.slice(qIdx)}` : trimmed.slice(qIdx);
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return `${getProxyBase(req)}${encodeURIComponent(trimmed)}`;
  }
  return trimmed;
}

function isBadOrLogoUrl(url) {
  if (!url || typeof url !== 'string') return true;
  return !url.startsWith('http')
    || url.includes('localhost')
    || isBadOrOffDomainImageUrl(url)
    || /data:image\/svg|amazon_logo/i.test(url);
}

function decodeHtmlEntities(str = '') {
  return String(str || '')
    .replace(/&amp;(?=[A-Z0-9])|&amp;|&amp(?=[^a-z;]|$)/gi, ' & ')
    .replace(/&#38;/g, '&')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#8211;|&ndash;/gi, '–')
    .replace(/&#8212;|&mdash;/gi, '—')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

const LIVE_WEB_ENRICH_CACHE = new Map();
const LIVE_WEB_ENRICH_INFLIGHT = new Map();

async function resolveAndMergeLiveProduct({
  req,
  brand,
  model,
  boqDescription,
  directUrl = '',
  candidateUrls = [],
  localBrand = null,
  categoryHint = '',
  subCategoryHint = '',
  familyHint = '',
  providerModel = null,
  currentImageUrl = '',
  currentDescription = '',
  currentPrice = 0,
  currentCurrency = 'USD',
  fallbackBoqImageUrl = '',
  persistToCatalog = false,
  requirePrice = true,
  skipLlm = false,
  preferOfficialRefresh = false,
  currentImageVerified = false
}) {
  const cleanModelLower = String(model || '').replace(/\s*#\d+\s*$/, '').trim().toLowerCase();
  const currentAligned = isProductIdentityAligned(model, '', currentDescription, currentImageUrl || directUrl);
  const safeCurrentDesc = (currentAligned && !isGarbageProductDesc(currentDescription)) ? currentDescription : '';
  let safeCurrentImg = currentAligned ? currentImageUrl : '';
  const safeDirectUrl = currentAligned ? directUrl : '';

  // Never blindly trust unverified LLM/DB image URLs (e.g. hallucinated 404 wp-content paths or soft-404s)
  let hadDeadInputImg = false;
  if (safeCurrentImg && !isBadOrLogoUrl(safeCurrentImg) && !currentImageVerified) {
    const imgAlive = await Promise.race([
      verifyImageUrl(safeCurrentImg, safeDirectUrl),
      new Promise(r => setTimeout(() => r(false), 2600))
    ]);
    if (!imgAlive) {
      console.warn(`  🛡️ [Image Guard] Discarded dead/unverified image URL for "${brand} ${model}": ${safeCurrentImg.slice(0, 95)}`);
      safeCurrentImg = '';
      hadDeadInputImg = true;
    }
  }

  const trimDesc = String(safeCurrentDesc || '').trim();
  const needsDesc = !trimDesc
    || trimDesc.startsWith('Specified Manufacturer:')
    || trimDesc.length < 25
    || trimDesc.toLowerCase() === cleanModelLower;
  const needsImg = isBadOrLogoUrl(safeCurrentImg);
  const catalogProducts = Array.isArray(localBrand?.products) ? localBrand.products : [];
  const pricedCount = catalogProducts.filter(p => parseFloat(p?.price) > 0).length;
  const catalogIsPriced = pricedCount >= 2 || (pricedCount >= 1 && catalogProducts.length <= 10);
  const expectsRetailPrice = requirePrice || catalogIsPriced || isMarketplaceUrl(safeDirectUrl);
  const needsPrice = expectsRetailPrice && !(parseFloat(currentPrice) > 0);
  const needsUrl = !safeDirectUrl || isMarketplaceUrl(safeDirectUrl);

  let live = null;
  if (needsDesc || needsImg || needsPrice || needsUrl || preferOfficialRefresh) {
    const liveKey = `${String(brand || '').toLowerCase().trim()}::${String(model || '').replace(/\s*#\d+\s*$/, '').toLowerCase().trim()}::${preferOfficialRefresh ? 'official' : String(providerModel || '')}`;
    const cachedLive = LIVE_WEB_ENRICH_CACHE.get(liveKey);
    if (cachedLive && (Date.now() - cachedLive.ts) < 15 * 60 * 1000) {
      live = cachedLive.data;
    } else if (LIVE_WEB_ENRICH_INFLIGHT.has(liveKey)) {
      live = await LIVE_WEB_ENRICH_INFLIGHT.get(liveKey).catch(() => null);
    } else {
      // When refreshing an older Architonic entry from the brand's official website, don't pin directUrl to architonic.com
      const enrichDirectUrl = (preferOfficialRefresh && /architonic\.com/i.test(safeDirectUrl)) ? '' : safeDirectUrl;
      const p = enrichProductFromLiveWeb({
        brand,
        model,
        description: boqDescription,
        directUrl: enrichDirectUrl,
        candidateUrls,
        localBrand,
        categoryHint,
        providerModel,
        skipLlm
      }).then(resLive => {
        if (resLive) {
          const liveAligned = isProductIdentityAligned(model, resLive.model, resLive.description, resLive.imageUrl || resLive.websiteUrl);
          const screenMismatch = hasScreenSizeConflict(boqDescription, `${resLive.model || ''} ${resLive.description || ''} ${resLive.websiteUrl || ''}`);
          const isCatHubDesc = /^Explore\s+[A-Z0-9\s&]+\s+(?:storage|seating|desk|table|furniture)\s+solutions\s+to\s+create/i.test(String(resLive.description || '').trim());
          // Never let a live official-site refresh downgrade a Bed Set into a bare Mattress, or a Meeting Table into a Coffee/High Table!
          const bedSetToBareMattress = /\b(bed\s*set|divan|bed\s*frame|(?:single|double|queen|king)\s*bed)\b/i.test(String(model || ''))
            && /\bmattress\b/i.test(String(resLive.model || ''))
            && !/\b(bed\s*set|divan|bed)\b/i.test(String(resLive.model || ''));
          const meetingToCoffeeOrHigh = /\b(meeting|conference|boardroom)\b/i.test(String(model || ''))
            && /\b(coffee|occasional|low|high|bar)\s*tables?\b/i.test(String(resLive.model || ''));
          if (!liveAligned || screenMismatch || isCatHubDesc || bedSetToBareMattress || meetingToCoffeeOrHigh || isGarbageProductDesc(resLive.description)) {
            console.warn(`  🛡️ [Identity Guard] Rejected mismatched live enrichment "${resLive.model || 'unknown'}" for requested "${brand} ${model}"${screenMismatch ? ' (screen-size conflict)' : ''}${bedSetToBareMattress ? ' (bed-set->mattress downgrade)' : ''}${meetingToCoffeeOrHigh ? ' (meeting->coffee/high table)' : ''}${isCatHubDesc ? ' (category landing page)' : ''}.`);
            return null;
          }
          if (resLive.description || resLive.imageUrl) {
            if (LIVE_WEB_ENRICH_CACHE.size >= 400) {
              LIVE_WEB_ENRICH_CACHE.delete(LIVE_WEB_ENRICH_CACHE.keys().next().value);
            }
            LIVE_WEB_ENRICH_CACHE.set(liveKey, { data: resLive, ts: Date.now() });
          }
        }
        return resLive;
      }).catch(e => {
        console.warn(`  ⚠️ [Live Web Enricher] Warning for "${brand} ${model}":`, e.message);
        return null;
      }).finally(() => {
        LIVE_WEB_ENRICH_INFLIGHT.delete(liveKey);
      });
      LIVE_WEB_ENRICH_INFLIGHT.set(liveKey, p);
      live = await p;
    }
  }

  const liveIsOfficialNonArchi = Boolean(
    live?.websiteUrl
    && !/architonic\.com/i.test(live.websiteUrl)
    && !isMarketplaceUrl(live.websiteUrl)
    && live?.imageUrl
    && !isBadOrLogoUrl(live.imageUrl)
  );

  let resolvedDesc = safeCurrentDesc;
  if (live?.description && live.description.trim().length >= 25 && (needsDesc || (preferOfficialRefresh && liveIsOfficialNonArchi) || !safeCurrentDesc)) {
    const titlePrefix = live.model && !live.description.toLowerCase().includes(live.model.toLowerCase()) ? `${live.model} — ` : '';
    resolvedDesc = `${titlePrefix}${live.description}`;
  } else if (needsDesc) {
    const sourceText = (safeCurrentDesc && !safeCurrentDesc.startsWith('Specified Manufacturer:')) ? safeCurrentDesc : boqDescription;
    resolvedDesc = cleanTechnicalDescription(sourceText, brand, model);
  } else {
    resolvedDesc = cleanTechnicalDescription(safeCurrentDesc, brand, model);
  }

  let rawImg = (preferOfficialRefresh && liveIsOfficialNonArchi)
    ? live.imageUrl
    : (!needsImg ? safeCurrentImg : (live?.imageUrl || fallbackBoqImageUrl || ''));
  if (isBadOrLogoUrl(rawImg)) {
    rawImg = (!needsImg ? safeCurrentImg : fallbackBoqImageUrl) || '';
  }

  const resolvedPrice = (live?.price > 0) ? live.price : (parseFloat(currentPrice) || 0);
  const resolvedCurrency = (live?.price > 0 && live.currency) ? live.currency : (currentCurrency || 'USD');
  const cleanDirect = (safeDirectUrl && !isMarketplaceUrl(safeDirectUrl)) ? safeDirectUrl : '';
  const cleanLiveUrl = (live?.websiteUrl && !isMarketplaceUrl(live.websiteUrl)) ? live.websiteUrl : '';
  const resolvedUrl = (preferOfficialRefresh && liveIsOfficialNonArchi)
    ? cleanLiveUrl
    : ((cleanLiveUrl && cleanLiveUrl.length > cleanDirect.length)
      ? cleanLiveUrl
      : (cleanDirect || cleanLiveUrl || getCanonicalBrandWebsite(brand) || ''));
  const resolvedFamily = (live?.model && live.model.toLowerCase() !== String(model || '').toLowerCase())
    ? live.model
    : (familyHint || String(model || '').split(/[\s\-_]/)[0] || 'Collection');

  const catNormRaw = classifyContractCategory(
    categoryHint || live?.mainCategory,
    subCategoryHint || live?.subCategory,
    live?.model || model,
    resolvedDesc || boqDescription
  );
  const catNorm = normalizeCatalogCategory({
    model: live?.model || model,
    mainCategory: catNormRaw.mainCategory,
    subCategory: catNormRaw.subCategory,
    family: resolvedFamily,
    description: resolvedDesc || boqDescription
  });

  const liveSourceStr = String(live?.source || '');
  // The model's own admission that it could not open the page ("UNVERIFIED: I could not browse
  // the page...") is not a scrape: never shown as verified, never saved to the catalogue.
  const admitsUnverified = /\bunverified\b|could\s+not\s+(?:browse|open|access|verify)|unable\s+to\s+(?:browse|access|verify)|not\s+verified/i.test(`${live?.description || ''} ${resolvedDesc || ''}`.slice(0, 600));
  const hasRealLiveScrape = Boolean(
    !admitsUnverified
    && liveSourceStr
    && /(jsonld:|og:|official-site|architonic|web-scrape|grounded)/i.test(liveSourceStr)
    && resolvedUrl
    && !isMarketplaceUrl(resolvedUrl)
    && (rawImg || (live?.description && live.description.length >= 25) || (live?.model && live.websiteUrl && live.websiteUrl.split('/').length >= 4))
  );
  const effectiveModelName = (live?.model && live.model.length >= 2 && live.model.toLowerCase() !== String(brand || '').toLowerCase())
    ? live.model
    : model;

  let persistedBrandObj = localBrand || null;
  if (persistToCatalog && !admitsUnverified && brand && !/^(generic|unknown|local|custom)$/i.test(String(brand).trim()) && !isMarketplaceUrl(resolvedUrl) && (hasRealLiveScrape || (localBrand && rawImg && live?.description))) {
    try {
      let officialOrigin = '';
      try { officialOrigin = new URL(resolvedUrl).origin; } catch { /* ignore */ }
      // Mirror verified external photo once into Supabase Storage `product-images` bucket
      const mirroredStorageUrl = rawImg
        ? await mirrorImageToSupabaseStorage(rawImg, brand, effectiveModelName || model)
        : '';
      const finalStoredImg = mirroredStorageUrl || rawImg;
      const productPayload = {
        brand,
        model: effectiveModelName || model,
        sourceModel: model,
        family: resolvedFamily,
        mainCategory: catNorm.mainCategory,
        subCategory: catNorm.subCategory,
        description: resolvedDesc,
        imageUrl: finalStoredImg,
        sourceImageUrl: rawImg,
        websiteUrl: resolvedUrl,
        productUrl: resolvedUrl,
        officialProductUrl: resolvedUrl,
        price: resolvedPrice,
        currency: resolvedCurrency,
        verified: Boolean(finalStoredImg || hasRealLiveScrape),
        ...(liveIsOfficialNonArchi ? { officialRefreshedAt: new Date().toISOString(), forceOfficialRefresh: true } : {}),
        ...(hadDeadInputImg && finalStoredImg ? { forceImageUpgrade: true } : {}),
        source: liveSourceStr || 'AI-Specialist-Discovery'
      };

      if (!localBrand) {
        const brandLogoUrl = resolveBrandLogo({ name: brand, websiteUrl: officialOrigin || resolvedUrl }, resolvedUrl);
        const newBrandRecord = {
          id: Date.now() + Math.floor(Math.random() * 10000),
          name: brand,
          logo: brandLogoUrl,
          websiteUrl: officialOrigin || resolvedUrl,
          budgetTier: 'mid',
          origin: 'VE-Live-Scrape-Discovery',
          gatewayVersion: 1,
          registry: {
            name: brand,
            officialDomain: (() => { try { return new URL(officialOrigin || resolvedUrl).hostname; } catch { return ''; } })(),
            budgetTier: 'mid',
            origin: 'VE-Live-Scrape-Discovery'
          },
          discovery: { discoveredAt: new Date().toISOString(), ttlDays: 90, verified: true, quarantine: false },
          products: [productPayload],
          createdAt: new Date().toISOString()
        };
        await brandStorage.saveBrand(newBrandRecord);
        persistedBrandObj = newBrandRecord;
        console.log(`💎 [Live Web Enricher] Auto-created NEW brand "${brand}" (${officialOrigin || resolvedUrl}) & saved scraped model "${productPayload.model}" to Product DB!`);
        enqueueScrapeJob({ jobType: 'brand_enrich', brandName: brand, targetUrl: officialOrigin || resolvedUrl }).catch(() => { });
      } else {
        await brandStorage.addProductToBrand(brand, localBrand.budgetTier || 'mid', productPayload);
        console.log(`💎 [Live Web Enricher] Saved/upgraded scraped model "${productPayload.model}" under "${brand}" in Product DB!`);
      }
    } catch (persistErr) {
      console.warn(`  ⚠️ [Live Web Enricher] Catalog upgrade failed (non-fatal):`, persistErr.message);
    }
  }

  return {
    model: decodeHtmlEntities(effectiveModelName),
    description: decodeHtmlEntities(resolvedDesc),
    imageUrl: toProxiedImageUrl(req, rawImg),
    rawImageUrl: rawImg,
    modelGlbUrl: live?.modelGlbUrl || '',
    price: resolvedPrice,
    currency: resolvedCurrency,
    websiteUrl: resolvedUrl,
    family: resolvedFamily,
    mainCategory: catNorm.mainCategory,
    subCategory: catNorm.subCategory,
    brandLogo: resolveBrandLogo(persistedBrandObj || { name: brand, websiteUrl: resolvedUrl }, resolvedUrl),
    liveSource: liveSourceStr,
    verifiedLiveScrape: hasRealLiveScrape,
    persistedBrandObj
  };
}

const VE_AUTO_RESULT_CACHE = new Map();
const VE_AUTO_INFLIGHT = new Map();
const VE_AUTO_CACHE_TTL_MS = 15 * 60 * 1000;

async function gatherLensVisualEvidence({ imageUrl = '', imageAssets = [], clientLensCandidates = [], allLocalBrands = [] } = {}) {
  const LENS_NOISE_RE = /(pinterest|amazon\.|ebay\.|alibaba|aliexpress|etsy|temu|wayfair|reddit|youtube|instagram|facebook|tiktok|made-in-china)/i;
  const normalizeList = (raw = []) => raw
    .filter(c => c && c.url && /^https?:\/\//i.test(c.url) && !LENS_NOISE_RE.test(c.url))
    .map(c => {
      const domainBrand = cleanDomainToBrand(c.url);
      const matchedCat = domainBrand ? findBrandInCatalog(domainBrand.name, allLocalBrands) : null;
      return {
        title: String(c.title || '').trim(),
        url: String(c.url).trim(),
        domain: String(c.domain || c.source || (() => { try { return new URL(c.url).hostname.replace(/^www\./, ''); } catch { return ''; } })()),
        imageUrl: c.imageUrl || null,
        brandHint: matchedCat?.name || domainBrand?.name || c.brandHint || ''
      };
    })
    .slice(0, 6);

  if (Array.isArray(clientLensCandidates) && clientLensCandidates.length > 0) {
    return normalizeList(clientLensCandidates);
  }

  let candidateUrl = String(imageUrl || '').trim();
  if (!candidateUrl && Array.isArray(imageAssets) && imageAssets.length > 0) {
    candidateUrl = String(imageAssets[0]?.url || '').trim();
  }
  if (!candidateUrl) return [];

  if (candidateUrl.includes('/api/image-proxy')) {
    try {
      const m = candidateUrl.match(/[?&]url=([^&]+)/);
      if (m) candidateUrl = decodeURIComponent(m[1]);
    } catch { /* keep */ }
  }

  try {
    let imageBytes = null;
    if (candidateUrl.startsWith('data:image/')) {
      const b64 = candidateUrl.split(',')[1] || '';
      if (b64.length > 50) imageBytes = Buffer.from(b64, 'base64');
    } else if (/^https?:\/\//i.test(candidateUrl) && !candidateUrl.includes('localhost') && !candidateUrl.includes('127.0.0.1')) {
      imageBytes = await Promise.race([
        fetchImageBytes(candidateUrl),
        new Promise(r => setTimeout(() => r(null), 2000))
      ]);
    }
    if (!imageBytes) return [];
    const fast = await Promise.race([
      searchViaJar({ imageBytes }),
      new Promise(r => setTimeout(() => r({ ok: false }), 3800))
    ]);
    if (fast?.ok && Array.isArray(fast.result?.matches)) {
      return normalizeList(fast.result.matches);
    }
  } catch { /* non-blocking visual aid */ }
  return [];
}

export async function veMatchAutoHandler(req, res) {
  let settleInFlight = () => { };
  try {
    const {
      description,
      qty,
      unit,
      providerModel = null,
      imageUrl = null,
      imageAssets = [],
      rowBoundingBox = null,
      ocrTokens = [],
      lensCandidates: clientLensCandidates = [],
      includeLiveAlternatives = false
    } = req.body;

    if (!description || !description.trim()) {
      return res.status(400).json({ status: 'error', error_message: 'Missing item description' });
    }

    // Enrich description with qty/unit context (same as auto-match-ai)
    const sizeContext = [qty && `Qty: ${qty}`, unit && `Unit: ${unit}`].filter(Boolean).join(', ');
    const effectiveMatchDesc = cleanBracketedTagsFromMatchQuery(description);
    const enrichedDesc = sizeContext ? `${effectiveMatchDesc} | ${sizeContext}` : effectiveMatchDesc;

    // The line's item (drawn by Design & Build, or read from its words): matches stay within it
    const lineItem = lineItemOf(req.body, effectiveMatchDesc);

    // Hotel FF&E (the BOQ is a hotel project, or the line itself reads as one): mid-to-high range
    // makers only, never budget / staff-accommodation brands (src/utils/hospitalityTier.js).
    const hospitality = req.body.projectType === 'hospitality' || isHospitalitySpec(enrichedDesc);
    const hotelTag = hospitality ? ':hotel' : '';

    // Persistent + In-Memory Cache & In-Flight Request Coalescing
    const veSpecHash = buildSpecHash({
      description: effectiveMatchDesc,
      mode: `ve_auto_v8${hotelTag}:${itemCacheTag(lineItem.itemType)}:${includeLiveAlternatives === true ? 'liveAlt' : 'localAlt'}:${imageUrl ? 'img' : 'noimg'}:${String(providerModel || '')}`,
      tier: req.body.tier || req.body.budgetTier || 'mid',
      qty,
      unit
    });
    const veCacheKey = [
      effectiveMatchDesc.toLowerCase().replace(/\s+/g, ' ').trim(),
      String(providerModel || ''),
      String(imageUrl || ''),
      String(req.body.tier || req.body.budgetTier || ''),
      includeLiveAlternatives === true ? 'liveAlt' : 'localAlt',
      itemCacheTag(lineItem.itemType) + hotelTag,
      'v8'
    ].join('||');

    // Fresh matching enforced on every run — do not replay stale in-memory or Supabase cache entries.
    // Only coalesce identical concurrent requests within the same active run.
    if (VE_AUTO_INFLIGHT.has(veCacheKey)) {
      const sharedPayload = await VE_AUTO_INFLIGHT.get(veCacheKey);
      if (sharedPayload) {
        console.log(`  ⚡ [VE Auto-Detect Coalesced Hit] Reused in-flight deterministic match for "${effectiveMatchDesc.slice(0, 50)}..."`);
        return res.json(sharedPayload);
      }
    }

    let resolveInFlight;
    const inFlightPromise = new Promise(resolve => { resolveInFlight = resolve; });
    VE_AUTO_INFLIGHT.set(veCacheKey, inFlightPromise);
    let inFlightSettled = false;
    settleInFlight = (payload) => {
      if (inFlightSettled) return;
      inFlightSettled = true;
      if (payload && payload.status === 'success') {
        // A match with no picture, or details the model says it could not verify, is not kept:
        // the next run looks again (with web search) instead of replaying it for good.
        const p = payload.product || {};
        const weakMatch = !p.imageUrl || /\bunverified\b|could\s+not\s+(?:browse|open|access|verify)/i.test(String(p.description || '').slice(0, 400));
        if (!payload.llmQuotaFallback && !weakMatch) {
          if (VE_AUTO_RESULT_CACHE.size >= 500) {
            VE_AUTO_RESULT_CACHE.delete(VE_AUTO_RESULT_CACHE.keys().next().value);
          }
          VE_AUTO_RESULT_CACHE.set(veCacheKey, { payload, ts: Date.now() });
          setMatchCache(veSpecHash, 've_auto', req.body.tier || req.body.budgetTier || 'mid', payload).catch(() => { });
        }
        resolveInFlight(payload);
      } else {
        resolveInFlight(null);
      }
      VE_AUTO_INFLIGHT.delete(veCacheKey);
    };
    const origResJson = res.json.bind(res);
    const requestOrigin = (() => {
      const forwardedProto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
      const host = req?.get?.('host') || req?.headers?.host || '';
      const isLocal = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host);
      const proto = forwardedProto === 'https' ? 'https' : ((process.env.VERCEL === '1' || (!isLocal && host)) ? 'https' : (req?.protocol || 'http'));
      return host ? `${proto}://${host}` : undefined;
    })();
    res.json = (payload) => {
      if (payload && payload.status === 'success' && payload.product && !payload.product.modelGlbUrl) {
        const glb = resolveProductGlbUrl({
          ...payload.product,
          itemType: payload.product.itemType || payload.itemType || lineItem.itemType || undefined,
          itemShape: payload.product.itemShape || payload.itemShape || lineItem.shape || undefined,
        }, { origin: requestOrigin });
        if (glb.modelGlbUrl) {
          payload.product.modelGlbUrl = glb.modelGlbUrl;
          if (glb.modelGlbDimensionsM) payload.product.modelGlbDimensionsM = glb.modelGlbDimensionsM;
        }
      }
      settleInFlight(payload);
      return origResJson(payload);
    };

    // Load all local brands
    const allLocalBrands = await brandStorage.getAllBrands();
    const availableBrandNames = allLocalBrands.filter(b => b.name && !b.name.toLowerCase().includes('fitout')).map(b => b.name);

    console.log(`\n🔷 [VE Auto-Detect Endpoint] Model Matching with ${availableBrandNames.length} preferred catalog brands`);

    // ── LANE B: EARLY CUSTOM FABRICATION INTERCEPT (Bespoke Joinery / Counters / Banquettes) ──
    const preSpecifiedBrand = detectSpecifiedBrandInText(enrichedDesc, allLocalBrands);
    const hasExplicitBrandLock = Boolean(preSpecifiedBrand?.brand && !/^(generic|custom|local|unknown|amazon|noon|ikea|fitout)/i.test(preSpecifiedBrand.brand));
    const fabDetect = detectCustomFabrication(enrichedDesc, req.body.scope || '', allLocalBrands);
    if (fabDetect.isCustomFabrication && !hasExplicitBrandLock) {
      const tierReq = req.body.tier || req.body.budgetTier || 'mid';
      const fabMatches = await searchFabricationHybrid({
        queryText: enrichedDesc,
        tier: tierReq,
        designBuildKind: fabDetect.designBuildKind,
        shape: fabDetect.shape,
        parsedDimsMm: fabDetect.parsedDimsMm,
        qty: parseFloat(qty) || 1,
        unit: unit || 'Nos',
        topK: 4
      });
      if (fabMatches.length > 0) {
        const top = fabMatches[0];
        console.log(`  🛠️ [VE Lane B: Custom Fabrication] Matched "${top.sku_code} - ${top.name}" (${top.computedRate} ${top.computedCurrency})`);
        const buildFabFinishes = (row) => resolveItemFinishes({
          brand: 'Custom Fabrication',
          code: row.sku_code || '',
          model: row.name,
          description: `${row.description_template || ''} ${row.computedMaterialSpec || ''} ${description || ''}`,
          category: row.category || 'Custom Fabrication'
        });
        return res.json({
          status: 'success',
          matchTier: 'EXACT_MATCH',
          confidenceScore: Math.max(85, fabDetect.confidence),
          fulfillmentType: 'custom_fabrication',
          source: 'fabrication-catalog',
          product: {
            brand: 'Custom Fabrication',
            brandLogo: '',
            code: top.sku_code || '',
            model: top.name,
            skuCode: top.sku_code,
            fabricationId: top.id || top.sku_code,
            family: top.category,
            mainCategory: 'Custom Fabrication',
            subCategory: top.category,
            price: top.computedRate,
            currency: top.computedCurrency || 'OMR',
            priceSource: 'parametric_fabrication',
            imageUrl: top.image_url ? toProxiedImageUrl(req, top.image_url) : '',
            websiteUrl: '',
            productUrl: '',
            description: `${top.name} — ${top.computedMaterialSpec || top.description_template}`,
            designBuildKind: top.design_build_kind || fabDetect.designBuildKind,
            shape: top.shape || fabDetect.shape,
            dimensionsMm: fabDetect.parsedDimsMm?.raw || (top.default_width_mm ? `${top.default_width_mm}x${top.default_depth_mm || 600}x${top.default_height_mm || 750}mm` : ''),
            materialSpec: top.computedMaterialSpec || '',
            finishes: buildFabFinishes(top),
            workshopTrade: top.workshop_trade || 'Joinery',
            leadTimeDays: top.lead_time_days || 21,
          },
          alternatives: fabMatches.slice(1).map((alt) => ({
            brand: 'Custom Fabrication',
            code: alt.sku_code || '',
            model: alt.name,
            skuCode: alt.sku_code,
            mainCategory: 'Custom Fabrication',
            subCategory: alt.category,
            price: alt.computedRate,
            currency: alt.computedCurrency || 'OMR',
            imageUrl: alt.image_url ? toProxiedImageUrl(req, alt.image_url) : '',
            description: `${alt.name} — ${alt.computedMaterialSpec || alt.description_template}`,
            finishes: buildFabFinishes(alt),
            confidenceScore: 84,
            source: 'Custom Fabrication Library'
          })),
          evidence: {
            matchType: 'CUSTOM_FABRICATION_EARLY_DETECT',
            reasons: fabDetect.reasons,
            pricingBasis: top.pricingBasis
          }
        });
      }
    }

    // Prepare structured image context metadata (never send raw multi-MB binaries)
    const normalizedImageAssets = (imageAssets && imageAssets.length > 0)
      ? imageAssets
      : (imageUrl ? [{ url: imageUrl, ocrText: (ocrTokens || []).join(' ') }] : []);

    const furnishingCatPrecheck = classifyFurnishingCategory(enrichedDesc);
    const isNonFurnitureEquipOrAcc = (
      furnishingCatPrecheck === 'genericAccessories'
      || furnishingCatPrecheck === 'commercialAppliances'
      || furnishingCatPrecheck === 'washroomAccessories'
    );
    const isScopeFitout = /\bfitout\b/i.test(String(req.body.scope || ''));
    const hasExplicitMarketplaceUrlEarly = /https?:\/\/(www\.)?(amazon|noon|desertcart|ubuy|ikea|homedepot)\./i.test(enrichedDesc);

    const getFormattedAlternatives = async (matchedBrand, matchedModel, catHint) => {
      try {
        const rawAlts = includeLiveAlternatives === true
          ? await generateCrossBrandAlternativesAsync(matchedBrand, matchedModel, enrichedDesc, allLocalBrands, catHint, 4)
          : generateCrossBrandAlternatives(matchedBrand, matchedModel, enrichedDesc, allLocalBrands, catHint, 4);
        const proxyBase = getProxyBase(req);
        return rawAlts.filter(alt => !hospitality || !isBudgetBrand(alt.brand, findBrandInCatalog(alt.brand || '', allLocalBrands))).map(alt => ({
          ...alt,
          imageUrl: alt.imageUrl && alt.imageUrl.startsWith('https://') && !alt.imageUrl.includes('image-proxy')
            ? `${proxyBase}${encodeURIComponent(alt.imageUrl)}`
            : alt.imageUrl
        }));
      } catch (e) {
        console.warn('Alternatives generator warning:', e.message);
        return [];
      }
    };

    // Spec-intent candidate scorer (guards against executive/reception/conference drift on plain desks,
    // round vs square/rectangular table drift, seating sub-type swaps, and prefers imaged & priced SKUs).
    const scorePriorityCandidate = (cand, label, furnishingCat) => {
      const qLower = enrichedDesc.toLowerCase();
      const candText = `${cand.model || ''} ${cand.subCategory || ''} ${cand.mainCategory || ''} ${cand.family || ''} ${(cand.description || '').slice(0, 160)}`.toLowerCase();

      let s = 10;
      const semMatch = String(label || '').match(/Semantic\s+(\d+)/i);
      if (semMatch) s = Number(semMatch[1]) * 0.55;
      else if (/Fast Hit/i.test(label)) s = 34;
      else if (/Category Hit/i.test(label)) s = 18;

      if (parseFloat(cand.price) > 0) s += 12;
      if (cand.imageUrl && !isBadOrLogoUrl(cand.imageUrl)) {
        s += 10;
        if (!/architonic\.com/i.test(cand.imageUrl) && !/#\d+\s*$/.test(String(cand.model || ''))) s += 12;
      }

      if (furnishingCat === 'desking') {
        const wantsExecutive = /\b(executive|ceo|director|manager|managerial|vip|presidential)\b/i.test(qLower);
        const wantsConf = /\b(conference|boardroom|meeting)\s*table\b/i.test(qLower) || /\btable\s*round\b|\bround\s*(?:meeting\s*|conference\s*|dining\s*)?table\b/i.test(qLower);
        const wantsRound = /\b(round|circular|dia\.?|diameter|ø)\b/i.test(qLower);
        const diaMatch = qLower.match(/(?:diameter|dia\.?|ø)\s*(\d{2,4})\s*(cm|mm)?/i);
        const diaMm = diaMatch ? (diaMatch[2] === 'cm' || Number(diaMatch[1]) < 300 ? Number(diaMatch[1]) * 10 : Number(diaMatch[1])) : null;
        const wantsRec = /\breception\b/i.test(qLower);
        const wantsReturn = /\b(side\s*return|return\s*desk|extension)\b/i.test(qLower);
        const wantsSitStand = /\b(sit[\s-]?stand|height[\s-]?adjust(?:able)?|crank[\s-]?adjust(?:able)?|electric[\s-]?height|motorized[\s-]?height|\d{2,3}\s*[-–]\s*\d{2,3}\s*h\b)\b/i.test(qLower);
        const wantsBench = /\b(bench|cluster|cubicl?e?|cubical|\b[2468]\s*p\b|\b[2468][\s-]?(?:person|seater|pax|way)\b|\bduo\b|double\s*workstation|linear\s*workstation)\b/i.test(qLower);
        const isNarbutasRoundRectSeries = /\bround\s*(?:multipurpose|desks?)\b/i.test(candText);
        if (!wantsExecutive && /\b(executive|director|presidential)\b/i.test(candText)) s -= 35;
        if (!wantsRec && /\breception\b/i.test(candText)) s -= 40;
        if (!wantsReturn && /\bside\s*return\b/i.test(candText)) s -= 28;
        if (!wantsConf && /\b(conference|boardroom|meeting|flip[\s-]?top|folding)\b/i.test(candText)) s -= 32;
        if (wantsConf) {
          if (/\b(conference|boardroom|meeting)\s*table\b/i.test(candText)) s += 36;
          if (/\b(coffee|occasional|low)\s*tables?\b/i.test(candText) && !/\b(coffee|occasional|low)\s*table\b/i.test(qLower)) s -= 75;
          if (/\brectangular\b/i.test(qLower) && (/\b(round|circular|zoo\s*zoo|parthos|coffee\s*table)\b/i.test(candText) && !isNarbutasRoundRectSeries)) s -= 55;
          if (/\b(rectangular|boardroom)\b/i.test(qLower) && /\b(arqus|nova\s*(?:u|wood)\s*meeting|nova\s*conference|plana\s*meeting|t[\s-]?easy|zedo|flip[\s-]?top)\b/i.test(candText)) s += 45;
        }
        if (wantsRound) {
          // NARBUTAS "ROUND Multipurpose" & "ROUND Desks" are rectangular/folding tables named for round tube legs, NOT circular tops!
          if (isNarbutasRoundRectSeries || /\b(flip[\s-]?top|rectangular|square)\b/i.test(candText)) s -= 85;
          if (/\b(forum\s*(?:conference|meeting|coffee|low)|zoo\s*zoo|parthos\s*(?:meeting|coffee)|circular|round\s*(?:design|top|table))\b/i.test(candText) && !isNarbutasRoundRectSeries) s += 55;
          if (diaMm && diaMm <= 950) {
            if (/\b(zoo\s*zoo|forum\s*(?:low|coffee)|bistro|caf[eé])\b/i.test(candText)) s += 30;
          } else if (diaMm && diaMm >= 1000) {
            if (/\bparthos\s*meeting\b/i.test(candText)) s += 56;
            else if (/\bforum\s*(?:conference|meeting)\b/i.test(candText)) s += 42;
            else if (/\bair\s*meeting\b/i.test(candText)) s += 24;
          }
        }
        if (/\b(high\s*table|bar\s*table|bistro\s*high|standing\s*table)\b/i.test(candText) && !/\b(high\s*table|bar\s*table|standing\s*table)\b/i.test(qLower)) s -= 40;
        if (/\b(screen|panel|acoustic\s*(?:column|panel|screen|tile|cloud|pod|booth)|parthos\s*acoustic|silent\s*room|sonus|divider|privacy|column|pod|booth|media\s*conference\s*wall)\b/i.test(candText) && !/\b(screen|panel|divider|acoustic|pod|booth|media\s*wall)\b/i.test(qLower)) s -= 85;
        if (wantsExecutive && wantsSitStand) {
          const isExecCand = /\b(executive|manager|director)\b/i.test(candText);
          const isAdjCand = /\b(sit[\s-]?stand|height[\s-]?adjust|crank|motion|e[\s-]?motion|adjustable)\b/i.test(candText);
          if (isExecCand && isAdjCand) s += 65;
          else if (isExecCand) s += 20;
          else s -= 35; // Do not match a plain staff workstation (Q-ACTIVE / EASY) to an Executive/Manager height-adjustable desk
        } else if (wantsSitStand) {
          if (/\b(sit[\s-]?stand|height[\s-]?adjust|crank|b[\s-]?active|q[\s-]?active|motion\s*sit|easy\s*sit)\b/i.test(candText)) s += 38;
          else s -= 25;
        }
        if (wantsBench) {
          if (/\b(bench|workstation|cluster|duo|multi)\b/i.test(candText)) s += 26;
          else if (!wantsSitStand && /\bsingle\s*desk\b/i.test(candText)) s -= 18;
        }
        if (!wantsExecutive && !wantsConf && !wantsSitStand && !wantsRound && /\b(single\s*desk|workstation|desk|nova|optima|one|easy|air)\b/i.test(candText) && !/\b(executive|reception|conference|screen|side\s*return)\b/i.test(candText)) s += 22;
        if (wantsExecutive && !wantsSitStand && /\bexecutive\b/i.test(candText)) s += 32;
      } else if (furnishingCat === 'tables') {
        const wantsDining = /\b(dining\s*table|caf[eé]\s*table|bistro\s*table|canteen\s*table)\b/i.test(qLower);
        const wantsRound = /\b(round|circular|dia\.?|diameter|ø)\b/i.test(qLower);
        const wantsSideSq = !wantsDining && /\b(square|side\s*table|end\s*table|occasional\s*table|low\s*table|coffee\s*table)\b/i.test(qLower);
        const wantsRect = /\brectangular\b/i.test(qLower);
        if (/\b(high\s*table|bar\s*table|standing\s*table)\b/i.test(candText) && !/\b(high\s*table|bar\s*table)\b/i.test(qLower)) s -= 50;
        if (/\b(acoustic\s*(?:column|panel|screen)|parthos\s*acoustic|column|screen|panel|pod|booth)\b/i.test(candText)) s -= 80;
        if (wantsDining) {
          if (/\b(dining\s*table|fil\b|tori\b|radius\b|elusive\b|seri\b|woodplate\s*table)\b/i.test(candText)) s += 65;
          if (/\b(coffee\s*table|low\s*table|side\s*table|single\s*desk|zedo\s*desk|arqus\s*conference)\b/i.test(candText)) s -= 60;
          if (wantsRound && /\b(radius|tori|parthos|round|circular)\b/i.test(candText)) s += 30;
          if (wantsRect && /\b(elusive|fil|woodplate\s*table|seri|rectangular)\b/i.test(candText)) s += 30;
        }
        if (wantsRound) {
          if (/\bround\s*(?:multipurpose|desks?)\b/i.test(candText)) s -= 85;
          else if (/\b(round|circular|zoo\s*zoo|parthos|radius|tori|sini|drage|woodplate)\b/i.test(candText)) s += 36;
          if (/\b(rectangular|square)\b/i.test(candText)) s -= 30;
        }
        if (wantsSideSq) {
          if (/\b(side|end|square|occasional|compact|small|low\s*table|coffee\s*table|woodplate|drage|sini|theo|loom)\b/i.test(candText)) s += 28;
          if (/\b(rectangular|conference)\b/i.test(candText)) s -= 24;
        }
        if (wantsRect && !wantsSideSq) {
          if (/\brectangular\b/i.test(candText)) s += 22;
          if (/\b(round|circular)\b/i.test(candText)) s -= 22;
        }
      } else if (furnishingCat === 'storage' || furnishingCat === 'steelStorage') {
        const wantsMirror = /\bmirrors?\b/i.test(qLower);
        const wantsCupboardWardrobe = /\b(cupboards?|cupords?|wardrobes?|almirahs?|closets?)\b/i.test(qLower);
        const wantsTvUnit = /\b(tv\s*(?:table|unit|stand|console|cabinet)|media\s*(?:unit|console|cabinet))\b/i.test(qLower);
        const wantsLocker = /\blockers?\b/i.test(qLower);
        const wantsOpenShelf = /\b(bookcase|bookshelf|open\s*shelf|shelving\s*unit|shelving\s*system|storage\s*rack|display\s*unit)\b/i.test(qLower);
        const candIsOpenShelf = /\b(combus|shelving\s*system|bookcase|open\s*cabinet|open\s*shelf|display\s*unit|rack|lock\b|mirror\s*holder)\b/i.test(candText);
        if (!wantsOpenShelf && candIsOpenShelf) s -= 75;
        if (wantsMirror) {
          if (/\b(mirror|hd105ml)\b/i.test(candText) && !/\b(mirror\s*holder|dresser)\b/i.test(candText)) s += 75;
          else if (/\b(wardrobe|cupboard|cabinet)\b/i.test(candText)) s += 20;
          else s -= 35;
        }
        if (wantsCupboardWardrobe && !wantsOpenShelf) {
          if (/\b(cupboard|wardrobe|cabinet|almirah)\b/i.test(candText) && !/\b(lock\b|open\s*cabinet|filing|drawer\s*side\s*filer)\b/i.test(candText)) s += 38;
        }
        if (wantsTvUnit) {
          if (/\b(tv\s*(?:unit|stand|table|console)|media\s*(?:unit|console)|credenza|sideboard|low\s*(?:cabinet|storage)|half\s*height)\b/i.test(candText)) s += 65;
          if (/\b(compact|pedestal|b[\s-]?active|executive\s*(?:desk|furniture)|locker|wardrobe|bookcase|shelving|tall|full\s*height|filing)\b/i.test(candText)) s -= 85;
        }
        if (!wantsLocker && /\blockers?\b/i.test(candText) && !/\bchoice\s*cabinets?\b/i.test(candText)) s -= 30;
        if (/^storage\b|\bstorage\s*(?:small|white|brown|unit)\b/i.test(qLower)) {
          if (/\b(storage\s*cabinets?|credenza|nova|choice\s*cabinets?|cupboard|cabinet|tambour|hd10[34678])\b/i.test(candText) && !/\b(pedestal|lock\b|open\s*cabinet)\b/i.test(candText)) s += 35;
        }
      } else if (furnishingCat === 'bedsAndAccommodation') {
        const wantsBedside = /\b(bedside|bed\s+side|side\s*tables?\s*for\s*beds?|night\s*stand|nightstand)\b/i.test(qLower);
        const wantsProtector = /\bmattress\s*protect(?:or|ion)\b/i.test(qLower);
        const wantsBedWithMattress = /\bbed\s*(?:with|&|\+)\s*mattress\b/i.test(qLower) || (/\bbed\b/i.test(qLower) && /\bmattress\b/i.test(qLower) && !/^\s*mattress\b/i.test(qLower));
        const wantsBareMattress = (/^\s*(?:mattress|matters)\b/i.test(qLower) || (/\bmattress\b/i.test(qLower) && !/\bbed\b/i.test(qLower))) && !wantsProtector;
        const wantsBedFrameOrSet = !wantsBedside && !wantsProtector && !wantsBareMattress && /\bbed\b/i.test(qLower);
        const wantsWoodBedside = wantsBedside && /\b(plywood|mdf|wood|veneer|timber|birch)\b/i.test(qLower) && !/\b(steel|metal|hospital)\b/i.test(qLower);
        const wantsSingleSize = /\b(twin|90\s*[x×]|100\s*[x×]|120\s*[x×]|1200\s*[x×])\b/i.test(qLower)
          || (/\bsingle\b/i.test(qLower) && !/\b(150\s*[x×]|1500\s*[x×]|160\s*[x×]|1600\s*[x×]|180\s*[x×]|1800\s*[x×])\b/i.test(qLower));
        const wantsLargeSize = /\b(double|queen|king|150\s*[x×]|160\s*[x×]|180\s*[x×]|1500\s*[x×]|1600\s*[x×]|1800\s*[x×])\b/i.test(qLower);
        const wants150 = /\b(150\s*[x×]\s*200|1500\s*[x×]\s*2000)\b/i.test(qLower);
        const candIsBedSet = /\b(bed\s*set|divan.*bed|bed\s*frame|single\s*bed|double\s*bed|queen\s*bed|king\s*bed|bunk\s*bed)\b/i.test(candText);
        const candIsBareMattress = /\bmattress\b/i.test(candText) && !candIsBedSet && !/\bprotector\b/i.test(candText);

        if (wantsBedside) {
          if (/\b(night\s*stand|nightstand|bedside)\b/i.test(candText)) s += 65;
          else s -= 50;
          if (wantsWoodBedside && /\b(steel|metal|hd601|locker|hospital)\b/i.test(candText)) s -= 70;
          if (/\b2[\s-]?drawer/i.test(qLower) && /\b2[\s-]?drawer/i.test(candText)) s += 20;
        } else if (wantsProtector) {
          if (/\bprotector\b/i.test(candText)) s += 85;
          else s -= 55;
        } else if (wantsBedWithMattress || wantsBedFrameOrSet) {
          if (candIsBedSet) s += 65;
          if (candIsBareMattress || /\bprotector\b/i.test(candText)) s -= 75;
          if (wantsBedWithMattress && /\b(bed\s*set|divan)\b/i.test(candText)) s += 25;
          if (wantsSingleSize && /\b(single|90x|100x|120x)\b/i.test(candText)) s += 25;
          if (wantsSingleSize && /\b(king|180x|200x200)\b/i.test(candText)) s -= 20;
          if (wantsLargeSize && /\b(queen|king|double|150x|160x|180x)\b/i.test(candText)) s += 28;
          if (wants150 && /\b150\s*x\s*200\b/i.test(candText)) s += 42;
          if (wantsLargeSize && /\b(single|90x190|120x200)\b/i.test(candText)) s -= 22;
        } else if (wantsBareMattress) {
          if (candIsBareMattress) s += 60;
          if (candIsBedSet || /\bprotector\b/i.test(candText)) s -= 60;
          if (wantsLargeSize && /\b(150x|160x|180x)\b/i.test(candText)) s += 20;
        }
      } else if (furnishingCat === 'softSeating') {
        const wantsModularL = /\b(l[-\s]?shape|l[-\s]?shaped|modular|corner|curved|sectional)\b/i.test(qLower);
        const wantsPouf = /\b(poufs?|pouffes?|puffs?|ottomans?|custom\s*fabric\s*seats?)\b/i.test(qLower);
        const wantsArmchair = !wantsPouf && /\b(arm\s*chairs?|armchairs?|lounge\s*chair)\b/i.test(qLower) && !/\bsofa\b/i.test(qLower);
        if (wantsPouf) {
          if (/\b(poufs?|ottomans?|sorbe|flint)\b/i.test(candText)) s += 85;
          else s -= 65;
          if (/\bround\b/i.test(qLower) && /\bsorbe\b/i.test(candText)) s += 30;
          if (/\bsquare\b/i.test(qLower) && /\bflint\b/i.test(candText)) s += 30;
        }
        if (wantsModularL) {
          if (/\b(modular|corner|curved|sectional|l[-\s]?shape|sofa)\b/i.test(candText)) s += 24;
          if (/\b(pouf|ottoman)\b/i.test(candText)) s -= 22;
        }
        if (wantsArmchair) {
          if (/\b(armchair|lounge\s*chair|club\s*chair|alek\s*lounge|lamy\s*lounge|bonny)\b/i.test(candText)) s += 36;
          if (/\bwood(?:en)?\b/i.test(qLower) && /\b(wood|alek|bonny\s*-\s*wood|lamy\s*lounge\s*-\s*wood|daisy\s*lounge\s*-\s*wood)\b/i.test(candText)) s += 30;
          if (/\b([23][-\s]?seater|sofa|bench|sectional|pouf)\b/i.test(candText)) s -= 28;
        }
      } else if (furnishingCat === 'diningSeating') {
        const wantsStool = /\b(stool|high\s*chair|bar\s*chair)\b/i.test(qLower);
        if (wantsStool) {
          if (/\b(stool|high\s*chair|cannie|moon.*high|twist&sit\s*high|polyton-l\s*high)\b/i.test(candText)) s += 75;
          else s -= 70;
        } else {
          if (/\b(stool|high\s*chair)\b/i.test(candText)) s -= 55;
        }
      } else if (furnishingCat === 'taskSeating') {
        const wantsVisitor = /\b(visitor|guest|reception|4[-\s]?leg|cantilever|meeting\s*chair)\b/i.test(qLower) && !/\bswivel\b/i.test(qLower);
        const wantsSwivel = /\b(swivel|task|5[-\s]?star|ergonomic|mesh\s*back|operator)\b/i.test(qLower);
        if (wantsVisitor) {
          if (/\b(visitor|guest|4[-\s]?leg|sledge|cantilever|meeting)\b/i.test(candText)) s += 24;
          if (/\b(swivel|task|5[-\s]?star|executive)\b/i.test(candText)) s -= 22;
        } else if (wantsSwivel) {
          if (/\b(swivel|task|ergonomic|mesh|operator)\b/i.test(candText)) s += 24;
          if (/\b(visitor|guest|4[-\s]?leg|cantilever|lounge)\b/i.test(candText)) s -= 20;
        }
      }

      return s;
    };

    // Reusable Local Partner Alternative Matcher (used both for fast-path unbranded matching AND post-LLM fallback)
    const resolveLocalPriorityAlternative = async (sourceTag = 'category-priority-match', requestedMeta = null, opts = {}) => {
      const idModelOpt = opts.identifiedModel || '';
      const idCatOpt = opts.identifiedCategory || '';
      const idSubCatOpt = opts.identifiedSubCategory || '';
      const quotaExhaustedOpt = Boolean(opts.llmQuotaExhausted);
      // Only products of the line's item: its own kinds, or the closest kinds when asked (opts.itemKinds)
      const itemKinds = opts.itemKinds || itemTypeSearch(lineItem.itemType).exact;
      const itemFitOpt = lineItem.itemType && itemKinds.length ? (opts.itemKinds ? 'near' : 'exact') : null;
      const itemFields = itemFitOpt ? { itemFit: itemFitOpt, ...(itemFitOpt === 'near' ? { matchNote: closestNote(lineItem.itemType) } : {}) } : {};

      const furnishingCat = furnishingCatPrecheck;
      const catConfig = VE_CATEGORY_CONFIG[furnishingCat] || VE_CATEGORY_CONFIG.desking;
      let prioritySequence = hospitality ? hospitalityPriority(furnishingCat, catConfig.priorityBrands) : [...catConfig.priorityBrands];
      if (furnishingCat === 'bedsAndAccommodation') {
        const descLow = effectiveMatchDesc.toLowerCase();
        const isWoodBedside = /\b(bedside|bed\s+side|side\s*tables?\s*for\s*beds?|night\s*stand|nightstand)\b/i.test(descLow)
          && !/\b(steel|metal|hospital)\b/i.test(descLow);
        const isSteelBedHeadline = /\b(bunk\s*bed|double\s*deck|(?:single|double|hostel|camp)\s*bed\s*(?:steel|metal)|(?:steel|metal)\s*bed)\b/i.test(descLow.split(/[\r\n|]+/)[0]);
        const isWoodBedFrameOnly = /\b(single|double|queen|king)\s*bed\b/i.test(descLow)
          && /\b(plywood|mdf|wood|veneer|timber|birch)\b/i.test(descLow)
          && !/\bmattress\b/i.test(descLow)
          && !isSteelBedHeadline;
        const isMattressOrBedWithMattress = /\b(mattress|matters|sleep\s*ezze|bed\s*with\s*mattress|divan\s*bed)\b/i.test(descLow) && !isSteelBedHeadline;
        if (isWoodBedside) {
          prioritySequence = ['Danube Home', 'Home Centre', ...prioritySequence.filter(b => !/^(danube\s*home|home\s*centre)$/i.test(b))];
        } else if (isSteelBedHeadline) {
          prioritySequence = ['HADID', ...prioritySequence.filter(b => !/^hadid$/i.test(b))];
        } else if (isMattressOrBedWithMattress) {
          prioritySequence = ['Raha', 'Cloud Nine by Raha', ...prioritySequence.filter(b => !/^(raha|cloud\s*nine)/i.test(b))];
        } else if (isWoodBedFrameOnly) {
          const wants150Bed = /\b(150\s*[x×]\s*200|1500\s*[x×]\s*2000)\b/i.test(descLow);
          prioritySequence = wants150Bed
            ? ['Danube Home', 'Home Centre', 'Raha', ...prioritySequence.filter(b => !/^(danube\s*home|home\s*centre|raha)$/i.test(b))]
            : ['Home Centre', 'Danube Home', 'Raha', ...prioritySequence.filter(b => !/^(home\s*centre|danube\s*home|raha)$/i.test(b))];
        }
      }
      if (hospitality) console.log(`  🏨 [VE Hotel FF&E] Mid-to-high range makers only for "${effectiveMatchDesc.slice(0, 50)}..."`);

      console.log(`\n🎯 [VE Priority Matcher] ${requestedMeta ? `No verified exact match for "${requestedMeta.requestedBrand} ${requestedMeta.requestedModel}" — falling back to local alternatives.` : 'Specification is unbranded/generic.'} Auto-categorized as "${catConfig.label}" (${furnishingCat}). Priority Sequence: ${prioritySequence.join(' ➔ ')}`);

      // Dedicated commercial washroom (Bobrick), pantry/office appliance (LG, Bosch, Nespresso, Bunn),
      // and retail/marketplace accessory (Amazon, Noon) resolver — never routes non-furniture items to desks!
      if (
        furnishingCat === 'washroomAccessories'
        || furnishingCat === 'commercialAppliances'
        || furnishingCat === 'genericAccessories'
      ) {
        const cleanHeadline = decodeHtmlEntities(String(effectiveMatchDesc || '').split(/\s+[—–\-]\s+|\s*\|\s*/)[0].trim()).slice(0, 95) || 'Commercial Accessory';
        const isDisplayAv = /\b(tv|television|display\s*screen|led\s*(?:hd\s*|uhd\s*|4k\s*)?(?:display|screen)|smart\s*display|monitor\s*screen|interactive\s*flat\s*panel|projector)\b/i.test(cleanHeadline)
          && !/\b(lg|sony|tcl|hisense)\b/i.test(effectiveMatchDesc);
        if (isDisplayAv) {
          const avMatch = await resolveFitoutCatalogMatch(req, `MEP-AV-01 ${cleanHeadline} ${effectiveMatchDesc}`, req.body.tier || req.body.budgetTier || 'mid', 'google', providerModel, { skipLlm: true, unitHint: unit || '' });
          if (avMatch) return { ...avMatch, alternatives: [], identifiedModel: avMatch.product.model };
        }

        const tierReq = req.body.tier || req.body.budgetTier || 'mid';
        const seedHit = matchCommercialEquipmentSeed(effectiveMatchDesc, furnishingCat, tierReq);
        let finalBrand = seedHit.brand;
        let finalModel = seedHit.model;
        let finalDesc = seedHit.description;
        let finalPrice = seedHit.price;
        let finalCurrency = seedHit.currency || 'OMR';
        let finalWebsiteUrl = seedHit.websiteUrl || '';
        let rawEquipImg = (seedHit.imageUrl && !isBadOrLogoUrl(seedHit.imageUrl)) ? seedHit.imageUrl : '';

        // Preserve explicitly requested commercial equipment maker/model (e.g. "Bobrick B-4112", "Nespresso Aguila 440", "Dyson Airblade")
        if (requestedMeta?.requestedBrand && isGenuineContractBrand(requestedMeta.requestedBrand, allLocalBrands)) {
          finalBrand = BRAND_ALIASES[String(requestedMeta.requestedBrand).toLowerCase().trim()] || requestedMeta.requestedBrand;
          if (requestedMeta.requestedModel && requestedMeta.requestedModel.length >= 2) {
            const seedModelHasReq = String(seedHit.model || '').toLowerCase().includes(String(requestedMeta.requestedModel).toLowerCase());
            if (!seedModelHasReq) {
              finalModel = requestedMeta.requestedModel;
              finalWebsiteUrl = getCanonicalBrandWebsite(finalBrand) || finalWebsiteUrl;
              finalDesc = `${finalBrand} ${finalModel} — ${decodeHtmlEntities(effectiveMatchDesc)}`;
              rawEquipImg = '';
            }
          }
        }

        // Fast-path live IKEA Oman JSON API for unseeded IKEA accessories (instant real OMR price + verified official studio photo!)
        if (/^ikea$/i.test(finalBrand) && (seedHit.requiresLiveDiscovery || seedHit.id === 'ACC-GENERIC-IKEA' || !rawEquipImg)) {
          try {
            const ikeaLive = await searchIkeaOmanProduct(seedHit.requiresLiveDiscovery ? cleanHeadline : (seedHit.searchQuery || finalModel));
            if (ikeaLive) {
              if (seedHit.requiresLiveDiscovery || seedHit.id === 'ACC-GENERIC-IKEA') {
                finalModel = ikeaLive.model;
                finalDesc = ikeaLive.description;
                if (ikeaLive.price > 0) {
                  finalPrice = ikeaLive.price;
                  finalCurrency = ikeaLive.currency || 'OMR';
                }
                finalWebsiteUrl = ikeaLive.websiteUrl || finalWebsiteUrl;
              }
              if (ikeaLive.imageUrl && !isBadOrLogoUrl(ikeaLive.imageUrl)) {
                rawEquipImg = ikeaLive.imageUrl;
              }
            }
          } catch { /* fall through to grounded lookup */ }
        }

        // Live grounded web discovery for unseeded generic accessories when live IKEA API had no hit
        if (!rawEquipImg && (seedHit.requiresLiveDiscovery || seedHit.id === 'ACC-GENERIC-IKEA' || seedHit.id === 'ACC-GENERIC-AMAZON') && !quotaExhaustedOpt) {
          try {
            const targetRetailBrand = finalBrand || 'IKEA';
            const targetSite = getCanonicalBrandWebsite(targetRetailBrand) || 'https://www.ikea.com/om/en';
            const groundedPick = await Promise.race([
              veMatchSimple(
                `${effectiveMatchDesc} (Identify ONE real, currently sold ${targetRetailBrand} product model name available in Oman/GCC. Do NOT invent names or echo the BOQ heading verbatim.)`,
                targetRetailBrand,
                [],
                providerModel,
                [],
                { useSearch: true, officialSite: targetSite }
              ),
              new Promise((_, rej) => setTimeout(() => rej(new Error('Grounded IKEA/retail lookup timed out after 8s')), 8000))
            ]);
            const discoveredName = (groundedPick?.status === 'success' && groundedPick.model && !/^(no[_\s-]*catalog[_\s-]*match|failed|unknown)$/i.test(groundedPick.model.trim()))
              ? groundedPick.model.trim()
              : '';
            if (discoveredName) {
              finalModel = discoveredName;
              if (groundedPick.logic && groundedPick.logic.length >= 25 && !isGarbageProductDesc(groundedPick.logic)) {
                finalDesc = `${targetRetailBrand} ${discoveredName} — ${groundedPick.logic}`;
              }
            }
            const marketplaceHit = await Promise.race([
              veGetProductDetails(targetRetailBrand, discoveredName || idModelOpt || cleanHeadline, providerModel, '', 'Accessories'),
              new Promise((_, rej) => setTimeout(() => rej(new Error('Retail product details timed out after 7s')), 7000))
            ]);
            if (marketplaceHit && marketplaceHit.status === 'success' && marketplaceHit.product) {
              const mp = marketplaceHit.product;
              if (mp.model && mp.model.length >= 3 && !/failed|unknown/i.test(mp.model)) finalModel = mp.model;
              if (mp.description && mp.description.length >= 25 && !isGarbageProductDesc(mp.description)) finalDesc = mp.description;
              if (parseFloat(mp.price) > 0) {
                finalPrice = parseFloat(mp.price);
                finalCurrency = mp.currency || 'OMR';
              }
              if (mp.websiteUrl && /^https?:\/\//i.test(mp.websiteUrl)) finalWebsiteUrl = mp.websiteUrl;
              if (mp.imageUrl && !isBadOrLogoUrl(mp.imageUrl)) {
                const mpImgOk = await Promise.race([verifyImageUrl(mp.imageUrl, finalWebsiteUrl), new Promise(r => setTimeout(() => r(false), 2500))]);
                if (mpImgOk) rawEquipImg = mp.imageUrl;
              }
            }
          } catch (mktErr) {
            console.warn(`  ⚡ [VE Commercial/Retail Live Lookup] ${mktErr.message}; using curated ${finalBrand} specification.`);
          }
        }

        // Fetch verified live product image from manufacturer CDN / Bing / DuckDuckGo product index
        if (!rawEquipImg) {
          const isDeepEquipPage = finalWebsiteUrl && !/\?(s|q|k)=|\/search/i.test(finalWebsiteUrl) && finalWebsiteUrl.split('/').filter(Boolean).length >= 3;
          const imgQuery = (finalModel && finalModel !== seedHit.model)
            ? `${finalBrand} ${finalModel}`
            : (seedHit.searchQuery || `${finalBrand} ${finalModel}`);
          rawEquipImg = await Promise.race([
            fetchLiveProductImage(finalBrand, imgQuery, isDeepEquipPage ? finalWebsiteUrl : ''),
            new Promise(r => setTimeout(() => r(''), 6000))
          ]).catch(() => '');
        }

        const proxiedEquipImg = (rawEquipImg && !isBadOrLogoUrl(rawEquipImg)) ? toProxiedImageUrl(req, rawEquipImg) : '';
        const equipLogo = getCanonicalBrandLogo(finalBrand, finalWebsiteUrl) || '';
        const formattedEquipAlts = (seedHit.alternatives || []).map((alt) => ({
          brand: alt.brand,
          brandLogo: getCanonicalBrandLogo(alt.brand, alt.websiteUrl) || '',
          model: alt.model,
          family: seedHit.family || 'Commercial',
          mainCategory: seedHit.mainCategory || 'Accessories',
          subCategory: seedHit.subCategory || 'General Accessories',
          price: alt.price || finalPrice,
          currency: alt.currency || 'OMR',
          imageUrl: '',
          officialProductUrl: alt.websiteUrl || '',
          websiteUrl: alt.websiteUrl || '',
          description: `${alt.brand} ${alt.model} — Commercial equivalent for ${cleanHeadline}`,
          confidenceScore: 90,
          specificationFit: 90,
          veReason: `Verified commercial/retail equivalent from ${alt.brand}`,
          source: 'Verified Commercial Equivalent'
        }));

        console.log(`  ✨ [VE Commercial/Marketplace Match] "${cleanHeadline}" ➔ ${finalBrand} — "${finalModel}" (${finalPrice} ${finalCurrency})`);
        return {
          status: 'success',
          matchTier: requestedMeta ? 'EXACT_MATCH' : 'SUGGESTED',
          confidenceScore: requestedMeta ? 96 : 92,
          product: {
            brand: finalBrand,
            brandLogo: equipLogo,
            code: seedHit.code || '',
            skuCode: seedHit.code || '',
            model: decodeHtmlEntities(finalModel),
            family: seedHit.family || finalBrand,
            mainCategory: seedHit.mainCategory || 'Accessories',
            subCategory: seedHit.subCategory || 'General Accessories',
            price: finalPrice,
            currency: finalCurrency,
            priceSource: 'commercial_equipment_catalog',
            imageUrl: proxiedEquipImg,
            websiteUrl: finalWebsiteUrl,
            productUrl: finalWebsiteUrl,
            description: decodeHtmlEntities(finalDesc),
            finishes: resolveItemFinishes({
              brand: finalBrand,
              code: seedHit.code || '',
              model: finalModel,
              description: finalDesc,
              category: seedHit.mainCategory || 'Accessories',
              finishes: seedHit.finishes
            })
          },
          alternatives: formattedEquipAlts,
          source: `${sourceTag}-${furnishingCat}`,
          identifiedModel: decodeHtmlEntities(finalModel),
          ...(requestedMeta ? { evidence: { matchType: 'COMMERCIAL_SPECIFICATION_MATCH', ...requestedMeta } } : {})
        };
      }

      let matchedProduct = null;
      let matchedBrandObj = null;
      let webFirstAttempted = false;

      for (const priorityBrandName of prioritySequence) {
        if (/^fitout\s*v2$/i.test(priorityBrandName)) {
          try {
            const fitoutRes = await resolveFitoutCatalogMatch(req, enrichedDesc, req.body.tier || req.body.budgetTier || 'mid', 'google', providerModel, { skipLlm: true, unitHint: unit || '' });
            if (fitoutRes) {
              return {
                ...fitoutRes,
                alternatives: [],
                source: requestedMeta ? 've-alternative-fallback-fitout' : 'category-priority-fitout',
                ...(requestedMeta ? { evidence: { matchType: 'ALTERNATIVE_FALLBACK', ...requestedMeta } } : {}),
                ...(quotaExhaustedOpt ? { llmQuotaFallback: true } : {})
              };
            }
          } catch (fitoutErr) {
            console.warn('  ⚠️ [VE Priority Fitout Warning]:', fitoutErr.message);
          }
          continue;
        }

        if (/^(amazon|noon)/i.test(priorityBrandName)) {
          continue;
        }

        const b = findBrandInCatalog(priorityBrandName, allLocalBrands);
        if (!b || !b.products || b.products.length === 0) continue;
        if (hospitality && HOSPITALITY_EXCLUDED_BRANDS?.has?.(String(b.name || '').toLowerCase().trim())) continue;

        const PRIORITY_CAT_FALLBACK_BUCKET = {
          desking: 'desking',
          storage: 'storage',
          heavyDutyAndMobileFiling: 'storage',
          steelStorage: 'storage',
          bedsAndAccommodation: 'bed',
          taskSeating: 'seating',
          softSeating: 'sofa',
          classroomAndStackable: 'seating',
          foldingAndPortableSeating: 'seating',
          diningSeating: 'seating',
          outdoorSeating: 'seating',
          auditoriumAndTheater: 'seating',
          auditoriumAndTheatre: 'seating'
        };
        const priorityConflictTarget = getArchetypeBucket(enrichedDesc)
          ? enrichedDesc
          : (PRIORITY_CAT_FALLBACK_BUCKET[furnishingCat] || enrichedDesc);

        const eligibleProducts = setsForLine(keepIndoor(b.products.filter(p =>
          !isScrapedChromeEntry(p)
          && !isGarbageProductDesc(p.description)
          && !isArchetypeConflict(priorityConflictTarget, p)
          && (!hospitality || !isBudgetBrand(b.name, { ...b, ...p, productTier: resolveProductTier(p, b.budgetTier || b.budget_tier, b.name) }))
          && (!itemFitOpt || itemKinds.includes(productItemOf(p).itemType))
        ), enrichedDesc, (p) => `${p.model} ${p.subCategory || ''} ${String(p.description || '').slice(0, 160)} ${p.productUrl || p.officialProductUrl || ''}`), enrichedDesc, { seats: lineItem.seats });
        if (eligibleProducts.length === 0) continue;

        const rawCandidates = [];
        const seenModels = new Set();
        const pushCand = (cand, label) => {
          if (!cand || !cand.model || isArchetypeConflict(priorityConflictTarget, cand)) return;
          const mk = String(cand.model).toLowerCase().trim();
          if (seenModels.has(mk)) return;
          seenModels.add(mk);
          rawCandidates.push({
            cand,
            label,
            intentScore: scorePriorityCandidate(cand, label, furnishingCat)
          });
        };

        const filterCat = catConfig.label || idCatOpt || null;
        const fuzzyHit = fuzzyFindModel(eligibleProducts, requestedMeta ? enrichedDesc : (idModelOpt || enrichedDesc), filterCat);
        if (fuzzyHit) pushCand(fuzzyHit, 'Fast Hit');

        const CATEGORY_FALLBACK_PATTERNS = {
          desking: /\b(sit[\s-]?stand|bench\s*desk|single\s*desk|workstation|office\s*desk|executive\s*desk|conference\s*table|meeting\s*table|desk\s*&\s*table|desk)\b/i,
          tables: /\b(coffee\s*table|side\s*table|occasional\s*table|end\s*table|table)\b/i,
          softSeating: /\b(sofa|lounge|armchair|soft\s*seating|pouf|banquette)\b/i,
          taskSeating: /\b(task\s*chair|office\s*chair|staff\s*chair|swivel|visitor|meeting\s*chair|seating)\b/i,
          storage: /\b(cabinet|credenza|pedestal|bookcase|wardrobe|cupboard|locker|storage|shelving|rack|drawer|tv\s*(?:stand|unit|table|console))\b/i,
          steelStorage: /\b(locker|steel|cupboard|cabinet|filing|wardrobe|shelving|pedestal)\b/i,
          bedsAndAccommodation: /\b(bed|mattress|nightstand|bedside|dresser|chest|bedroom|headboard|bunk|divan)\b/i,
          diningSeating: /\b(dining|cafe|bar\s*stool|stool)\b/i,
        };
        const catFallbackRe = CATEGORY_FALLBACK_PATTERNS[furnishingCat] || null;
        const isSemanticCategoryCompatible = (cand) => {
          const hay = `${cand.model || ''} ${cand.mainCategory || cand.category || ''} ${cand.subCategory || ''} ${cand.family || ''}`.toLowerCase();
          // Never match acoustic columns/panels/pods to desks or tables (allow Parthos Meeting/Coffee Tables!)
          if ((furnishingCat === 'desking' || furnishingCat === 'tables') && /\b(acoustic\s*(?:column|panel|screen|tile|cloud|pod|booth)|parthos\s*acoustic|silent\s*room|sonus|media\s*conference\s*wall)\b/i.test(hay)) return false;
          if (!catFallbackRe) return true;
          if (catFallbackRe.test(hay)) return true;
          // Prevent storage/cupboards from matching chairs/sofas/lounge tables via weak semantic scores
          if (furnishingCat === 'storage' && /\b(poltrona|chair|armchair|sofa|lounge\s*table|coffee\s*table|stool|bench|executive\s*(?:desk|furniture))\b/i.test(hay)) return false;
          if (furnishingCat === 'bedsAndAccommodation' && /\b(desk|workstation|task\s*chair|office\s*chair|conference\s*table)\b/i.test(hay)) return false;
          return false;
        };

        try {
          const clientApiKey = req.headers['x-google-api-key'] || req.headers['x-google-free-key'] || null;
          const semanticHits = await findSemanticMatches({
            description: enrichedDesc,
            brandName: b.name,
            products: eligibleProducts,
            category: filterCat,
            topK: 8,
            apiKey: clientApiKey
          });
          for (const sh of (semanticHits || [])) {
            if ((sh.exactModelMatch || sh.confidenceScore >= 52) && isSemanticCategoryCompatible(sh)) {
              pushCand(sh, `Semantic ${sh.confidenceScore}%`);
            }
          }
        } catch (semErr) {
          console.warn(`  ⚠️ [VE Priority Semantic Warning for ${b.name}]:`, semErr.message);
        }
        const catMatchedProducts = eligibleProducts
          .filter(p => {
            if (isBadOrLogoUrl(p.imageUrl)) return false;
            const combined = `${p.mainCategory || p.category || ''} ${p.subCategory || ''}`.toLowerCase();
            const target = (catConfig.label || furnishingCat).toLowerCase();
            return combined.includes(target) || (catFallbackRe && catFallbackRe.test(combined));
          })
          .sort((a, b2) => scorePriorityCandidate(b2, 'Category Hit', furnishingCat) - scorePriorityCandidate(a, 'Category Hit', furnishingCat))
          .slice(0, 6);
        for (const cm of catMatchedProducts) {
          pushCand(cm, 'Category Hit');
        }

        const rankedCandidates = rawCandidates.sort((a, b2) => b2.intentScore - a.intentScore);

        const brandOfficialSite = getCanonicalBrandWebsite(b.name) || b.websiteUrl || b.registry?.officialDomain || '';
        const hasKnownOfficialSite = Boolean(brandOfficialSite && !/architonic\.com/i.test(brandOfficialSite));

        // ── UNIFIED WEB-FIRST GROUNDED PIPELINE (ALL MATCHING STRATEGIES) ──
        // Step 1: Search the web via live Google Search Grounding for the best real model from this preferred brand
        // Step 2: Match against existing products in our Supabase DB (reuse if present, upgrade if photo dead/Architonic)
        // Step 3: Not found in DB -> scrape official website / web search / Architonic & auto-save to Supabase for next matching!
        if (!webFirstAttempted && !quotaExhaustedOpt && hasKnownOfficialSite) {
          webFirstAttempted = true;
          try {
            const wf = await runWebFirstGroundedMatch({
              req,
              enrichedDesc,
              effectiveMatchDesc,
              targetBrand: b.name,
              localBrand: b,
              targetCategory: catConfig.label || '',
              furnishingCat,
              localCandidates: rankedCandidates.map(r => r.cand),
              providerModel,
              imageEvidence: normalizedImageAssets,
              lensCandidates: Array.isArray(clientLensCandidates) ? clientLensCandidates : [],
              resolveAndMergeLiveProduct,
              fuzzyFindModel,
              isArchetypeConflict,
              isBadOrLogoUrl,
              verifyImageUrl,
              toProxiedImageUrl,
              resolveItemFinishes,
              brandStorage,
              isMarketplace: false
            });
            if (wf?.matched && wf.product) {
              const alternatives = await getFormattedAlternatives(wf.product.brand, wf.product.model, wf.product.mainCategory);
              return {
                status: 'success',
                matchTier: requestedMeta ? 'ALTERNATIVE_MATCH' : 'SUGGESTED',
                confidenceScore: 96,
                product: wf.product,
                alternatives,
                source: wf.source,
                savedToDb: Boolean(wf.savedToDb),
                ...itemFields,
                identifiedModel: wf.product.model,
                ...(requestedMeta ? { evidence: { matchType: 'ALTERNATIVE_FALLBACK', ...requestedMeta } } : {})
              };
            }
          } catch (wfErr) {
            console.warn(`  ⚠️ [Web-First Pipeline] Falling back to scored DB candidates for "${b.name}": ${wfErr.message}`);
          }
        }

        let fallbackUnimaged = null;
        for (const { cand, label } of rankedCandidates) {
          const catalogRef = b.products.find(p => String(p.model || '').toLowerCase().trim() === String(cand.model || '').toLowerCase().trim()) || cand;
          const rawImg = catalogRef.imageUrl || cand.imageUrl || (cand.images && cand.images[0]) || '';
          const isTrustedMirrorOrOfficialImg = Boolean(rawImg) && !isBadOrLogoUrl(rawImg)
            && /(?:supabase\.co\/storage|rahaoman\.com\/wp-content\/uploads|hadid\.com\/assets\/img\/products|media\.homecentre\.com|assets\.danubehome\.com)/i.test(rawImg);
          const imgOk = Boolean(rawImg) && !isBadOrLogoUrl(rawImg)
            && (isTrustedMirrorOrOfficialImg || await Promise.race([verifyImageUrl(rawImg, catalogRef.officialProductUrl || catalogRef.websiteUrl || ''), new Promise(r => setTimeout(() => r(false), 4500))]));

          const isArchitonicEntry = /architonic\.com/i.test(rawImg) || /architonic\.com/i.test(catalogRef.websiteUrl || catalogRef.productUrl || '') || /#\d+\s*$/.test(String(cand.model || ''));
          const needsOfficialRefresh = hasKnownOfficialSite && !catalogRef.officialRefreshedAt && (!imgOk || isArchitonicEntry);

          if (!imgOk || needsOfficialRefresh) {
            const liveMerged = await resolveAndMergeLiveProduct({
              req,
              brand: b.name,
              model: cand.model,
              boqDescription: enrichedDesc,
              directUrl: isArchitonicEntry ? '' : (catalogRef.officialProductUrl || catalogRef.productUrl || catalogRef.websiteUrl || ''),
              localBrand: b,
              categoryHint: cand.mainCategory || catConfig.label,
              subCategoryHint: cand.subCategory || idSubCatOpt,
              familyHint: cand.family || '',
              providerModel,
              currentImageUrl: imgOk ? rawImg : '',
              currentDescription: cand.description || '',
              currentPrice: cand.price || 0,
              currentCurrency: cand.currency || 'USD',
              persistToCatalog: true,
              skipLlm: quotaExhaustedOpt,
              preferOfficialRefresh: needsOfficialRefresh,
              currentImageVerified: imgOk
            });

            if (liveMerged.rawImageUrl && !isBadOrLogoUrl(liveMerged.rawImageUrl)) {
              const upgradedFromOfficial = liveMerged.rawImageUrl !== rawImg;
              console.log(`  ✨ [VE Priority ${label}] Matched "${liveMerged.model || cand.model}" from Priority Brand "${b.name}"${upgradedFromOfficial ? ` (refreshed live from ${b.name} official site!)` : ''}`);
              catalogRef.officialRefreshedAt = catalogRef.officialRefreshedAt || new Date().toISOString();
              if (upgradedFromOfficial) {
                catalogRef.imageUrl = liveMerged.rawImageUrl;
                catalogRef.description = liveMerged.description || catalogRef.description;
                catalogRef.websiteUrl = liveMerged.websiteUrl || catalogRef.websiteUrl;
                catalogRef.officialProductUrl = liveMerged.websiteUrl || catalogRef.officialProductUrl;
              }
              const alternatives = await getFormattedAlternatives(b.name, liveMerged.model || cand.model, liveMerged.mainCategory);
              return {
                status: 'success',
                matchTier: requestedMeta ? 'ALTERNATIVE_MATCH' : 'SUGGESTED',
                product: {
                  ...cand,
                  brand: b.name,
                  brandLogo: liveMerged.brandLogo || b.logo || '',
                  model: decodeHtmlEntities(liveMerged.model || cand.model),
                  imageUrl: liveMerged.imageUrl,
                  websiteUrl: liveMerged.websiteUrl,
                  productUrl: liveMerged.websiteUrl,
                  price: liveMerged.price,
                  currency: liveMerged.currency,
                  family: liveMerged.family,
                  mainCategory: liveMerged.mainCategory,
                  subCategory: liveMerged.subCategory,
                  description: decodeHtmlEntities(liveMerged.description),
                  finishes: resolveItemFinishes({
                    brand: b.name,
                    model: liveMerged.model || cand.model,
                    description: liveMerged.description || enrichedDesc,
                    category: liveMerged.mainCategory,
                    finishes: cand.finishes
                  })
                },
                alternatives,
                source: upgradedFromOfficial ? `${sourceTag}+official-refresh` : sourceTag,
                ...itemFields,
                identifiedModel: decodeHtmlEntities(liveMerged.model || cand.model),
                ...(requestedMeta ? { evidence: { matchType: 'ALTERNATIVE_FALLBACK', ...requestedMeta } } : {}),
                ...(quotaExhaustedOpt ? { llmQuotaFallback: true } : {})
              };
            }
            catalogRef.officialRefreshedAt = catalogRef.officialRefreshedAt || new Date().toISOString();
            if (!imgOk) {
              console.warn(`  ⚠️ [VE Priority Dead Image Skip] "${b.name} - ${cand.model}" image failed verification and could not be rescued; trying next candidate...`);
              if (!fallbackUnimaged) fallbackUnimaged = { cand, brand: b };
              continue;
            }
          }

          if (imgOk) {
            matchedProduct = cand;
            matchedBrandObj = b;
            console.log(`  ✨ [VE Priority ${label}] Matched "${matchedProduct.model}" from Priority Brand "${b.name}"`);
            break;
          }
        }

        if (matchedProduct && matchedBrandObj) break;
        if (!matchedProduct && fallbackUnimaged) {
          matchedProduct = fallbackUnimaged.cand;
          matchedBrandObj = fallbackUnimaged.brand;
          matchedProduct = { ...matchedProduct, _deadImageCleared: true };
        }
      }

      if (!matchedProduct || !matchedBrandObj) return null;

      const rawImg = matchedProduct._deadImageCleared
        ? ''
        : (matchedProduct.imageUrl || (matchedProduct.images && matchedProduct.images[0]) || '');
      const safeImg = (rawImg && !isBadOrLogoUrl(rawImg)) ? toProxiedImageUrl(req, rawImg) : '';
      const cleanModel = decodeHtmlEntities(matchedProduct.model);
      const cleanDesc = decodeHtmlEntities(matchedProduct.description || '');
      const alternatives = await getFormattedAlternatives(matchedBrandObj.name, cleanModel, matchedProduct.mainCategory || catConfig.label);

      const normPriorityCat = normalizeCatalogCategory({
        model: cleanModel,
        mainCategory: matchedProduct.mainCategory || matchedProduct.category || catConfig.label,
        subCategory: matchedProduct.subCategory || idSubCatOpt || '',
        family: matchedProduct.family || '',
        description: cleanDesc
      });

      return {
        status: 'success',
        matchTier: requestedMeta ? 'ALTERNATIVE_MATCH' : 'SUGGESTED',
        product: {
          ...matchedProduct,
          brand: matchedBrandObj.name,
          brandLogo: matchedBrandObj.logo || '',
          model: cleanModel,
          description: cleanDesc,
          imageUrl: safeImg,
          mainCategory: normPriorityCat.mainCategory,
          subCategory: normPriorityCat.subCategory,
          finishes: resolveItemFinishes({
            brand: matchedBrandObj.name,
            model: cleanModel,
            description: cleanDesc || enrichedDesc,
            category: normPriorityCat.mainCategory,
            finishes: matchedProduct.finishes
          })
        },
        alternatives,
        source: sourceTag,
        ...itemFields,
        identifiedModel: cleanModel,
        ...(requestedMeta ? { evidence: { matchType: 'ALTERNATIVE_FALLBACK', ...requestedMeta } } : {}),
        ...(quotaExhaustedOpt ? { llmQuotaFallback: true } : {})
      };
    };

    // ── LANE C: EARLY ARCHITECTURAL FITOUT INTERCEPTOR (Zero LLM calls when Fitout DB applies) ──
    const isFitoutBrandSpecified = Boolean(preSpecifiedBrand?.brand && /^(jotun|knauf|tarkett|armstrong|optima|dormakaba|grohe|duravit|franke|signify|philips|zumtobel|vescom|autex|phifer|somfy|national\s*paints|dulux|berger|rak\s*ceramics|saint[\s-]?gobain)$/i.test(preSpecifiedBrand.brand.trim()));
    if ((!hasExplicitBrandLock || isFitoutBrandSpecified) && (isScopeFitout || furnishingCatPrecheck === 'fitoutArchitectural')) {
      console.log(`\n🏗️ [VE Lane C: Early Fitout Interceptor] Routing "${description}" (${isScopeFitout ? 'Scope: FITOUT' : furnishingCatPrecheck}) directly to internal Fitout DB...`);
      try {
        const fitoutRes = await resolveFitoutCatalogMatch(req, enrichedDesc, req.body.tier || req.body.budgetTier || 'mid', 'google', providerModel, { skipLlm: true, unitHint: unit || '' });
        if (fitoutRes) {
          return res.json({
            ...fitoutRes,
            alternatives: [],
            source: 'fitout-hybrid-early'
          });
        }
        // A fit-out line whose item the catalogue does not have (a bathtub, a fire hose reel): said
        // so, rather than a furniture brand's product or the least bad fit-out item.
        if (isScopeFitout) {
          const item = fitoutHeadline(description) || 'item';
          console.log(`  🚫 [VE Lane C] No fit-out item fits "${item}".`);
          return res.json({
            status: 'no_match',
            isFitout: true,
            message: `No ${item.toLowerCase()} in the fit-out catalogue.`,
            source: 'fitout-hybrid-early'
          });
        }
      } catch (fitoutErr) {
        console.warn('  ⚠️ [VE Lane C Early Fitout Warning]:', fitoutErr.message);
      }
    }

    // ── LANE C2: VERIFIED COMMERCIAL APPLIANCE / WASHROOM SEED FAST-PATH (Even when brand like Super General / LG / OSIM is explicitly named) ──
    if (furnishingCatPrecheck === 'commercialAppliances' || furnishingCatPrecheck === 'washroomAccessories') {
      const tierReq = req.body.tier || req.body.budgetTier || 'mid';
      const earlySeedHit = matchCommercialEquipmentSeed(effectiveMatchDesc, furnishingCatPrecheck, tierReq);
      if (earlySeedHit && !earlySeedHit.requiresLiveDiscovery && earlySeedHit.imageUrl && !isBadOrLogoUrl(earlySeedHit.imageUrl)) {
        const earlyEquipRes = await resolveLocalPriorityAlternative('category-priority-accessory', null, { llmQuotaExhausted: false });
        if (earlyEquipRes && earlyEquipRes.status === 'success') {
          return res.json(earlyEquipRes);
        }
      }
    }

    // ── LANE D: UNIFIED WEB-FIRST GROUNDED + PRIORITY CATALOG MATCH FOR UNBRANDED FURNITURE ──
    if (
      !hasExplicitBrandLock &&
      !hasExplicitMarketplaceUrlEarly &&
      normalizedImageAssets.length === 0 &&
      furnishingCatPrecheck &&
      !isNonFurnitureEquipOrAcc &&
      furnishingCatPrecheck !== 'fitoutArchitectural'
    ) {
      let fastHybridPayload = await resolveLocalPriorityAlternative('category-priority-hybrid', null, { llmQuotaExhausted: false });
      // none of the line's item among the partner brands: their closest item, said so
      const nearKinds = itemTypeSearch(lineItem.itemType).near;
      if (!(fastHybridPayload && fastHybridPayload.status === 'success') && nearKinds.length) {
        fastHybridPayload = await resolveLocalPriorityAlternative('category-priority-hybrid', null, { llmQuotaExhausted: false, itemKinds: nearKinds });
      }
      if (fastHybridPayload && fastHybridPayload.status === 'success') {
        delete fastHybridPayload.llmQuotaFallback;
        return res.json(fastHybridPayload);
      }
    }

    // ── LANE E: FAST-PATH WASHROOM EQUIPMENT (Bobrick), COMMERCIAL APPLIANCES & MARKETPLACE ACCESSORIES ──
    if (!hasExplicitBrandLock && !hasExplicitMarketplaceUrlEarly && normalizedImageAssets.length === 0 && isNonFurnitureEquipOrAcc) {
      const fastAccessoryPayload = await resolveLocalPriorityAlternative('category-priority-accessory', null, { llmQuotaExhausted: false });
      if (fastAccessoryPayload && fastAccessoryPayload.status === 'success') {
        return res.json(fastAccessoryPayload);
      }
    }

    let lensCandidates = [];
    if (imageUrl || normalizedImageAssets.length > 0 || (Array.isArray(clientLensCandidates) && clientLensCandidates.length > 0)) {
      lensCandidates = await gatherLensVisualEvidence({
        imageUrl: imageUrl || '',
        imageAssets: normalizedImageAssets,
        clientLensCandidates,
        allLocalBrands
      });
    }

    let llmQuotaExhausted = false;
    let identityResult;
    try {
      identityResult = await veMatchAuto(enrichedDesc, providerModel, normalizedImageAssets, availableBrandNames, allLocalBrands, { hospitality, lensCandidates });
    } catch (veAutoErr) {
      const msg = String(veAutoErr?.message || '');
      if (veAutoErr?.allModelsExhausted || /429|503|quota|spending cap|rate-limit|resource_exhausted|high demand|overloaded|unavailable|timed out|timeout|aborted|all google/i.test(msg)) {
        llmQuotaExhausted = true;
        console.warn(`  ⚡ [VE Auto-Detect Local Fallback] LLM unavailable/throttled (${msg.slice(0, 90)}). Falling back deterministically to local Category Priority catalog for "${effectiveMatchDesc.slice(0, 50)}..."`);
        identityResult = { status: 'fallback_local', brand: 'Generic', model: '', mainCategory: '', subCategory: '' };
      } else {
        throw veAutoErr;
      }
    }

    let exactMissRequestedMeta = null;

    if (identityResult && identityResult.matchTier === 'EXACT_MATCH'
      && !hasScreenSizeConflict(enrichedDesc, `${identityResult.model || ''} ${identityResult.product?.model || ''} ${identityResult.description || ''}`)) {
      const imageVerif = verifyImagePairing({
        rowBoundingBox,
        imageAssets: normalizedImageAssets,
        ocrTokens,
        matchedProduct: identityResult.product || identityResult
      });

      const matchedBrandName = identityResult.brand || identityResult.product?.brand || 'Contract Manufacturer';
      const matchedBrandObj = findBrandInCatalog(matchedBrandName, allLocalBrands)
        || allLocalBrands.find(b => b.name && b.name.toLowerCase().trim() === matchedBrandName.toLowerCase().trim());
      const identityModel = identityResult.model || identityResult.product?.model || '';
      const rawSiteUrl = identityResult.websiteUrl || identityResult.productUrl || identityResult.product?.websiteUrl || '';
      const rawImg = identityResult.imageUrl || identityResult.product?.imageUrl || '';
      const boqCropFallback = imageVerif.selectedImage || (normalizedImageAssets[0]?.url) || '';
      const isCatalogBackedExact = Boolean(matchedBrandObj && (
        identityResult.evidence?.matchType === 'DETERMINISTIC_CATALOG_EXACT'
        || rawImg
        || rawSiteUrl
      ));

      const liveMerged = await resolveAndMergeLiveProduct({
        req,
        brand: matchedBrandName,
        model: identityModel,
        boqDescription: enrichedDesc,
        directUrl: rawSiteUrl,
        localBrand: matchedBrandObj,
        categoryHint: identityResult.mainCategory || identityResult.product?.mainCategory || '',
        subCategoryHint: identityResult.subCategory || identityResult.product?.subCategory || '',
        familyHint: identityResult.family || identityResult.product?.family || '',
        providerModel,
        currentImageUrl: rawImg,
        currentDescription: identityResult.description || identityResult.product?.description || '',
        currentPrice: identityResult.price || identityResult.product?.price || 0,
        currentCurrency: identityResult.currency || identityResult.product?.currency || 'USD',
        fallbackBoqImageUrl: boqCropFallback,
        persistToCatalog: Boolean(matchedBrandName && !/^(amazon|noon|desertcart|ubuy|marketplace|ikea|homedepot|generic|unknown|local)$/i.test(matchedBrandName)),
        skipLlm: llmQuotaExhausted
      });

      // Only return EXACT_MATCH if backed by our local DB OR verified live scrape from official site / Architonic!
      // Otherwise fall through to our verified local partner alternatives rather than returning an un-imaged empty stub.
      if (isCatalogBackedExact || liveMerged.verifiedLiveScrape) {
        const resolvedImg = liveMerged.imageUrl || toProxiedImageUrl(req, boqCropFallback) || '';
        const finalExactModel = liveMerged.model || identityModel;
        const equipSeed = isNonFurnitureEquipOrAcc
          ? matchCommercialEquipmentSeed(effectiveMatchDesc, furnishingCatPrecheck, req.body.tier || req.body.budgetTier || 'mid')
          : null;
        const resolvedExactPrice = (parseFloat(liveMerged.price) > 0)
          ? liveMerged.price
          : (equipSeed?.price || 0);
        const resolvedExactCurrency = (parseFloat(liveMerged.price) > 0)
          ? liveMerged.currency
          : (equipSeed ? (equipSeed.currency || 'OMR') : liveMerged.currency);
        const alternatives = await getFormattedAlternatives(matchedBrandName, finalExactModel, liveMerged.mainCategory);

        return res.json({
          status: 'success',
          matchTier: 'EXACT_MATCH',
          confidenceScore: identityResult.confidenceScore || 100,
          product: {
            brand: matchedBrandObj?.name || matchedBrandName,
            brandLogo: liveMerged.brandLogo || identityResult.brandLogo || matchedBrandObj?.logo || '',
            model: finalExactModel,
            family: liveMerged.family,
            mainCategory: liveMerged.mainCategory,
            subCategory: liveMerged.subCategory,
            price: resolvedExactPrice,
            currency: resolvedExactCurrency,
            imageUrl: resolvedImg,
            websiteUrl: liveMerged.websiteUrl,
            productUrl: liveMerged.websiteUrl,
            supplierReferences: identityResult.supplierReferences || identityResult.product?.supplierReferences || [],
            description: liveMerged.description,
            finishes: resolveItemFinishes({
              brand: matchedBrandObj?.name || matchedBrandName,
              model: finalExactModel,
              description: liveMerged.description || enrichedDesc,
              category: liveMerged.mainCategory,
              finishes: liveMerged.finishes || equipSeed?.finishes || identityResult.finishes || identityResult.product?.finishes
            })
          },
          alternatives,
          brandCreated: Boolean(!matchedBrandObj && liveMerged.persistedBrandObj),
          newBrand: liveMerged.persistedBrandObj || matchedBrandObj || null,
          source: isCatalogBackedExact ? 'local-database' : 'live-web-scraped-and-saved',
          evidence: identityResult.evidence || {
            matchType: isCatalogBackedExact ? 'DETERMINISTIC_EXACT_SHORTCIRCUIT' : 'LIVE_WEB_SCRAPED_EXACT',
            matchedTokens: [matchedBrandName, finalExactModel]
          },
          imageVerification: imageVerif
        });
      }

      // The BOQ itself names a maker we carry and a specific model: that is the item. It could not
      // be confirmed online, so it keeps the BOQ's own picture and words instead of being swapped
      // for a similar product of another maker.
      const specifiedByBoq = identityResult.evidence?.matchType === 'DETERMINISTIC_SPECIFICATION_EXACT'
        && identityModel && matchedBrandObj && isGenuineContractBrand(matchedBrandObj.name, allLocalBrands);
      if (specifiedByBoq) {
        console.log(`  📌 [VE Exact-Match As Specified] "${matchedBrandObj.name} - ${identityModel}" named in the BOQ; kept as specified (not verified online).`);
        const alternatives = await getFormattedAlternatives(matchedBrandObj.name, identityModel, liveMerged.mainCategory);
        return res.json({
          status: 'success',
          matchTier: 'EXACT_MATCH',
          confidenceScore: 95,
          product: {
            brand: matchedBrandObj.name,
            brandLogo: liveMerged.brandLogo || matchedBrandObj.logo || identityResult.brandLogo || '',
            model: identityModel,
            family: liveMerged.family || identityResult.family || '',
            mainCategory: liveMerged.mainCategory || identityResult.mainCategory || '',
            subCategory: liveMerged.subCategory || identityResult.subCategory || '',
            price: liveMerged.price || 0,
            currency: liveMerged.currency || 'USD',
            imageUrl: liveMerged.imageUrl || toProxiedImageUrl(req, boqCropFallback) || '',
            websiteUrl: liveMerged.websiteUrl || rawSiteUrl || matchedBrandObj.websiteUrl || '',
            productUrl: liveMerged.websiteUrl || rawSiteUrl || matchedBrandObj.websiteUrl || '',
            supplierReferences: identityResult.supplierReferences || [],
            description: effectiveMatchDesc,
            finishes: resolveItemFinishes({ brand: matchedBrandObj.name, model: identityModel, description: effectiveMatchDesc, category: liveMerged.mainCategory })
          },
          alternatives,
          brandCreated: false,
          newBrand: matchedBrandObj,
          source: 'boq-specified',
          evidence: { ...identityResult.evidence, matchType: 'BOQ_SPECIFIED_EXACT', matchedTokens: [matchedBrandObj.name, identityModel] },
          imageVerification: imageVerif
        });
      }

      console.log(`  🔄 [VE Exact-Match Unverified] "${matchedBrandName} - ${identityModel}" not found in local DB, official site, or Architonic. Falling back to verified local partner alternatives...`);
      exactMissRequestedMeta = { requestedBrand: matchedBrandName, requestedModel: identityModel };
    }

    let identifiedModel = (identityResult && identityResult.model) ? identityResult.model.trim() : enrichedDesc;
    let identifiedBrand = (identityResult && identityResult.brand) ? identityResult.brand.trim() : 'Generic';
    const identifiedCategory = (identityResult && identityResult.mainCategory) ? identityResult.mainCategory.trim() : '';
    const identifiedSubCategory = (identityResult && identityResult.subCategory) ? identityResult.subCategory.trim() : '';

    // Deterministic override if specification text or URL explicitly named an authentic manufacturer and model
    const explicitDetails = extractSpecifiedProductDetails(enrichedDesc, allLocalBrands);
    if (explicitDetails && explicitDetails.brand && isGenuineContractBrand(explicitDetails.brand, allLocalBrands)) {
      if (identifiedBrand.toLowerCase() !== explicitDetails.brand.toLowerCase()) {
        console.log(`🎯 [VE Auto-Detect Specified Brand Override] Specification explicitly specified "${explicitDetails.brand}". Overriding initial detection "${identifiedBrand}".`);
        identifiedBrand = explicitDetails.brand;
      }
      if (explicitDetails.url && !identityResult.productUrl) {
        identityResult.productUrl = explicitDetails.url;
      }
      if (explicitDetails.model && (!identifiedModel || identifiedModel.length < 3 ||
        identifiedModel === enrichedDesc || llmQuotaExhausted ||
        identifiedModel.toLowerCase().includes('moonako') ||
        identifiedModel.toLowerCase().includes('moodie') ||
        identifiedModel.toLowerCase().includes('arabesque') ||
        identifiedModel === '06-Moonako' || identifiedModel.includes('moonako-') ||
        NON_BRAND_MODEL_WORDS.has(identifiedModel.toLowerCase()))) {
        console.log(`🎯 [VE Auto-Detect Specified Model Override] Extracted authentic model "${explicitDetails.model}" from specification.`);
        identifiedModel = explicitDetails.model;
      }
    }

    // Resolve the canonical brand to prevent duplicate brand files, model-to-brand hallucinations, etc.
    const resolvedBrand = resolveCanonicalBrand(identifiedBrand, identifiedModel, allLocalBrands);
    const canonicalBrand = resolvedBrand.brand;
    const localBrand = resolvedBrand.brandObj;

    console.log(`  🎯 [VE Auto-Detect Endpoint] Detected: ${identifiedBrand} (Canonical: ${canonicalBrand}) → "${identifiedModel}" (Category: ${identifiedCategory} / ${identifiedSubCategory})`);

    let isGenericBrand = !canonicalBrand || ['generic', 'not specified', 'unknown'].includes(canonicalBrand.toLowerCase());
    let isMarketplace = /^(amazon|noon|desertcart|ubuy|marketplace|ikea|homedepot)/i.test(canonicalBrand);

    // 🛡️ Guard against erroneous Marketplace assignment on Commercial Office Furniture
    const isCommercialFurniture = !isNonFurnitureEquipOrAcc && (
      /\b(chair|seating|stool|desk|workstation|table|sofa|couch|lounge|cabinet|credenza|storage|filing|pod|booth|boardroom)\b/i.test(enrichedDesc) ||
      /(office seating|desk & table|storage|soft furniture)/i.test(identifiedCategory)
    );
    const hasExplicitMarketplaceUrl = /https?:\/\/(www\.)?(amazon|noon|desertcart|ubuy|ikea|homedepot)\./i.test(enrichedDesc);

    if (isMarketplace && isCommercialFurniture && !hasExplicitMarketplaceUrl) {
      console.log(`🛡️ [VE Guard] Intercepted erroneous marketplace match "${canonicalBrand}" for commercial furniture "${identifiedModel}". Re-routing to preferred commercial catalog...`);
      isMarketplace = false;
      isGenericBrand = true;
    }

    const isUnbrandedSpec = /^(local|local-uae|local uae|far east|fareast|custom|unbranded|sample)/i.test(enrichedDesc.trim()) ||
      /\b(local-uae|far east)\b/i.test(enrichedDesc) ||
      NON_BRAND_MODEL_WORDS.has(identifiedBrand.toLowerCase().trim());
    const isGenuine = isGenuineContractBrand(canonicalBrand, allLocalBrands);

    const targetBucket = getArchetypeBucket(enrichedDesc);
    const hasExplicitBrandInDesc = canonicalBrand && !isGenericBrand && canonicalBrand.length > 2
      && enrichedDesc.toLowerCase().includes(canonicalBrand.toLowerCase());
    const isFitoutBrandDetected = isScopeFitout || (canonicalBrand && (canonicalBrand.toLowerCase().trim() === 'fitout v2' || canonicalBrand.toLowerCase().includes('fitout')));
    const isUnbrandedArchitecturalFitout = (furnishingCatPrecheck === 'fitoutArchitectural' || isScopeFitout) && !hasExplicitBrandInDesc;

    // 🏗️ ARCHITECTURAL FITOUT INTERCEPTOR (Handles both FitOut V2 detections and unbranded Plan Fitout items)
    if (isFitoutBrandDetected || isUnbrandedArchitecturalFitout) {
      console.log(`\n🏗️ [VE Auto-Detect Fitout Interceptor] Routing "${description}" (${isFitoutBrandDetected ? canonicalBrand : furnishingCatPrecheck}) to internal Fitout DB...`);
      try {
        const fitoutRes = await resolveFitoutCatalogMatch(req, enrichedDesc, req.body.tier || req.body.budgetTier || 'mid', 'google', providerModel, { skipLlm: llmQuotaExhausted, unitHint: unit || '' });
        if (fitoutRes) {
          return res.json({
            ...fitoutRes,
            alternatives: [],
            source: isFitoutBrandDetected ? 'local-database' : 'category-priority-fitout'
          });
        }
      } catch (fitoutErr) {
        console.error('  ❌ [VE Auto-Detect Fitout Interceptor Error]:', fitoutErr.message);
      }
    }

    // Post-LLM fallback / Alternative Matcher when LLM path ran for Branded, Image-bearing, or Unknown specs
    // If Exact-Match Short-Circuit checked local DB + official site + Architonic and found no verifiable page,
    // immediately fall back to our verified local partner alternatives!
    if (exactMissRequestedMeta) {
      const altPayload = await resolveLocalPriorityAlternative('ve-alternative-fallback', exactMissRequestedMeta, {
        identifiedModel,
        identifiedCategory,
        identifiedSubCategory,
        llmQuotaExhausted
      });
      if (altPayload) {
        return res.json(altPayload);
      }
    }

    // ── CATEGORY-PRIORITY GOVERNANCE FOR UNBRANDED SPECS ──
    // When the BOQ row has NO explicit manufacturer written in the specification, honor the user's
    // VE_CATEGORY_CONFIG preferred brand order (e.g. B&T Design for Soft Seating / Coffee Tables,
    // Pedrali for Dining / Outdoor, Sedus Stoll for Classroom, NARBUTAS for Desking / Task / Storage)
    // instead of letting the LLM drift every category to a single default brand.
    const catCfgPre = VE_CATEGORY_CONFIG[furnishingCatPrecheck] || null;
    let driftedFromCategoryPriority = false;
    if (
      catCfgPre &&
      !explicitDetails?.brand &&
      !hasExplicitBrandInDesc &&
      !hasExplicitMarketplaceUrl &&
      !isNonFurnitureEquipOrAcc &&
      furnishingCatPrecheck !== 'fitoutArchitectural'
    ) {
      const rawLaneBrands = hospitality
        ? hospitalityPriority(furnishingCatPrecheck, catCfgPre.priorityBrands || [])
        : (catCfgPre.priorityBrands || []);
      const availablePreferred = rawLaneBrands
        .filter(name => !/\bstructure\s*test\b/i.test(name))
        .map(name => findBrandInCatalog(name, allLocalBrands))
        .filter(b => b && Array.isArray(b.products) && b.products.length > 0);
      const topPreferredBrand = availablePreferred[0];
        if (topPreferredBrand) {
          const topNameNorm = topPreferredBrand.name.toLowerCase().trim();
          const chosenNorm = String(canonicalBrand || '').toLowerCase().trim();
          if (chosenNorm !== topNameNorm) {
            driftedFromCategoryPriority = true;
            console.log(`  🧭 [VE Category Priority Guard] Unbranded "${catCfgPre.label}" item drifted to "${canonicalBrand || 'none'}"; enforcing preferred partner sequence starting with "${topPreferredBrand.name}".`);
          }
        }
      } else if (
        isNonFurnitureEquipOrAcc &&
        !explicitDetails?.brand &&
        !hasExplicitBrandInDesc &&
        !hasExplicitMarketplaceUrl &&
        localBrand
      ) {
        // Prevent image-bearing unbranded appliances, washroom items, or loose accessories from drifting to a furniture catalog brand
        driftedFromCategoryPriority = true;
        console.log(`  🧭 [VE Non-Furniture Guard] Unbranded "${furnishingCatPrecheck}" item drifted to furniture brand "${canonicalBrand}"; routing to commercial/marketplace equipment.`);
      }

    // ── FALLBACK STRATEGY: IF NO CONTRACT MANUFACTURER IS DETECTED OR SPEC IS EXPLICITLY UNBRANDED ──
    // Auto-categorize into Furnishing Categories & match via User's Priority Brand Sequence
    if (!isGenuine || isGenericBrand || isUnbrandedSpec || driftedFromCategoryPriority) {
      if (hasExplicitMarketplaceUrl) {
        console.log(`🛒 [VE Auto-Detect] Explicit marketplace URL detected in specification. Fetching live product for "${identifiedModel || enrichedDesc}"...`);
        const marketplaceHit = await veGetProductDetails(canonicalBrand || 'Amazon', identifiedModel || enrichedDesc, providerModel, identityResult.productUrl || explicitDetails?.url, 'Accessories');
        if (marketplaceHit && marketplaceHit.status === 'success' && marketplaceHit.product) {
          const p = marketplaceHit.product;
          let liveImg = p.imageUrl || '';
          if (!liveImg || liveImg.includes('localhost')) {
            liveImg = await fetchLiveProductImage(canonicalBrand || 'Amazon', p.model || identifiedModel, explicitDetails?.url || identityResult.productUrl);
          }
          const catNorm = classifyContractCategory('Furniture', 'Storage', p.model || identifiedModel, p.description || enrichedDesc);
          const cleanDesc = cleanTechnicalDescription(p.description || enrichedDesc, canonicalBrand || 'Amazon', p.model || identifiedModel);
          const proxyBase = getProxyBase(req);
          let proxiedImageUrl = liveImg;
          if (proxiedImageUrl && proxiedImageUrl.startsWith('https://') && !proxiedImageUrl.includes('image-proxy')) {
            proxiedImageUrl = `${proxyBase}${encodeURIComponent(proxiedImageUrl)}`;
          }

          return res.json({
            status: 'success',
            product: {
              ...p,
              brand: 'Amazon',
              model: decodeHtmlEntities(p.model || identifiedModel || 'Mobile Cart'),
              mainCategory: catNorm.mainCategory,
              subCategory: catNorm.subCategory,
              imageUrl: proxiedImageUrl,
              brandLogo: 'https://upload.wikimedia.org/wikipedia/commons/a/a9/Amazon_logo.svg',
              description: decodeHtmlEntities(cleanDesc),
              websiteUrl: explicitDetails?.url || identityResult.productUrl || p.websiteUrl || ''
            },
            source: 'amazon-on-the-fly',
            identifiedModel
          });
        }
      }

      const priorityPayload = await resolveLocalPriorityAlternative('category-priority-match', null, {
        identifiedModel,
        identifiedCategory,
        identifiedSubCategory,
        llmQuotaExhausted
      });
      if (priorityPayload) {
        return res.json(priorityPayload);
      }
    }

    // ── STAGE 2: LOCAL DB CACHE LOOKUP (Instant Zero-Latency) ──────────────────
    if (localBrand && localBrand.products && localBrand.products.length > 0) {
      const stage2Products = localBrand.products.filter(p => !isScrapedChromeEntry(p) && !isArchetypeConflict(enrichedDesc, p));
      console.log(`  🔍 [VE Auto-Detect Stage 2] Searching for "${identifiedModel}" in local cache (Brand: ${canonicalBrand}, Category Hint: ${identifiedCategory}, Eligible: ${stage2Products.length}/${localBrand.products.length})...`);

      // 2.1: Exact Model Match by Name
      const cleanIdModel = String(identifiedModel || '').replace(/\s*#\d+\s*$/, '').toLowerCase().trim();
      const exactHit = stage2Products.find(p => p.model && String(p.model).replace(/\s*#\d+\s*$/, '').toLowerCase().trim() === cleanIdModel);
      let best = exactHit || null;

      // 2.2: High-Confidence Semantic Vector Match (with strict Series Anti-Collapse & Sub-Archetype Guard)
      const STAGE2_STOP_WORDS = new Set(['chair', 'chairs', 'table', 'tables', 'desk', 'desks', 'sofa', 'sofas', 'lounge', 'armchair', 'stool', 'stools', 'bench', 'cabinet', 'storage', 'office', 'meeting', 'conference', 'visitor', 'guest', 'task', 'swivel', 'executive', 'manager', 'staff', 'medium', 'high', 'low', 'back', 'black', 'white', 'grey', 'gray', 'blue', 'red', 'green', 'mesh', 'fabric', 'leather', 'wood', 'metal', 'base', 'star', 'legs', 'castors', 'armrest', 'armrests', 'series', 'model', 'collection', 'furniture', 'system', 'modular', 'with', 'and', 'for', 'the']);
      const idSeriesTokens = cleanIdModel.split(/[\s\-_\/]+/).filter(t => t.length >= 3 && !STAGE2_STOP_WORDS.has(t));
      const descLowerForSub = enrichedDesc.toLowerCase();
      const specWantsVisitor = /\b(visitor\s+chair|guest\s+chair|cantilever|4[\s-]?leg|sled\s+base|star\s+base.*visitor)\b/i.test(descLowerForSub);
      const specWantsTask = /\b(task\s+chair|swivel\s+task|ergonomic.*task|synchro|operator\s+chair|staff\s+chair)\b/i.test(descLowerForSub) && !specWantsVisitor;

      if (!best && stage2Products.length > 0) {
        try {
          const semanticResults = await findSemanticMatches({
            description: enrichedDesc,
            brandName: canonicalBrand,
            products: stage2Products,
            category: identifiedCategory,
            topK: 1
          });
          if (semanticResults && semanticResults.length > 0) {
            const hit = semanticResults[0];
            const isCategoryCompatible = !identifiedCategory || !hit.mainCategory || hit.mainCategory.toLowerCase() === identifiedCategory.toLowerCase() || hit.mainCategory.toLowerCase().includes(identifiedCategory.toLowerCase());
            const subWanted = String(identifiedSubCategory || '').toLowerCase();
            const subHit = String(hit.subCategory || '').toLowerCase();
            const hitModelLower = String(hit.model || '').toLowerCase();
            const isSubMismatch = (subWanted.includes('coffee') && subHit.includes('conference'))
              || (subWanted.includes('conference') && subHit.includes('coffee'))
              || (subWanted.includes('reception') && subHit.includes('conference'))
              || (specWantsVisitor && /\b(task|staff|medium\s+back\s+chair|operator|swivel)\b/i.test(`${hitModelLower} ${subHit}`) && !/\b(visitor|guest|conference|cantilever)\b/i.test(`${hitModelLower} ${subHit}`))
              || (specWantsTask && /\b(visitor|guest|cantilever|dining|cafe)\b/i.test(`${hitModelLower} ${subHit}`) && !/\b(task|swivel|staff)\b/i.test(`${hitModelLower} ${subHit}`));

            // Prevent collapsing distinct specified named models (e.g. "Yukon", "Matel", "Guess") onto an unrelated small-catalog fallback
            const hasSeriesMatch = idSeriesTokens.length === 0 || idSeriesTokens.some(tok => hitModelLower.includes(tok));
            const allowSpecCollapse = !hasExplicitBrandInDesc || hasSeriesMatch || stage2Products.length >= 25;

            if ((hit.exactModelMatch || (hit.confidenceScore >= 78 && allowSpecCollapse)) && isCategoryCompatible && !isSubMismatch && !isArchetypeConflict(enrichedDesc, hit)) {
              best = hit;
              console.log(`  ✨ [VE Auto-Detect Instant Hit] "${best.model}" matched with confidence ${best.confidenceScore}% (${best.exactModelMatch ? 'EXACT MODEL HIT' : 'SPEC MATCH'}) in 1ms`);
            }
          }
        } catch (embErr) {
          console.warn('  ⚠️ [VE Auto-Detect Instant Match Error]:', embErr.message);
        }
      }

      // 2.3: Fallback Fuzzy Lookup only if no distinct named model was missing from a small catalog
      if (!best && stage2Products.length > 5 && (!hasExplicitBrandInDesc || idSeriesTokens.length === 0)) {
        const fuzz = fuzzyFindModel(stage2Products, identifiedModel, identifiedSubCategory || identifiedCategory);
        if (fuzz && !isArchetypeConflict(enrichedDesc, fuzz)) {
          best = fuzz;
        }
      }

      // 2.4: LLM Catalog Disambiguation (only for established multi-product catalogs, resilient to 503/rate-limit spikes)
      if (!best && stage2Products.length > 3 && !llmQuotaExhausted) {
        const modelList = stage2Products.map(p => p.model + (p.subCategory || p.mainCategory ? ` [${p.mainCategory} / ${p.subCategory}]` : '')).filter(Boolean);
        let matchResult = null;
        try {
          matchResult = await veMatchAdvanced(enrichedDesc, canonicalBrand, identifiedSubCategory || identifiedCategory || 'Commercial Furniture', modelList, providerModel);
        } catch (advErr) {
          llmQuotaExhausted = true;
          console.warn(`  ⚡ [VE Auto-Detect Stage 2.4 Fallback] veMatchAdvanced unavailable (${advErr.message?.slice(0, 80)}); using deterministic catalog scorer.`);
        }
        if (matchResult && matchResult.status === 'success' && matchResult.model && matchResult.model !== 'FAILED' && matchResult.model !== 'NO_CATALOG_MATCH') {
          const rawFull = String(matchResult.model).replace(/\s*\[.*\]$/, '').trim().toLowerCase();
          const rawClean = rawFull.replace(/\s*#\d+\s*$/, '').trim();
          const escapeRx = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const wordRx = rawClean.length >= 2 ? new RegExp(`\\b${escapeRx(rawClean)}\\b`, 'i') : null;
          const desiredSub = String(matchResult.subCategory || identifiedSubCategory || '').toLowerCase();

          let topScore = -Infinity;
          for (const cand of stage2Products) {
            if (!cand?.model || isArchetypeConflict(enrichedDesc, cand)) continue;
            const cFull = String(cand.model).toLowerCase().trim();
            const cClean = cFull.replace(/\s*#\d+\s*$/, '').trim();

            let score = 0;
            if (cFull === rawFull || cClean === rawClean) score = 100;
            else if (wordRx && wordRx.test(cClean)) score = 60;
            else if (cClean.startsWith(rawClean) || rawClean.startsWith(cClean)) score = 35;
            else if (cFull.includes(rawFull) || rawFull.includes(cFull) || cClean.includes(rawClean)) score = 15;
            else continue;

            const cSub = String(cand.subCategory || '').toLowerCase();
            const cMain = String(cand.mainCategory || '').toLowerCase();
            if (desiredSub && (cSub.includes(desiredSub) || desiredSub.includes(cSub))) score += 25;
            else if (identifiedCategory && cMain.includes(identifiedCategory.toLowerCase())) score += 10;
            if (parseFloat(cand.price) > 0) score += 5;

            if (score > topScore || (score === topScore && best && String(cand.model).localeCompare(String(best.model)) < 0)) {
              topScore = score;
              best = cand;
            }
          }
          if (best) {
            console.log(`  🧠 [VE Auto-Detect Stage 2.4] veMatchAdvanced selected: "${best.model}"`);
          }
        }
      }

      // 2.5: Deterministic catalog fallback when LLM was unavailable/throttled (ensures known-brand BOQ lines never 500 on 503)
      if (!best && stage2Products.length > 0 && llmQuotaExhausted) {
        const stopTokens = new Set(['chair', 'table', 'desk', 'sofa', 'office', 'ergonomic', 'with', 'adjustable', 'support', 'for', 'and', 'the', 'mesh']);
        const queryTokens = `${identifiedModel} ${enrichedDesc}`
          .toLowerCase()
          .replace(/[^a-z0-9\s-]/g, ' ')
          .split(/\s+/)
          .filter(t => t.length >= 3 && !stopTokens.has(t) && t !== canonicalBrand.toLowerCase());
        let topDetScore = 0;
        for (const cand of stage2Products) {
          if (!cand?.model || isArchetypeConflict(enrichedDesc, cand)) continue;
          const hay = `${cand.model} ${cand.family || ''} ${cand.subCategory || ''} ${cand.mainCategory || ''}`.toLowerCase();
          let s = 0;
          for (const tok of queryTokens) {
            if (hay.includes(tok)) s += (String(cand.model).toLowerCase().includes(tok) ? 10 : 3);
          }
          if (cand.imageUrl) s += 1;
          if (parseFloat(cand.price) > 0) s += 1;
          if (s > topDetScore) {
            topDetScore = s;
            best = cand;
          }
        }
        if (best) {
          console.log(`  ⚡ [VE Auto-Detect Stage 2.5] Deterministic catalog fallback selected: "${best.model}" (score ${topDetScore})`);
        }
      }

      if (best && !isArchetypeConflict(enrichedDesc, best) && (best.imageUrl || (stage2Products.length > 5))) {
        console.log(`  ✨ [VE Auto-Detect Cache Hit] "${best.model}" loaded from local DB.`);

        let verifiedStage2Image = best.imageUrl || (best.images && best.images[0]) || '';
        if (verifiedStage2Image) {
          const stage2ImgOk = !isBadOrLogoUrl(verifiedStage2Image)
            && await Promise.race([verifyImageUrl(verifiedStage2Image, best.officialProductUrl || best.websiteUrl || ''), new Promise(r => setTimeout(() => r(false), 2500))]);
          if (!stage2ImgOk) verifiedStage2Image = '';
        }

        const liveMerged = await resolveAndMergeLiveProduct({
          req,
          brand: canonicalBrand,
          model: best.model,
          boqDescription: enrichedDesc,
          directUrl: best.officialProductUrl || best.productUrl || best.websiteUrl || identityResult.productUrl || '',
          localBrand,
          categoryHint: best.mainCategory || identifiedCategory,
          subCategoryHint: best.subCategory || identifiedSubCategory,
          familyHint: best.family || '',
          providerModel,
          currentImageUrl: verifiedStage2Image,
          currentDescription: best.description || '',
          currentPrice: best.price || 0,
          currentCurrency: best.currency || 'USD',
          persistToCatalog: true,
          skipLlm: llmQuotaExhausted
        });

        const alternatives = await getFormattedAlternatives(canonicalBrand, best.model, liveMerged.mainCategory);

        return res.json({
          status: 'success',
          product: {
            ...best,
            brand: canonicalBrand,
            brandLogo: liveMerged.brandLogo || localBrand.logo || '',
            imageUrl: liveMerged.imageUrl,
            websiteUrl: liveMerged.websiteUrl,
            productUrl: liveMerged.websiteUrl,
            price: liveMerged.price,
            currency: liveMerged.currency,
            family: liveMerged.family,
            mainCategory: liveMerged.mainCategory,
            subCategory: liveMerged.subCategory,
            description: liveMerged.description,
            finishes: resolveItemFinishes({
              brand: canonicalBrand,
              model: best.model,
              description: liveMerged.description || enrichedDesc,
              category: liveMerged.mainCategory,
              finishes: best.finishes
            })
          },
          alternatives,
          source: 'local-database',
          identifiedModel
        });
      }
      console.log(`  📂 [VE Auto-Detect Stage 2] Miss: No local entry for "${identifiedModel}".`);
    }

    // Reject marketing slogans, non-product names, or mismatched TV screen sizes from web discovery
    const SLOGAN_BLACKLIST = /\b(right tools|solutions|welcome|home|featured|contact|about us|cookie|privacy|copyright|all rights reserved|failed|null|undefined|n\/a)\b/i;
    if (identifiedModel && hasScreenSizeConflict(enrichedDesc, identifiedModel)) {
      console.warn(`  🛡️ [Screen Size Guard] Rejected "${canonicalBrand} ${identifiedModel}" — conflicts with requested size in "${enrichedDesc.slice(0, 80)}". Re-verifying via Google Search...`);
      const officialSiteHint = getCanonicalBrandWebsite(canonicalBrand) || '';
      const fixedSizePick = await veMatchSimple(
        `${enrichedDesc} (CRITICAL: MUST match the exact screen size/inches requested in the specification, e.g. 65 inch 4K UHD Smart TV from ${canonicalBrand}. Do NOT return a 27-inch or portable display!)`,
        canonicalBrand,
        [],
        providerModel,
        [],
        { useSearch: true, officialSite: officialSiteHint }
      ).catch(() => null);
      if (fixedSizePick?.status === 'success' && fixedSizePick.model && !hasScreenSizeConflict(enrichedDesc, fixedSizePick.model)) {
        identifiedModel = fixedSizePick.model.trim();
        identityResult.description = fixedSizePick.logic || identityResult.description;
        identityResult.productUrl = '';
        identityResult.imageUrl = '';
      } else {
        // Construct clean exact-spec query model so live enrichment searches for the exact requested size
        const cleanReqModel = effectiveMatchDesc.replace(/^TV\s*[|\-–:]\s*/i, '').trim().slice(0, 65);
        identifiedModel = cleanReqModel || identifiedModel;
        identityResult.productUrl = '';
        identityResult.imageUrl = '';
      }
    }
    const isSloganOrInvalid = !identifiedModel || identifiedModel.length < 3 || SLOGAN_BLACKLIST.test(identifiedModel) || String(identifiedModel).trim().toUpperCase() === 'FAILED';

    const discoveryCandidateUrls = Array.from(new Set([
      explicitDetails?.url && !isMarketplaceUrl(explicitDetails.url) ? explicitDetails.url : '',
      identityResult?.productUrl && !isMarketplaceUrl(identityResult.productUrl) ? identityResult.productUrl : '',
      ...((identityResult?.searchSources || []).map(s => s?.url).filter(Boolean)),
      ...(lensCandidates || []).map(c => c?.url).filter(Boolean)
    ].filter(u => u && /^https?:\/\//i.test(u))));

    // ── STAGE 3: WEB DISCOVERY (Direct Scrape of Search Sources First → Single LLM Fallback Only If Needed) ──
    if (!isSloganOrInvalid && isGenuine && !isGenericBrand && !llmQuotaExhausted) {
      let detailProduct = {
        brand: canonicalBrand,
        model: identifiedModel,
        family: identityResult.family || '',
        mainCategory: identifiedCategory || '',
        subCategory: identifiedSubCategory || '',
        imageUrl: identityResult.imageUrl || '',
        modelGlbUrl: identityResult.modelGlbUrl || '',
        description: identityResult.description || identityResult.logic || '',
        price: parseFloat(identityResult.estimatedPrice) || 0,
        currency: identityResult.currency || 'USD',
        websiteUrl: discoveryCandidateUrls[0] || identityResult.productUrl || ''
      };

      let liveMerged = null;
      if (discoveryCandidateUrls.length > 0 || detailProduct.imageUrl) {
        console.log(`  🌐 [VE Auto-Detect Stage 3 Fast Scrape] Scraping ${discoveryCandidateUrls.length} discovered URL(s) for ${canonicalBrand} ${identifiedModel}...`);
        liveMerged = await resolveAndMergeLiveProduct({
          req,
          brand: canonicalBrand,
          model: detailProduct.model,
          boqDescription: enrichedDesc,
          directUrl: detailProduct.websiteUrl,
          candidateUrls: discoveryCandidateUrls,
          localBrand,
          categoryHint: detailProduct.mainCategory,
          subCategoryHint: detailProduct.subCategory,
          familyHint: detailProduct.family,
          providerModel,
          currentImageUrl: detailProduct.imageUrl,
          currentDescription: detailProduct.description,
          currentPrice: detailProduct.price,
          currentCurrency: detailProduct.currency,
          persistToCatalog: Boolean(!isMarketplace && !isGenericBrand && isGenuine),
          skipLlm: true
        });
      }

      if (!liveMerged || (!liveMerged.verifiedLiveScrape && isBadOrLogoUrl(liveMerged.rawImageUrl)) || hasScreenSizeConflict(enrichedDesc, liveMerged.model || '')) {
        console.log(`  🌐 [VE Auto-Detect Stage 3] Fetching live details for ${canonicalBrand} ${identifiedModel}...`);
        const detailResult = await veGetProductDetails(canonicalBrand, identifiedModel, providerModel, identityResult.productUrl, identifiedCategory);
        if (detailResult.status === 'success' && detailResult.product && detailResult.product.model && !SLOGAN_BLACKLIST.test(detailResult.product.model) && String(detailResult.product.model).trim().toUpperCase() !== 'FAILED' && !hasScreenSizeConflict(enrichedDesc, `${detailResult.product.model} ${detailResult.product.description || ''}`)) {
          const p = detailResult.product;
          const preferredUrl = (explicitDetails?.url && !isMarketplaceUrl(explicitDetails.url)) ? explicitDetails.url : (p.websiteUrl || identityResult.productUrl || '');
          const extraUrls = [...discoveryCandidateUrls, ...((p.searchSources || []).map(s => s?.url).filter(Boolean))];
          detailProduct = { ...detailProduct, ...p };
          liveMerged = await resolveAndMergeLiveProduct({
            req,
            brand: canonicalBrand,
            model: p.model || identifiedModel,
            boqDescription: enrichedDesc,
            directUrl: preferredUrl,
            candidateUrls: extraUrls,
            localBrand,
            categoryHint: p.mainCategory || identifiedCategory,
            subCategoryHint: p.subCategory || identifiedSubCategory,
            familyHint: p.family || '',
            providerModel,
            currentImageUrl: p.imageUrl || detailProduct.imageUrl || '',
            currentDescription: p.description || detailProduct.description || '',
            currentPrice: parseFloat(p.price) || parseFloat(identityResult.estimatedPrice) || 0,
            currentCurrency: p.currency || 'USD',
            persistToCatalog: Boolean(!isMarketplace && !isGenericBrand && isGenuine)
          });
        }
      }

      if (liveMerged) {
        // Rescue missing image on named electronics/appliances (e.g. Super General SGR 170 fridge, LG 65" Smart TV)
        if (isBadOrLogoUrl(liveMerged.rawImageUrl)) {
          const rescuedImg = await Promise.race([
            fetchLiveProductImage(canonicalBrand, `${canonicalBrand} ${liveMerged.model || identifiedModel}`, ''),
            new Promise(r => setTimeout(() => r(''), 5500))
          ]).catch(() => '');
          if (rescuedImg && !isBadOrLogoUrl(rescuedImg)) {
            liveMerged.rawImageUrl = rescuedImg;
            liveMerged.imageUrl = toProxiedImageUrl(req, rescuedImg);
            // Auto-save rescued verified product for genuine brands if not already persisted
            if (!isMarketplace && !isGenericBrand && isGenuine && !liveMerged.persistedBrandObj) {
              const rescuedNorm = normalizeCatalogCategory({
                model: liveMerged.model || detailProduct.model || identifiedModel,
                mainCategory: liveMerged.mainCategory,
                subCategory: liveMerged.subCategory,
                description: liveMerged.description || enrichedDesc
              });
              const rescuedPayload = {
                brand: canonicalBrand,
                model: liveMerged.model || detailProduct.model || identifiedModel,
                family: liveMerged.family || '',
                mainCategory: rescuedNorm.mainCategory,
                subCategory: rescuedNorm.subCategory,
                category: rescuedNorm.mainCategory,
                normalization: { category: rescuedNorm.mainCategory, subCategory: rescuedNorm.subCategory },
                description: liveMerged.description || '',
                price: liveMerged.price || 0,
                currency: liveMerged.currency || 'USD',
                imageUrl: rescuedImg,
                websiteUrl: liveMerged.websiteUrl || getCanonicalBrandWebsite(canonicalBrand) || '',
                productUrl: liveMerged.websiteUrl || getCanonicalBrandWebsite(canonicalBrand) || '',
                officialProductUrl: liveMerged.websiteUrl || getCanonicalBrandWebsite(canonicalBrand) || '',
                verified: true,
                officialRefreshedAt: new Date().toISOString(),
                source: 'VE-WebFirst-Discovery',
                lastUpdated: new Date().toISOString()
              };
              try {
                if (localBrand) {
                  await brandStorage.addProductToBrand(canonicalBrand, localBrand.budgetTier || 'mid', rescuedPayload);
                  liveMerged.persistedBrandObj = localBrand;
                } else {
                  const brandObjNew = {
                    id: Date.now() + Math.floor(Math.random() * 10000),
                    name: canonicalBrand,
                    logo: resolveBrandLogo({ name: canonicalBrand, websiteUrl: rescuedPayload.websiteUrl }, rescuedPayload.websiteUrl),
                    websiteUrl: rescuedPayload.websiteUrl,
                    budgetTier: 'mid',
                    origin: 'VE-WebFirst-Discovery',
                    products: [rescuedPayload],
                    createdAt: new Date().toISOString()
                  };
                  await brandStorage.saveBrand(brandObjNew);
                  liveMerged.persistedBrandObj = brandObjNew;
                }
              } catch (rescueSaveErr) {
                console.warn(`  ⚠️ [Stage 3 Rescue Save Warning]:`, rescueSaveErr.message);
              }
            }
          }
        }
        const newProduct = {
          ...detailProduct,
          brand: canonicalBrand,
          model: liveMerged.model || detailProduct.model || identifiedModel,
          family: liveMerged.family,
          mainCategory: liveMerged.mainCategory,
          subCategory: liveMerged.subCategory,
          description: liveMerged.description,
          price: liveMerged.price,
          currency: liveMerged.currency,
          websiteUrl: liveMerged.websiteUrl,
          productUrl: liveMerged.websiteUrl,
          ...(liveMerged.modelGlbUrl || detailProduct.modelGlbUrl ? { modelGlbUrl: liveMerged.modelGlbUrl || detailProduct.modelGlbUrl } : {}),
          supplierReferences: explicitDetails?.supplierUrls || identityResult.supplierReferences || [],
          lastUpdated: new Date().toISOString(),
          source: 'VE-AI-AutoDetect-Discovery'
        };

        const isJunkStage3Title = /buy\s+or\s+rent.*domain|effective\s+names\s+domain|domain.*for\s+sale|parked\s+domain|names\.co|access\s+denied|403\s+forbidden|404\s+not\s+found/i.test(String(newProduct.model || ''));
        const stage3Usable = !isJunkStage3Title && Boolean(liveMerged.rawImageUrl && !isBadOrLogoUrl(liveMerged.rawImageUrl));
        if (!stage3Usable && !isMarketplace && !isNonFurnitureEquipOrAcc) {
          console.log(`  ⤵️ [VE Auto-Detect Stage 3] "${canonicalBrand} ${newProduct.model}" unverified and without a picture — trying partner catalogue products.`);
          const altFromCatalog = await resolveLocalPriorityAlternative('ve-unverified-fallback', { requestedBrand: canonicalBrand, requestedModel: newProduct.model });
          if (altFromCatalog) return res.json(altFromCatalog);
        }
        console.log(`  ✨ [VE Auto-Detect Stage 3] Discovered live product "${newProduct.model}" for brand "${canonicalBrand}".`);
        const alternatives = await getFormattedAlternatives(canonicalBrand, newProduct.model, liveMerged.mainCategory);
        if (lensCandidates.length > 0 && isUnbrandedSpec) {
          const topLens = lensCandidates[0];
          if (topLens?.url && topLens.url !== newProduct.websiteUrl) {
            alternatives.unshift({
              brand: topLens.brandHint || 'Visual Match',
              model: topLens.title || identifiedModel,
              websiteUrl: topLens.url,
              productUrl: topLens.url,
              imageUrl: topLens.imageUrl || '',
              source: 'Lens Visual Reference'
            });
          }
        }

        return res.json({
          status: 'success',
          product: {
            ...newProduct,
            imageUrl: liveMerged.imageUrl,
            brandLogo: liveMerged.brandLogo || (isMarketplace ? 'https://upload.wikimedia.org/wikipedia/commons/a/a9/Amazon_logo.svg' : ''),
            finishes: resolveItemFinishes({
              brand: canonicalBrand,
              model: newProduct.model,
              description: newProduct.description || enrichedDesc,
              category: newProduct.mainCategory,
              finishes: newProduct.finishes
            })
          },
          alternatives,
          brandCreated: Boolean(!localBrand && !isMarketplace && liveMerged.persistedBrandObj),
          newBrand: liveMerged.persistedBrandObj || localBrand,
          source: 've-ai-discovery',
          identifiedModel
        });
      }
    }

    // Stage 3 fallback — attempt live official-site + Architonic scraping & DB persistence;
    // if still unable to exact-match by any means, fall back cleanly to our verified local partner alternatives!
    console.log(`  ✨ [VE Auto-Detect] Attempting on-the-fly official/Architonic scrape for ${canonicalBrand} "${identifiedModel}".`);
    const fallbackUrl = identityResult.productUrl || explicitDetails?.url || '';
    const skipGenericLive = isGenericBrand && llmQuotaExhausted && !fallbackUrl;
    const liveFallback = skipGenericLive
      ? {
        model: identifiedModel,
        family: '',
        mainCategory: identifiedCategory || 'Accessories',
        subCategory: identifiedSubCategory || '',
        imageUrl: toProxiedImageUrl(req, normalizedImageAssets[0]?.url || '') || '',
        rawImageUrl: '',
        brandLogo: '',
        websiteUrl: '',
        price: 0,
        currency: 'USD',
        description: effectiveMatchDesc,
        liveSource: '',
        verifiedLiveScrape: false,
        persistedBrandObj: null
      }
      : await resolveAndMergeLiveProduct({
        req,
        brand: canonicalBrand,
        model: identifiedModel,
        boqDescription: enrichedDesc,
        directUrl: fallbackUrl,
        localBrand,
        categoryHint: identifiedCategory,
        subCategoryHint: identifiedSubCategory,
        familyHint: identityResult.family || '',
        providerModel,
        currentImageUrl: '',
        currentDescription: identityResult.logic || '',
        currentPrice: parseFloat(identityResult.estimatedPrice) || 0,
        currentCurrency: 'USD',
        persistToCatalog: Boolean(!isGenericBrand && !isMarketplace),
        skipLlm: llmQuotaExhausted
      });

    // If a named brand/model could NOT be exact-matched from local DB, official site, OR Architonic,
    // automatically fall back to our verified local partner alternatives (unless it's a decorative generic accessory).
    if (!isGenericBrand && !isMarketplace && !liveFallback.verifiedLiveScrape && !isNonFurnitureEquipOrAcc) {
      const altFallback = await resolveLocalPriorityAlternative('ve-alternative-fallback', {
        requestedBrand: canonicalBrand,
        requestedModel: identifiedModel
      });
      if (altFallback) {
        return res.json(altFallback);
      }
    }

    const finalScrapedModel = liveFallback.model || identifiedModel;
    const fallbackAlternatives = await getFormattedAlternatives(canonicalBrand, finalScrapedModel, liveFallback.mainCategory);

    return res.json({
      status: 'success',
      matchTier: liveFallback.verifiedLiveScrape ? 'EXACT_MATCH' : 'SUGGESTED',
      product: {
        brand: canonicalBrand,
        model: finalScrapedModel,
        family: liveFallback.family,
        mainCategory: liveFallback.mainCategory || identifiedCategory || 'Furniture',
        subCategory: liveFallback.subCategory || identifiedSubCategory || '',
        imageUrl: liveFallback.imageUrl || '',
        brandLogo: isMarketplace ? 'https://upload.wikimedia.org/wikipedia/commons/a/a9/Amazon_logo.svg' : liveFallback.brandLogo,
        websiteUrl: liveFallback.websiteUrl,
        productUrl: liveFallback.websiteUrl,
        supplierReferences: identityResult.supplierReferences || explicitDetails?.supplierUrls || [],
        price: liveFallback.price,
        currency: liveFallback.currency,
        description: liveFallback.description,
        finishes: resolveItemFinishes({
          brand: canonicalBrand,
          model: finalScrapedModel,
          description: liveFallback.description || enrichedDesc,
          category: liveFallback.mainCategory || identifiedCategory || 'Furniture'
        })
      },
      alternatives: fallbackAlternatives,
      brandCreated: Boolean(!localBrand && !isMarketplace && liveFallback.persistedBrandObj),
      newBrand: liveFallback.persistedBrandObj || localBrand || null,
      source: liveFallback.verifiedLiveScrape
        ? 'live-web-scraped-and-saved'
        : (isMarketplace ? 'amazon-on-the-fly' : 've-identity-only'),
      identifiedModel: finalScrapedModel,
      ...(llmQuotaExhausted && !liveFallback.verifiedLiveScrape ? { llmQuotaFallback: true } : {})
    });

  } catch (error) {
    settleInFlight(null);
    console.error('🔥 [VE Auto-Detect Endpoint Error]:', error.message, error.stack);
    res.status(500).json({
      status: 'error',
      error_message: error.message,
      rawResponse: error.rawResponse || null
    });
  } finally {
    settleInFlight(null);
  }
}
app.post('/api/ve-match-auto', veMatchAutoHandler);

// ── On-Demand Live Web & Architonic Alternatives Discovery ──────────────────
app.post('/api/ai/live-alternatives', async (req, res) => {
  try {
    const { description, category, currentBrand, topK } = req.body || {};
    const allLocalBrands = await brandStorage.getAllBrands();
    const alternatives = await generateCrossBrandAlternativesAsync(currentBrand, null, description, allLocalBrands, category, topK || 4);

    const proxyBase = getProxyBase(req);
    const formatted = alternatives.map(alt => ({
      ...alt,
      imageUrl: alt.imageUrl && alt.imageUrl.startsWith('https://') && !alt.imageUrl.includes('image-proxy')
        ? `${proxyBase}${encodeURIComponent(alt.imageUrl)}`
        : alt.imageUrl
    }));

    return res.json({
      status: 'success',
      alternatives: formatted,
      count: formatted.length
    });
  } catch (err) {
    console.error('🔥 Error in /api/ai/live-alternatives:', err);
    return res.status(500).json({ status: 'error', message: err.message });
  }
});


// --- Scraper Task Management (In-Memory + Supabase scrape_jobs + Vercel chunked continuation) ---
app.get('/api/tasks/:id', async (req, res) => {
  const taskId = req.params.id;
  const task = tasks.get(taskId);
  if (task && !task.cloudChunked) return res.json(task);

  const sbJob = await getScrapeJob(taskId).catch(() => null);
  if (sbJob) {
    // Drive chunked full-catalog continuation synchronously per poll on Vercel / serverless
    // (25 URLs per poll completes well within serverless timeout with zero Edge-deploy dependency).
    const pendingUrls = Array.isArray(sbJob.payload?.pendingUrls) ? sbJob.payload.pendingUrls : null;
    const cursor = Number(sbJob.payload?.cursor) || 0;
    const lockUntil = Number(sbJob.payload?.lockUntil) || 0;

    if (sbJob.status === 'running' && pendingUrls && cursor < pendingUrls.length && Date.now() > lockUntil) {
      const totalDiscovered = Number(sbJob.payload?.totalDiscovered) || (40 + pendingUrls.length);
      try {
        await updateScrapeJob(sbJob.id, {
          payload: { ...sbJob.payload, lockUntil: Date.now() + 28000 },
        });
        const chunk = pendingUrls.slice(cursor, cursor + 25);
        const nextCursor = cursor + chunk.length;
        const hasMore = nextCursor < pendingUrls.length;
        const chunkOut = await runSupabaseScrapeJob({
          name: sbJob.brand_name,
          url: sbJob.target_url,
          origin: sbJob.payload?.origin || 'Supabase-Native',
          budgetTier: sbJob.payload?.budgetTier || 'mid',
          existingJobId: sbJob.id,
          preDiscovered: chunk,
          skipComplete: hasMore,
          totalDiscoveredCount: totalDiscovered,
          processedOffset: 40 + cursor,
        });

        const processedSoFar = Math.min(totalDiscovered, 40 + nextCursor);
        const nextProgress = hasMore
          ? Math.min(95, Math.max(25, Math.round((processedSoFar / Math.max(1, totalDiscovered)) * 95)))
          : 100;
        const nextStatus = hasMore ? 'running' : 'completed';
        const nextStage = hasMore
          ? `Harvesting full catalog via Supabase (${processedSoFar}/${totalDiscovered})...`
          : 'Finished!';

        await updateScrapeJob(sbJob.id, {
          status: nextStatus,
          progress: nextProgress,
          payload: {
            ...sbJob.payload,
            cursor: nextCursor,
            lockUntil: 0,
          },
          result_summary: {
            ...(sbJob.result_summary || {}),
            discoveredCount: totalDiscovered,
            processedCount: processedSoFar,
            totalProducts: chunkOut.totalProducts,
          },
        });

        const payload = {
          id: sbJob.id,
          status: hasMore ? 'processing' : 'completed',
          progress: nextProgress,
          stage: nextStage,
          brandName: sbJob.brand_name,
          productCount: chunkOut.totalProducts || 0,
          resultCount: chunkOut.totalProducts || 0,
          cloudChunked: hasMore,
        };
        if (task) tasks.set(taskId, { ...task, ...payload });
        return res.json(payload);
      } catch (chunkErr) {
        await updateScrapeJob(sbJob.id, {
          status: 'failed',
          error_message: chunkErr.message,
          payload: { ...sbJob.payload, lockUntil: 0 },
        }).catch(() => {});
        const errPayload = {
          id: sbJob.id,
          status: 'failed',
          progress: sbJob.progress || 0,
          stage: 'Failed',
          brandName: sbJob.brand_name,
          error: chunkErr.message,
        };
        if (task) tasks.set(taskId, { ...task, ...errPayload });
        return res.json(errPayload);
      }
    }

    const totalDisc = Number(sbJob.payload?.totalDiscovered) || Number(sbJob.result_summary?.discoveredCount) || 0;
    const processed = Number(sbJob.result_summary?.processedCount) || (40 + cursor);
    return res.json({
      id: sbJob.id,
      status: sbJob.status === 'running' ? 'processing' : sbJob.status,
      progress: sbJob.progress || 0,
      stage: sbJob.status === 'running' && totalDisc > 0
        ? `Harvesting full catalog via Supabase (${Math.min(processed, totalDisc)}/${totalDisc})...`
        : sbJob.status,
      brandName: sbJob.brand_name,
      productCount: sbJob.result_summary?.totalProducts || 0,
      resultCount: sbJob.result_summary?.totalProducts || 0,
      error: sbJob.error_message || null
    });
  }

  if (task) return res.json(task);
  res.status(404).json({ error: 'Task not found' });
});

app.delete('/api/tasks/:id', async (req, res) => {
  const taskId = req.params.id;
  const task = tasks.get(taskId);
  if (task) {
    tasks.set(taskId, { ...task, status: 'cancelled', stage: 'Cancelled by user' });
  }
  const sbCancelled = await updateScrapeJob(taskId, {
    status: 'cancelled',
    error_message: 'Cancelled by user',
  }).catch(() => null);
  if (task || sbCancelled) {
    return res.json({ success: true, message: 'Task cancelled' });
  }
  res.status(404).json({ error: 'Task not found' });
});

// --- Supabase Native Scrape Queue & Retired Railway Compatibility Shims ---
app.get('/api/supabase-jobs', async (req, res) => {
  try {
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 25));
    const jobs = await listScrapeJobs(limit);
    res.json({ success: true, jobs });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message, jobs: [] });
  }
});

app.get('/api/railway-brands', (req, res) => {
  res.json({ brands: [], railwayRetired: true, message: 'Railway retired — Supabase Postgres & Storage is the sole source of truth.' });
});

app.get('/api/railway-brands/:filename', (req, res) => {
  res.status(410).json({ error: 'Railway retired — use Supabase catalog APIs.' });
});

app.post('/api/railway-brands/import/:filename', (req, res) => {
  res.status(410).json({ error: 'Railway retired — use Supabase catalog APIs.' });
});

app.delete('/api/railway-brands/:filename', (req, res) => {
  res.status(410).json({ error: 'Railway retired — use Supabase catalog APIs.' });
});

app.post('/api/railway-brands/sync-to-blob', (req, res) => {
  res.status(410).json({ error: 'Railway retired — Supabase Postgres & Storage is the sole source of truth.' });
});

// --- Supabase Management ---
app.get('/api/supabase/stats', async (req, res) => {
  try {
    const stats = await getSupabaseStats();
    res.json({ success: true, ...stats });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.get('/api/supabase/brands', async (req, res) => {
  try {
    const brands = await getSupabaseBrands();
    res.json({ success: true, brands });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post('/api/supabase/sync', async (req, res) => {
  try {
    const result = await syncLocalToSupabase();
    res.json(result);
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * POST /api/image/lens-share
 * Reads a local extracted image (relative path like /temp/extracted_images/...)
 * and uploads it to Supabase Storage, returning a short-lived public URL
 * that Google Lens can access from the internet.
 */
app.post('/api/image/lens-share', async (req, res) => {
  try {
    const { imagePath } = req.body;
    if (!imagePath) return res.status(400).json({ success: false, error: 'imagePath required' });

    // Guard: already-public URL (Supabase/CDN) — do NOT re-upload, return as-is.
    // Also unwrap our own /api/image-proxy?url=<inner> so Lens gets the real URL.
    let candidate = typeof imagePath === 'string' ? imagePath : imagePath?.url;
    if (typeof candidate === 'string' && candidate.includes('/api/image-proxy')) {
      try {
        const m = candidate.match(/[?&]url=([^&]+)/);
        if (m) candidate = decodeURIComponent(m[1]);
      } catch { /* keep original */ }
    }
    if (
      typeof candidate === 'string' &&
      candidate.startsWith('http') &&
      !candidate.includes('localhost') &&
      !candidate.includes('127.0.0.1')
    ) {
      return res.json({ success: true, publicUrl: candidate, reused: true });
    }

    // Resolve local file on disk (use unwrapped candidate; fall back to original)
    const localSource = typeof candidate === 'string' ? candidate : imagePath;
    const relativePath = String(localSource).replace(/^\/temp\//, 'public/temp/').replace(/^https?:\/\/[^/]+\/temp\//, 'public/temp/');
    const absolutePath = path.join(process.cwd(), relativePath);

    if (!fs_sync.existsSync(absolutePath)) {
      return res.status(404).json({ success: false, error: `Local image not found: ${relativePath}` });
    }

    // Anon upload path needs no admin client (service-role key may be unset;
    // uploadToSupabase uses the proven anon client + 'assets' bucket like extraction).
    // Build a unique storage key — use timestamp so old files are naturally replaced
    const ext = path.extname(absolutePath) || '.jpg';
    const fileName = `${Date.now()}_${path.basename(absolutePath, ext)}${ext}`;
    const storagePath = `${resolveSafeSessionPrefix(req)}/lens-share/${fileName}`;
    const BUCKET = 'assets';

    const fileBuffer = fs_sync.readFileSync(absolutePath);
    const mimeType = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';

    let publicUrl;
    try {
      const uploadResult = await uploadToSupabase(BUCKET, storagePath, fileBuffer, {
        contentType: mimeType,
        cacheControl: '3600' // 1-hour cache — plenty for Lens
      });
      publicUrl = uploadResult?.url;
    } catch (uploadError) {
      console.error('[LensShare] Supabase upload error:', uploadError.message);
      return res.status(500).json({ success: false, error: uploadError.message });
    }
    if (!publicUrl) return res.status(500).json({ success: false, error: 'Failed to get public URL' });

    console.log(`[LensShare] ✅ Uploaded to Supabase: ${publicUrl}`);
    return res.json({ success: true, publicUrl, storagePath });

  } catch (err) {
    console.error('[LensShare] Error:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * GET /api/lens/capabilities — Vercel-safe feature flag.
 * { supported:true } only where a Chrome binary exists (local dev).
 * Serverless answers { supported:false } so clients fall back to the manual link.
 */
app.get('/api/lens/capabilities', async (req, res) => {
  try {
    const caps = await isLensHeadlessAvailable();
    return res.json({ success: true, ...caps, walled: isLensWalled(), jar: jarStatus() });
  } catch (e) {
    return res.json({ success: true, supported: false, reason: 'probe-failed', walled: isLensWalled(), jar: jarStatus() });
  }
});

/**
 * POST /api/lens/scrape { imageUrl, brand?, model? } — server-side Lens.
 * Attempt 1: jar fast path (plain HTTP, works on Vercel — no Chrome needed).
 * Attempt 2: headless browser (local only). 501 where neither is available.
 */
app.post('/api/lens/scrape', async (req, res) => {
  try {
    const { imageUrl, brand, model } = req.body || {};
    if (!imageUrl) return res.status(400).json({ success: false, error: 'imageUrl required' });
    // ── Attempt 1: cookie-jar fast path (serverless-safe) ──
    try {
      const bytes = await fetchImageBytes(imageUrl);
      const fast = await searchViaJar({ imageBytes: bytes });
      if (fast.ok) {
        const visualMatches = (fast.result.matches || []).map((m) => ({
          title: m.title, url: m.url, imageUrl: null, source: m.domain
        }));
        // Brand/model anchoring: rank specified-brand mentions first
        const bt = `${brand || ''} ${model || ''}`.toLowerCase().trim();
        if (bt.length > 2) {
          const toks = bt.split(/[\s&/]+/).filter((t) => t.length > 2);
          visualMatches.sort((a, b) => {
            const sa = toks.reduce((s, t) => s + (((a.title || '').toLowerCase().includes(t)) ? 1 : 0), 0);
            const sb = toks.reduce((s, t) => s + (((b.title || '').toLowerCase().includes(t)) ? 1 : 0), 0);
            return sb - sa;
          });
        }
        console.log(`[LensJar] fast path: ${visualMatches.length} matches, top="${fast.result.top_title || '-'}".`);
        return res.json({
          success: true, supported: true, fastPath: true,
          visualMatches, topMatch: visualMatches[0] || null,
          textQuery: fast.result.top_title || null, textAnchored: false,
          source: 'Google Lens (fast path)'
        });
      }
      console.log(`[LensJar] fast path missed (${fast.reason}); falling back to browser.`);
    } catch (e) {
      console.log(`[LensJar] fast path error (${e.message}); falling back to browser.`);
    }
    // ── Attempt 2: headless browser (local only) ──
    const caps = await isLensHeadlessAvailable();
    if (!caps.supported) {
      return res.status(501).json({ success: false, supported: false, reason: caps.reason });
    }
    const data = await scrapeLensVisualMatches({ imageUrl, brand, model });
    return res.json({ success: true, supported: true, ...data });
  } catch (err) {
    if (err.code === 'WALLED' || String(err.message).includes('lens-headless-walled')) {
      return res.status(429).json({ success: false, walled: true, error: 'Google is rate-limiting automated checks from this network. Use the manual Lens link.' });
    }
    if (err.code === 'UNSUPPORTED' || String(err.message).startsWith('lens-headless-unsupported')) {
      return res.status(501).json({ success: false, supported: false, reason: String(err.message).split(':')[1] || 'unsupported' });
    }
    console.error('[LensHeadless] scrape failed:', err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
});

/**
 * POST /api/ve-match-workstation-set
 * Anchor-first dynamic system set matcher (workstations, L-shape desks, folding-table sets,
 * conference-table sets): locks the anchor product and fetches the remaining set components
 * (side returns, screens, modesty panels, cable trays, power boxes, pedestals, monitor arms,
 * chairs) from the same brand & family; hardware without its own SKU is returned as
 * "included in system".
 *   preferredBrand → soft brand preference in auto mode (e.g. the brand of the row's single-table
 *                    match when resolving its "set of folding tables" option)
 *   catalogOnly    → skip AI fallbacks (fast, deterministic catalog matching for set options)
 */
app.post('/api/ve-match-workstation-set', async (req, res) => {
  try {
    const {
      parentDescription = '',
      components = [],
      targetBrand = '',
      preferredBrand = '',
      isAuto = true,
      availableBrands = null,
      providerModel = null,
      catalogOnly = false,
    } = req.body || {};

    if (!parentDescription && (!Array.isArray(components) || components.length === 0)) {
      return res.status(400).json({ status: 'error', error_message: 'Missing workstation description or components' });
    }

    const allLocalBrands = await brandStorage.getAllBrands();
    const proxyBaseUrl = getProxyBase(req);

    const result = await matchWorkstationSet({
      parentDescription,
      components,
      targetBrand,
      preferredBrand,
      isAuto: Boolean(isAuto),
      availableBrands,
      allLocalBrands,
      providerModel,
      veMatchSimple: catalogOnly ? null : veMatchSimple,
      veMatchAuto: catalogOnly ? null : veMatchAuto,
      detectSpecifiedBrandInText,
      resolveBrandLogo,
      proxyBaseUrl,
    });

    return res.json(result);
  } catch (err) {
    console.error('❌ [Workstation Set Match Error]:', err.message);
    return res.status(500).json({ status: 'error', error_message: err.message });
  }
});

/**
 * POST /api/ve-match-lens { imageUrl, description?, brand?, model? }
 * Zero-LLM visual product matching via Google Lens (cookie-jar fast path -> local headless Chrome).
 * Never bypasses CAPTCHAs or bot-walls; returns manualLensUrl if Google rate-limits automation.
 */
app.post('/api/ve-match-lens', async (req, res) => {
  try {
    const { imageUrl, description = '', brand = '', model = '' } = req.body || {};
    if (!imageUrl || typeof imageUrl !== 'string') {
      return res.status(400).json({ status: 'error', error: 'imageUrl is required' });
    }

    // 1. Unwrap local image-proxy URLs and resolve bytes + public URL for Lens
    let candidate = imageUrl.trim();
    if (candidate.includes('/api/image-proxy')) {
      try {
        const m = candidate.match(/[?&]url=([^&]+)/);
        if (m) candidate = decodeURIComponent(m[1]);
      } catch { /* keep candidate */ }
    }

    let imageBytes = null;
    let publicUrl = candidate;
    const isLocalImg = !candidate.startsWith('http') || candidate.includes('localhost') || candidate.includes('127.0.0.1');

    if (isLocalImg) {
      const relativePath = candidate
        .replace(/^https?:\/\/[^/]+/, '')
        .replace(/^\/temp\//, 'public/temp/');
      const absolutePath = path.join(process.cwd(), relativePath.replace(/^\/+/, ''));
      if (fs_sync.existsSync(absolutePath)) {
        imageBytes = fs_sync.readFileSync(absolutePath);
        try {
          const ext = path.extname(absolutePath) || '.jpg';
          const mimeType = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
          const storagePath = `${resolveSafeSessionPrefix(req)}/lens-share/${Date.now()}_${path.basename(absolutePath, ext)}${ext}`;
          const up = await uploadToSupabase('assets', storagePath, imageBytes, { contentType: mimeType, cacheControl: '3600' });
          if (up?.url) publicUrl = up.url;
        } catch (upErr) {
          console.warn('[VE Lens] Supabase share upload skipped:', upErr.message);
        }
      }
    } else {
      try { imageBytes = await fetchImageBytes(candidate); } catch { /* headless still uses publicUrl */ }
    }

    const manualLensUrl = /^https?:\/\//i.test(publicUrl) && !publicUrl.includes('localhost')
      ? `https://lens.google.com/uploadbyurl?url=${encodeURIComponent(publicUrl)}`
      : null;

    // 2. Attempt 1: Plain-HTTP cookie-jar fast path (zero browser, zero LLM)
    let visualMatches = [];
    let lensSource = '';
    if (imageBytes) {
      const fast = await searchViaJar({ imageBytes });
      if (fast.ok && Array.isArray(fast.result?.matches) && fast.result.matches.length > 0) {
        visualMatches = fast.result.matches.map(m => ({
          title: m.title,
          url: m.url,
          imageUrl: null,
          source: m.domain
        }));
        lensSource = 'google-lens-jar-fast-path';
      } else {
        console.log(`[VE Lens] Jar fast path missed (${fast.reason || 'empty'}).`);
      }
    }

    // 3. Attempt 2: Local Chrome headless Lens (if not walled and publicUrl is reachable)
    if (visualMatches.length === 0) {
      if (isLensWalled()) {
        return res.status(429).json({
          status: 'walled',
          walled: true,
          manualLensUrl,
          error: 'Google Lens is currently rate-limiting automated requests. Use the manual Lens link.'
        });
      }
      const caps = await isLensHeadlessAvailable();
      if (!caps.supported || !manualLensUrl) {
        return res.status(501).json({
          status: 'unsupported',
          manualLensUrl,
          error: !manualLensUrl ? 'Image must be uploaded to a public URL for server Lens.' : `Headless Lens unavailable (${caps.reason}).`
        });
      }
      try {
        const scraped = await scrapeLensVisualMatches({ imageUrl: publicUrl, brand, model });
        visualMatches = scraped.visualMatches || [];
        lensSource = 'google-lens-headless';
      } catch (err) {
        if (err.code === 'WALLED' || String(err.message).includes('lens-headless-walled')) {
          return res.status(429).json({
            status: 'walled',
            walled: true,
            manualLensUrl,
            error: 'Google Lens showed a bot-check gate. Automated Lens paused — use the manual Lens link.'
          });
        }
        throw err;
      }
    }

    if (visualMatches.length === 0) {
      return res.json({ status: 'no_match', lensMatches: [], manualLensUrl, source: lensSource });
    }

    // 4. Rank visual matches: prefer local contract brands & official non-marketplace product pages
    const allLocalBrands = await brandStorage.getAllBrands();
    const ranked = visualMatches
      .filter(m => m?.url && /^https?:\/\//i.test(m.url))
      .map(m => {
        const domainBrand = cleanDomainToBrand(m.url);
        const catBrand = domainBrand ? findBrandInCatalog(domainBrand.name, allLocalBrands) : null;
        const isMarket = isMarketplaceUrl(m.url) || /pinterest|instagram|facebook|tiktok|youtube|reddit|alibaba|aliexpress|made-in-china/i.test(m.url);
        const isArchi = /architonic\.com\/en\/p\//i.test(m.url);
        let score = 10;
        if (catBrand) score += 30;
        if (isArchi) score += 20;
        if (!isMarket) score += 15;
        else score -= 25;
        if (brand && `${m.title} ${m.source}`.toLowerCase().includes(brand.toLowerCase())) score += 25;
        return { ...m, domainBrand, catBrand, isMarket, score };
      })
      .sort((a, b) => b.score - a.score);

    const bestCard = ranked[0];
    if (!bestCard) {
      return res.json({ status: 'no_match', lensMatches: visualMatches, manualLensUrl, source: lensSource });
    }

    // 5. Scrape verified product facts from the winning Lens URL (zero LLM) & persist to DB
    const facts = await fetchProductFacts(bestCard.url, { timeoutMs: 8500 }).catch(() => ({ ok: false }));
    const scrapedProd = facts?.ok ? facts.product : null;
    const resolvedBrandName = bestCard.catBrand?.name
      || scrapedProd?.brand
      || bestCard.domainBrand?.name
      || (bestCard.source || '').split('.')[0]
      || 'Contract Manufacturer';
    const resolvedModelName = scrapedProd?.model || bestCard.title || model || 'Visual Match';
    const localBrand = findBrandInCatalog(resolvedBrandName, allLocalBrands);

    const liveMerged = await resolveAndMergeLiveProduct({
      req,
      brand: resolvedBrandName,
      model: resolvedModelName,
      boqDescription: description || resolvedModelName,
      directUrl: bestCard.url,
      localBrand,
      categoryHint: scrapedProd?.category || '',
      subCategoryHint: '',
      familyHint: '',
      providerModel: null,
      currentImageUrl: scrapedProd?.imageUrl || bestCard.imageUrl || '',
      currentDescription: scrapedProd?.description || bestCard.title || '',
      currentPrice: scrapedProd?.price || 0,
      currentCurrency: scrapedProd?.currency || 'USD',
      fallbackBoqImageUrl: imageUrl,
      persistToCatalog: Boolean(!bestCard.isMarket && isGenuineContractBrand(resolvedBrandName, allLocalBrands)),
      skipLlm: true
    });

    return res.json({
      status: 'success',
      matchTier: 'VISUAL_LENS_MATCH',
      confidenceScore: 92,
      product: {
        brand: localBrand?.name || resolvedBrandName,
        brandLogo: liveMerged.brandLogo || localBrand?.logo || '',
        model: liveMerged.model || resolvedModelName,
        family: liveMerged.family || '',
        mainCategory: liveMerged.mainCategory || 'Furniture',
        subCategory: liveMerged.subCategory || '',
        price: liveMerged.price || 0,
        currency: liveMerged.currency || 'USD',
        imageUrl: liveMerged.imageUrl || toProxiedImageUrl(req, bestCard.imageUrl || imageUrl) || '',
        websiteUrl: liveMerged.websiteUrl || bestCard.url,
        productUrl: liveMerged.websiteUrl || bestCard.url,
        description: liveMerged.description || bestCard.title || ''
      },
      lensMatches: visualMatches.slice(0, 6),
      manualLensUrl,
      brandCreated: Boolean(!localBrand && liveMerged.persistedBrandObj),
      newBrand: liveMerged.persistedBrandObj || localBrand || null,
      source: lensSource
    });
  } catch (err) {
    console.error('[VE Lens] Match error:', err.message);
    return res.status(500).json({ status: 'error', error: err.message });
  }
});

/**
 * POST /api/brands/:id/refresh-official { limit?, onlyBrokenOrArchitonic? }
 * Batch-refreshes a brand's products directly from its official manufacturer website (zero LLM),
 * healing broken 404/ENOTFOUND images and upgrading stale Architonic snapshots with newest official photos & specs.
 */
app.post('/api/brands/:id/refresh-official', async (req, res) => {
  try {
    const brandId = String(req.params.id || '').trim();
    const limit = Math.min(Math.max(parseInt(req.body?.limit || '20', 10) || 20, 1), 60);
    const onlyBrokenOrArchitonic = req.body?.onlyBrokenOrArchitonic !== false;

    const allBrands = await brandStorage.getAllBrands();
    const brandObj = allBrands.find(b => String(b.id) === brandId || String(b.name || '').toLowerCase() === brandId.toLowerCase());
    if (!brandObj) return res.status(404).json({ status: 'error', error: 'Brand not found' });

    const officialSite = getCanonicalBrandWebsite(brandObj.name) || brandObj.websiteUrl || brandObj.registry?.officialDomain || '';
    if (!officialSite || /architonic\.com/i.test(officialSite)) {
      return res.status(400).json({ status: 'error', error: `No official website configured for "${brandObj.name}"` });
    }

    const targets = (brandObj.products || []).filter(p => {
      if (!p || !p.model || isScrapedChromeEntry(p)) return false;
      if (!onlyBrokenOrArchitonic) return true;
      const img = p.imageUrl || '';
      const u = p.officialProductUrl || p.websiteUrl || p.productUrl || '';
      return isBadOrLogoUrl(img) || /architonic\.com/i.test(img) || /architonic\.com/i.test(u) || !p.officialRefreshedAt;
    }).slice(0, limit);

    let upgraded = 0;
    const updatedModels = [];
    for (const p of targets) {
      try {
        const live = await enrichProductFromLiveWeb({
          brand: brandObj.name,
          model: p.model,
          description: p.description || p.model,
          directUrl: '',
          localBrand: brandObj,
          categoryHint: p.mainCategory || p.category || '',
          skipLlm: true
        });
        if (live?.imageUrl && !isBadOrLogoUrl(live.imageUrl) && live.websiteUrl && !/architonic\.com/i.test(live.websiteUrl)) {
          p.imageUrl = live.imageUrl;
          if (live.description && live.description.length >= 25) {
            p.description = `${live.model && !live.description.toLowerCase().includes(live.model.toLowerCase()) ? `${live.model} — ` : ''}${live.description}`;
          }
          p.websiteUrl = live.websiteUrl;
          p.productUrl = live.websiteUrl;
          p.officialProductUrl = live.websiteUrl;
          p.officialRefreshedAt = new Date().toISOString();
          p.verified = true;
          upgraded++;
          updatedModels.push({ model: p.model, officialModel: live.model, url: live.websiteUrl, imageUrl: live.imageUrl });
        }
      } catch { /* skip single item failure */ }
    }

    if (upgraded > 0) {
      brandObj.updatedAt = new Date().toISOString();
      await brandStorage.saveBrand(brandObj);
    }

    return res.json({
      status: 'success',
      brand: brandObj.name,
      officialSite,
      checked: targets.length,
      upgraded,
      updatedModels
    });
  } catch (err) {
    console.error('[Brand Official Refresh] Error:', err.message);
    return res.status(500).json({ status: 'error', error: err.message });
  }
});

// Proxy endpoint for Docling service assets (images)
app.get('/docling/assets/:jobId/:filename', async (req, res) => {
  const { jobId, filename } = req.params;
  const targetUrl = `${DOCLING_SERVICE_URL}/docling/assets/${jobId}/${filename}`;
  try {
    const response = await axios.get(targetUrl, { responseType: 'stream' });
    res.set('Content-Type', response.headers['content-type'] || 'image/png');
    response.data.pipe(res);
  } catch (err) {
    console.error(`Error proxying docling asset ${jobId}/${filename}:`, err.message);
    res.status(404).send('Asset not found');
  }
});


// Image Proxy with robust error handling
app.get('/api/image-proxy', async (req, res) => {
  let imageUrl = req.query.url;
  try {
    if (!imageUrl) return res.status(400).send('URL required');

    // Support base64 encoded URLs if they don't start with http
    if (!imageUrl.startsWith('http') && !imageUrl.startsWith('/api/image-proxy')) {
      try {
        imageUrl = Buffer.from(imageUrl, 'base64').toString('utf-8');
      } catch (e) {
        return res.status(400).send('Invalid URL format');
      }
    }

    // Unwrap accidental nested /api/image-proxy?url=... references (up to 3 hops)
    for (let hop = 0; hop < 3 && typeof imageUrl === 'string' && imageUrl.includes('/api/image-proxy'); hop++) {
      try {
        const parsedProxy = new URL(imageUrl.startsWith('http') ? imageUrl : `https://placeholder.local${imageUrl}`);
        const inner = parsedProxy.searchParams.get('url');
        if (!inner || inner === imageUrl) break;
        imageUrl = inner;
      } catch {
        break;
      }
    }

    const urlObj = await assertSafeExternalUrl(imageUrl, { allowedHosts: getTrustedStorageHosts() });
    const origin = `${urlObj.protocol}//${urlObj.hostname}/`;

    const httpsAgent = new https.Agent({
      rejectUnauthorized: process.env.ALLOW_INSECURE_IMAGE_PROXY !== '1',
      keepAlive: true
    });

    const baseHeaders = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
      'Cache-Control': 'no-cache',
      'Pragma': 'no-cache'
    };

    let response;
    try {
      response = await safeAxiosGet(
        axios,
        urlObj.toString(),
        {
          responseType: 'arraybuffer',
          timeout: 15000,
          httpsAgent,
          headers: { ...baseHeaders, 'Referer': origin }
        },
        { allowedHosts: getTrustedStorageHosts() }
      );
    } catch (firstErr) {
      if (firstErr.response?.status === 403) {
        response = await safeAxiosGet(
          axios,
          urlObj.toString(),
          {
            responseType: 'arraybuffer',
            timeout: 15000,
            httpsAgent,
            headers: baseHeaders
          },
          { allowedHosts: getTrustedStorageHosts() }
        );
      } else {
        throw firstErr;
      }
    }

    let data = response.data;
    let contentType = String(response.headers['content-type'] || 'image/jpeg').toLowerCase();

    // Reject HTML/JSON soft-404 pages returned with HTTP 200 by upstream websites
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data || '');
    const hasRasterMagic = buf.length >= 12 && (
      (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) ||
      (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) ||
      (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) ||
      (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 && buf[8] === 0x57 && buf[9] === 0x45) ||
      (buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70)
    );
    if (/(text\/html|application\/json)/i.test(contentType) || (/text\/plain/i.test(contentType) && !hasRasterMagic)) {
      console.warn(`🖼️  [Image Proxy] Upstream soft-404 (${contentType}): ${imageUrl?.substring(0, 80)}`);
      return res.status(404).send('Upstream returned non-image content');
    }

    // Handle EMF/WMF conversion on the fly
    if (imageUrl.toLowerCase().match(/\.(emf|wmf)$/) || contentType.includes('image/x-emf') || contentType.includes('image/x-wmf') || contentType.includes('application/x-msmetafile')) {
      console.log(`[Image Proxy] Detected EMF/WMF, attempting on-the-fly conversion for: ${imageUrl.substring(0, 80)}...`);
      let converted = false;
      try {
        const tempDir = isVercel ? '/tmp/uploads' : path.join(__dirname, '../uploads');
        await fs.mkdir(tempDir, { recursive: true });
        const tempInput = path.join(tempDir, `proxy_${Date.now()}_${path.basename(imageUrl)}`);
        await fs.writeFile(tempInput, Buffer.from(data));

        const pngPath = await convertEmfToPng(tempInput);
        if (pngPath) {
          data = await fs.readFile(pngPath);
          contentType = 'image/png';
          converted = true;
          console.log(`[Image Proxy] On-the-fly conversion successful for ${imageUrl.substring(0, 80)}...`);

          // Cleanup
          try { await fs.unlink(tempInput); } catch (e) { }
          try { await fs.unlink(pngPath); } catch (e) { }
        } else {
          // Cleanup temp input
          try { await fs.unlink(tempInput); } catch (e) { }
        }
      } catch (convErr) {
        console.warn(`[Image Proxy] On-the-fly conversion failed: ${convErr.message}`);
      }

      // If conversion failed, serve a proper fallback instead of raw EMF bytes (browsers can't render EMF)
      if (!converted) {
        console.warn(`[Image Proxy] EMF conversion failed — serving placeholder for: ${imageUrl.substring(0, 80)}`);
        try {
          const fallbackUrl = "https://placehold.co/400x300/f1f5f9/475569?text=EMF+Image%0A(Conversion+Pending)";
          const fbRes = await axios.get(fallbackUrl, { responseType: 'arraybuffer', timeout: 5000 });
          res.set('Content-Type', 'image/png');
          res.set('Cache-Control', 'no-cache'); // Don't cache placeholders
          return res.send(fbRes.data);
        } catch (e) {
          // If even the placeholder fails, send a 1x1 transparent PNG
          const transparentPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
          res.set('Content-Type', 'image/png');
          return res.send(transparentPng);
        }
      }
    }

    res.set('Content-Type', contentType);
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Cross-Origin-Resource-Policy', 'cross-origin');
    res.set('Cache-Control', 'public, max-age=31536000');
    res.send(data);

  } catch (error) {
    if (error.statusCode === 400 || error.statusCode === 403) {
      console.warn(`🛡️  [Image Proxy] Blocked request (${error.statusCode}): ${error.message}`);
      return res.status(error.statusCode).send(error.message);
    }

    const status = error.response?.status || error.statusCode || 502;
    const code = error.code || 'UNKNOWN_ERROR';
    const msg = error.response?.statusText || error.message;

    console.warn(`🖼️  [Image Proxy] Warning: ${imageUrl?.substring(0, 80)}... | Status: ${status} | Code: ${code}`);

    // Fallback image source (reliable placeholder)
    const fallbackImage = "https://placehold.co/400x400/f8fafc/64748b?text=Image+Not+Available";

    if (status === 404 || status === 403) {
      try {
        const fbRes = await axios.get(fallbackImage, { responseType: 'arraybuffer' });
        res.set('Content-Type', 'image/png');
        return res.send(fbRes.data);
      } catch (e) {
        return res.status(status).send(msg);
      }
    }
    res.status(502).send(`Gateway Error: ${code} - ${msg}`);
  }
});


// --- Unified Supabase-Native Scraper Engine (Railway Completely Retired) ---
async function handleScrapeRequest(req, res, method = 'standard') {
  const { name, url, origin, budgetTier } = req.body;
  if (!name || !url) {
    return res.status(400).json({ error: 'Missing brand name or website URL' });
  }

  const job = await enqueueScrapeJob({
    jobType: 'brand_full_scrape',
    brandName: name,
    targetUrl: url,
    payload: { origin, budgetTier, method }
  });
  const taskId = job.id;

  tasks.set(taskId, {
    id: taskId,
    status: 'processing',
    progress: 10,
    stage: 'Running Supabase Native Scraper...',
    brandName: name,
    brandUrl: url,
    method,
    startTime: new Date().toISOString()
  });

  // On Vercel serverless we run the first 40 synchronously and store the remaining URLs
  // in Supabase `scrape_jobs.payload.pendingUrls` so `GET /api/tasks/:id` polls drive
  // 25-item continuations cleanly within serverless limits (zero Railway/Edge-deploy dependency);
  // locally we scrape up to 250-500 directly.
  try {
    const requestedLimit = Math.min(500, Math.max(10, Number(req.body.limit) || 250));
    let preDiscovered = null;
    let remainingForChunks = [];

    if (isVercel && req.body.fullCatalog !== false) {
      const allDiscovered = await discoverProductUrls(url, requestedLimit);
      preDiscovered = allDiscovered.slice(0, 40);
      remainingForChunks = allDiscovered.slice(40);
    }

    const hasRemaining = remainingForChunks.length > 0;
    const totalDiscoveredCount = preDiscovered ? (preDiscovered.length + remainingForChunks.length) : 0;

    const out = await runSupabaseScrapeJob({
      name,
      url,
      origin: origin || 'Supabase-Native',
      budgetTier: budgetTier || 'mid',
      limit: requestedLimit,
      existingJobId: taskId,
      preDiscovered,
      skipComplete: hasRemaining,
      totalDiscoveredCount,
      processedOffset: 0
    });

    if (hasRemaining) {
      await updateScrapeJob(taskId, {
        status: 'running',
        progress: Math.max(20, Math.round((40 / Math.max(1, totalDiscoveredCount)) * 90)),
        payload: {
          origin: origin || 'Supabase-Native',
          budgetTier: budgetTier || 'mid',
          method,
          pendingUrls: remainingForChunks,
          totalDiscovered: totalDiscoveredCount,
          cursor: 0,
          lockUntil: 0,
        },
        result_summary: {
          discoveredCount: totalDiscoveredCount,
          processedCount: 40,
          totalProducts: out.totalProducts,
          queuedChunks: Math.ceil(remainingForChunks.length / 25),
        },
      });
    }

    const stageLabel = hasRemaining
      ? `Harvesting full catalog via Supabase (40/${totalDiscoveredCount})...`
      : 'Finished!';

    tasks.set(taskId, {
      id: taskId,
      status: hasRemaining ? 'processing' : 'completed',
      progress: hasRemaining ? Math.max(25, Math.round((40 / Math.max(1, totalDiscoveredCount)) * 90)) : 100,
      stage: stageLabel,
      brandName: name,
      productCount: out.totalProducts,
      resultCount: out.totalProducts,
      cloudChunked: hasRemaining,
    });
    return res.json({
      success: true,
      taskId,
      cloudChunked: hasRemaining,
      remainingChunkItems: remainingForChunks.length,
      ...out,
    });
  } catch (err) {
    tasks.set(taskId, {
      id: taskId,
      status: 'failed',
      progress: 0,
      stage: 'Failed',
      error: err.message
    });
    return res.status(500).json({ success: false, taskId, error: err.message });
  }
}

app.post('/api/scrape-brand', async (req, res) => handleScrapeRequest(req, res, 'standard'));
app.post('/api/scrape-ai', async (req, res) => handleScrapeRequest(req, res, 'ai'));
app.post('/api/scrape-scrapling', async (req, res) => handleScrapeRequest(req, res, 'scrapling'));

app.post('/api/brands/sync', async (req, res) => {
  try {
    const { brandName, website, origin, budgetTier, limit } = req.body;
    if (!brandName || !website) {
      return res.status(400).json({ error: 'Missing brand name or website URL' });
    }

    const effectiveLimit = Math.min(500, Math.max(10, Number(limit) || (isVercel ? 60 : 250)));
    console.log(`📡 [Supabase Native Sync] Harvesting ${brandName} (${website}, limit=${effectiveLimit})...`);
    const result = await runSupabaseScrapeJob({
      name: brandName,
      url: website,
      origin: origin || 'Supabase-Native',
      budgetTier: budgetTier || 'mid',
      limit: effectiveLimit
    });
    const allBrands = await brandStorage.getAllBrands(true);
    const savedBrand = allBrands.find(b => b.name.toLowerCase().trim() === brandName.toLowerCase().trim());

    res.json({
      success: true,
      brand: savedBrand || { name: brandName, products: [] },
      productCount: result.totalProducts,
      brandInfo: { name: brandName, logo: savedBrand?.logo || '' },
      products: savedBrand?.products || []
    });
  } catch (error) {
    console.error('🔥 [Supabase Sync API Error]:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// Batch Fitout Matching (3-Tier Supabase / Clean Seed)
app.post('/api/ai/match-fitout', async (req, res) => {
  try {
    const { items, tier = 'mid' } = req.body;
    if (!items || !Array.isArray(items)) {
      return res.status(400).json({ error: 'Items array required' });
    }

    const normTier = normalizeBudgetTier(tier);
    const results = await Promise.all(items.map(async (item) => {
      try {
        const hits = await searchFitoutHybrid({
          queryText: item.description || '',
          tier: normTier,
          unitHint: item.unit || '',
          topK: 1
        });
        return {
          originalItem: item,
          match: hits[0] || null,
          status: hits[0] ? 'success' : 'no_match'
        };
      } catch (err) {
        return { originalItem: item, match: null, status: 'error', error: err.message };
      }
    }));

    res.json({ success: true, tier: normTier, results });
  } catch (error) {
    console.error('🔥 [Batch Fitout Error]:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// Signed Plan Upload URL (bypasses Vercel 4.5MB limit using Supabase Storage `plan-uploads` bucket)
app.post('/api/plans/upload-url', async (req, res) => {
  try {
    const { filename = 'plan.pdf', sessionId = '' } = req.body || {};
    const signed = await createSignedPlanUploadUrl(filename, req.headers['x-session-id'] || sessionId);
    res.json({ success: true, ...signed });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// --- Plan Analysis (Supports direct Supabase Storage paths OR multipart files) ---
app.post('/api/analyze-plan', planUpload.array('files', 10), async (req, res) => {
  // The model's time is what the hosted function has left after the download and the survey.
  const startedAt = Date.now();
  const storagePaths = Array.isArray(req.body?.storagePaths) ? req.body.storagePaths : [];
  if ((!req.files || req.files.length === 0) && storagePaths.length === 0) {
    return res.status(400).json({ error: 'No files or storagePaths provided' });
  }

  try {
    let filesData = [];
    if (storagePaths.length > 0) {
      filesData = await Promise.all(storagePaths.map(async (sp) => {
        const storagePath = typeof sp === 'string' ? sp : sp.storagePath;
        const origName = (typeof sp === 'object' && sp.originalname) ? sp.originalname : path.basename(storagePath);
        const mimeType = (typeof sp === 'object' && sp.mimeType) ? sp.mimeType : (/\.png$/i.test(origName) ? 'image/png' : /\.jpe?g$/i.test(origName) ? 'image/jpeg' : 'application/pdf');
        const buf = await downloadPlanFromStorage(storagePath);
        return {
          base64Data: buf.toString('base64'),
          mimeType,
          originalname: origName,
          storagePath
        };
      }));
    } else {
      filesData = await Promise.all(req.files.map(async (file) => {
        const fileBuffer = await fs.readFile(file.path);
        return {
          base64Data: fileBuffer.toString('base64'),
          mimeType: file.mimetype,
          originalname: file.originalname,
          path: file.path
        };
      }));
    }

    console.log(`🏗️  Received ${filesData.length} plan(s) for hybrid mupdf+Vision analysis: ${filesData.map(f => f.originalname).join(', ')}`);
    const includeFitout = req.body.includeFitout === 'true' || req.body.includeFitout === true;
    const provider = req.body.provider || 'google';
    const providerModel = req.body.providerModel || undefined;
    const result = await analyzePlan(filesData, { includeFitout, provider, providerModel, startedAt });

    for (const file of (req.files || [])) {
      try { await fs.unlink(file.path); } catch (e) { }
    }

    if (result.status === 'success') {
      res.json(result);
    } else {
      res.status(500).json({ error: result.error_message || 'Analysis failed' });
    }
  } catch (error) {
    console.error('🔥 Plan analysis error:', error);
    res.status(500).json({ error: error.message || 'Internal server error' });
  }
});

// ────────────────────────────────────────────────
// Temp-Image Directory Cleanup Helper
// Wipes all session subfolders under public/temp/
// ────────────────────────────────────────────────
const TEMP_IMAGE_DIR = isVercel ? '/tmp/extracted_images' : path.join(process.cwd(), 'public', 'temp', 'extracted_images');

async function cleanTempDir() {
  try {
    await fs.mkdir(TEMP_IMAGE_DIR, { recursive: true }); // ensure it exists first
    const entries = await fs.readdir(TEMP_IMAGE_DIR, { withFileTypes: true });
    const dirs = entries.filter(e => e.isDirectory());
    await Promise.all(
      dirs.map(d => fs.rm(path.join(TEMP_IMAGE_DIR, d.name), { recursive: true, force: true }))
    );
    if (dirs.length > 0) {
      console.log(`🧹 [Temp Cleanup] Removed ${dirs.length} session folder(s) from public/temp/extracted_images`);
    }
  } catch (err) {
    console.warn(`⚠️ [Temp Cleanup] Could not clean temp dir: ${err.message}`);
  }
}

// Premium Presentation PDF (PPTX -> PDF Converter)
app.post('/api/generate-pptx-pdf', async (req, res) => {
  try {
    console.log('📄 [Server] Receiving pre-generated PPTX for PDF conversion...');
    const { pptxBase64 } = req.body;

    let pdfPath = null;
    let pptxPath = null;

    if (pptxBase64) {
      console.log('🔄 [Server] Received pre-generated PPTX from client. Converting...');
      const tempDir = isVercel ? '/tmp/uploads' : path.join(__dirname, '../uploads');
      await fs.mkdir(tempDir, { recursive: true }).catch(() => null);

      const pptxFilename = `presentation_upload_${Date.now()}.pptx`;
      pptxPath = path.join(tempDir, pptxFilename);

      const cleanBase64 = pptxBase64.replace(/^data:.*?;base64,/, '');
      const buffer = Buffer.from(cleanBase64, 'base64');
      await fs.writeFile(pptxPath, buffer);

      const { convertPptxToPdf } = await import('./utils/pptxToPdfConverter.js');
      pdfPath = await convertPptxToPdf(pptxPath);
    } else {
      console.log('⚠️ [Server] No pptxBase64 provided. Falling back to backend generation...');
      const { generatePresentationPdf } = await import('./utils/pptxExportService.js');
      const result = await generatePresentationPdf(req.body);
      pdfPath = result.pdfPath;
      pptxPath = result.pptxPath;
    }

    if (pdfPath) {
      console.log('✅ [Server] PDF Generated successfully.');
      res.download(pdfPath, 'presentation_export.pdf');
    } else {
      console.warn('⚠️ [Server] PDF Conversion failed, providing PPTX instead.');
      res.download(pptxPath, 'presentation_export.pptx');
    }
  } catch (err) {
    console.error('❌ [Server] PPTX-PDF Generation/Conversion Error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Reset & Cleanup

app.post('/api/reset', async (req, res) => {
  try {
    console.log('🧹 [Reset] Full system cleanup requested...');
    await cleanupService.cleanupAll();
    await cleanTempDir();

    // Explicitly clean public/temp folders
    const publicTemp = path.join(process.cwd(), 'public', 'temp');
    const exists = await fs.access(publicTemp).then(() => true).catch(() => false);
    if (exists) {
      const folders = await fs.readdir(publicTemp);
      for (const f of folders) {
        if (f === '.gitkeep') continue;
        await fs.rm(path.join(publicTemp, f), { recursive: true, force: true });
      }
    }

    // Re-create uploads directories immediately to ensure readiness
    const uploadsDir = isVercel ? '/tmp/uploads' : path.join(__dirname, '../uploads');
    const imagesDir = isVercel ? '/tmp/uploads/images' : path.join(__dirname, '../uploads/images');
    try {
      await fs.mkdir(uploadsDir, { recursive: true });
      await fs.mkdir(imagesDir, { recursive: true });
    } catch (e) { console.error('Error recreating dirs:', e); }

    res.json({ success: true, message: 'System reset complete. All temporary files and cloud sessions cleared.' });
  } catch (err) {
    console.error('❌ [Reset] Cleanup error:', err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/cleanup', async (req, res) => {
  const sessionId = req.body.sessionId || 'default';
  const sessionFolder = `temp-uploads/${sessionId}`;
  cleanupService.trackCloudFolder(sessionId, 'assets', sessionFolder);
  await cleanupService.cleanupSession(sessionId);
  res.json({ success: true });
});

// Session-scoped zero-residue cleanup: immediately purges 100% of storage files and plan_jobs
// belonging to this sessionId (without disturbing concurrent active sessions or brand catalogs).
app.post('/api/cleanup/session', express.text({ type: 'text/plain', limit: '64kb' }), async (req, res) => {
  let bodyObj = req.body;
  if (typeof bodyObj === 'string') {
    try { bodyObj = JSON.parse(bodyObj); } catch { bodyObj = {}; }
  }
  const sessionId = bodyObj?.sessionId || req.headers['x-session-id'] || '';
  console.log(`[Cleanup] Session-scoped cleanup requested: "${sessionId}"`);
  await cleanupService.cleanupSession(sessionId);
  const { removed, jobsRemoved, errors } = await cleanupService.wipeSingleSession(sessionId);
  res.json({ success: true, sessionId, removed, jobsRemoved, errors });
});

// Global Error Handler
app.use((error, req, res, next) => {
  console.error('[ServerError]', error);
  res.status(500).json({ error: error.message || 'Internal server error' });
});

if (!isVercel) {
  server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 Salamony4all/BOQV2 server actively listening on: http://localhost:${PORT}`);

    // Initial cleanup disabled on startup to prevent page load delays.
    // Cloud operations and file scanning can take 30-60s on large sessions.
    // Use /api/reset endpoint to manually clean up when needed.
    // Promise.all([
    //   cleanupService.cleanupAll(),
    //   cleanTempDir()
    // ])
    //   .then(() => console.log('✅ Initial cleanup completed.'))
    //   .catch(err => console.error('❌ Cleanup failed:', err));
  });

  server.on('error', (err) => {
    console.error('SERVER ERROR:', err);
    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${PORT} is already in use. Please kill the process manually.`);
    }
  });
}

export default app;

// Fire-and-forget sweep at process boot (local start-up and Vercel cold starts): session
// files over a day old, left by sessions nobody closed. Younger files stay, since a cold start
// can happen while a BOQ is open. Best-effort (errors are logged, never crash boot).
cleanupService.performDeepCloudCleanup().catch(err =>
  console.error('[Cleanup] Startup session sweep failed:', err.message)
);