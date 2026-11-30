/**
 * Hybrid CAD/PDF Preprocessor using bundled `mupdf` (Phase 3.1).
 * Looks at every sheet of a plan PDF (planSheets.js), sends the AI only the sheets the BOQ
 * scope needs (plans first, then schedules and item sheets), rendered sharp (plan sheets up
 * to 3072 px on the long side), with the ground-truth vector text of those sheets (scales,
 * room m², dimension strings, furniture/finish tags). It also picks the floor plan sheets
 * Design & Build measures for exact counts (planGeometry.js).
 */
import { surveySheets, chooseAiSheets, chooseGeometrySheets } from './planSheets.js';
import { pdfForSheet } from './planGeometry.js';

let mupdfPromise = null;
async function getMuPdf() {
  if (!mupdfPromise) {
    mupdfPromise = import('mupdf').then(m => m.default || m);
  }
  return mupdfPromise;
}

const ROLE_LABELS = {
  'furniture-plan': 'Furniture Plan',
  plan: 'Floor Plan',
  joinery: 'Joinery / FF&E Item Sheet',
  finishes: 'Finishes Plan',
  rcp: 'Reflected Ceiling Plan',
  schedule: 'Schedule / Legend',
  detail: 'Elevations / Sections / Details',
  services: 'Services Plan',
  existing: 'Existing / Demolition Plan',
  site: 'Site / Roof Plan',
  cover: 'Cover / Notes',
  other: 'Drawing',
};

/** Long side of a rendered plan sheet, and of any other sheet (schedules are text). */
const PLAN_EDGE_PX = 3072;
const SHEET_EDGE_PX = 2048;
const MIN_SCALE = 1.2;
const MAX_SCALE = 4;

export function renderScale(widthPt, heightPt, isPlan, planEdgePx = PLAN_EDGE_PX) {
  const long = Math.max(widthPt, heightPt);
  if (planEdgePx < PLAN_EDGE_PX) {
    // A model that scales pictures down itself and refuses large files (Claude): the long side
    // at most planEdgePx, even for a sheet so big that the usual floor would pass it.
    const edge = Math.min(planEdgePx, isPlan ? PLAN_EDGE_PX : SHEET_EDGE_PX);
    return Math.min(isPlan ? MAX_SCALE : 3, Math.max(0.25, edge / long));
  }
  const edge = isPlan ? PLAN_EDGE_PX : SHEET_EDGE_PX;
  return Math.min(isPlan ? MAX_SCALE : 3, Math.max(MIN_SCALE, edge / long));
}

function extractCadSignals(text = '') {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  const scales = Array.from(new Set(clean.match(/\b1\s*:\s*(?:20|25|50|75|100|150|200|250|500)\b/g) || [])).slice(0, 6);
  const areas = Array.from(new Set(clean.match(/\b\d{1,4}(?:\.\d{1,2})?\s*(?:m2|m²|sq\.?\s*m|sqm)\b/gi) || [])).slice(0, 20);
  const tags = Array.from(new Set(clean.match(/\b(?:CH|WS|DK|TB|SF|ST|LC|AC|FL|CPT|PT|DR|GL|JN|RC|FAB|BNQ)[-\s]?\d{1,3}[A-Z]?\b/g) || [])).slice(0, 35);
  const dims = Array.from(new Set(clean.match(/\b[1-9]\d{2,4}\s*[x×]\s*[1-9]\d{2,4}(?:\s*[x×]\s*\d{2,4})?\b/g) || [])).slice(0, 20);

  return {
    scales,
    areas,
    tags,
    dims,
    textSnippet: clean.slice(0, 2200),
  };
}

const isPdfFile = (file) => /pdf/i.test(String(file?.mimeType || '')) || /\.pdf$/i.test(String(file?.originalname || ''));

/**
 * Normalizes uploaded plans (PDF or raster images) into Vision-ready PNG assets + CAD calibration
 * context, and the sheets Design & Build should measure.
 *
 * Returns { visionAssets, cadContext, sheetsRead: [{ file, page, role, title }],
 * geometryJobs: [{ file, index, name, body, page }], geometryNote }. `geometryJobs` is empty
 * (with the reason in `geometryNote`) when the counts of the drawing could not cover what the
 * AI reads: an image or an unreadable PDF in the upload, plan sheets that may repeat a floor,
 * or a plan sheet the AI does not read.
 */
export async function preprocessPlanFiles(filesData = [], { includeFitout = false, maxSheets = 6, surveyBudgetMs = 5000, geometry = true, planEdgePx = PLAN_EDGE_PX } = {}) {
  const visionAssets = [];
  const pageSummaries = [];
  const sheetsRead = [];
  const pdfs = [];
  const notPdf = new Set();
  let mupdf = null;

  const pdfCount = filesData.filter(isPdfFile).length || 1;
  for (let fIdx = 0; fIdx < filesData.length; fIdx++) {
    const file = filesData[fIdx];
    if (!isPdfFile(file)) { notPdf.add(fIdx); continue; }
    try {
      mupdf = mupdf || await getMuPdf();
      const buf = Buffer.from(file.base64Data, 'base64');
      const doc = mupdf.Document.openDocument(buf, 'application/pdf');
      const sheets = surveySheets(mupdf, doc, { budgetMs: surveyBudgetMs / pdfCount });
      pdfs.push({ fIdx, file, buf, doc, sheets });
    } catch (err) {
      console.warn(`⚠️ [PlanPreprocessor] mupdf fallback for "${file.originalname}":`, err.message);
      notPdf.add(fIdx);
    }
  }

  const picks = chooseAiSheets(pdfs.map((p) => p.sheets), { includeFitout, max: Math.max(1, maxSheets - notPdf.size) });
  const picked = new Set(picks.map(({ file, index }) => `${file}:${index}`));

  for (let fIdx = 0; fIdx < filesData.length; fIdx++) {
    const file = filesData[fIdx];
    if (notPdf.has(fIdx)) {
      if (isPdfFile(file)) {
        visionAssets.push(file);
        pageSummaries.push(`Sheet "${file.originalname || `PDF ${fIdx + 1}`}" (raw PDF fallback)`);
      } else {
        visionAssets.push({
          base64Data: file.base64Data,
          mimeType: file.mimeType || 'image/png',
          originalname: file.originalname || `sheet_${fIdx + 1}.png`,
        });
        pageSummaries.push(`Sheet "${file.originalname || `Image ${fIdx + 1}`}" [Raster Drawing]`);
      }
      continue;
    }
    const p = pdfs.find((x) => x.fIdx === fIdx);
    const pIdx = pdfs.indexOf(p);
    const name = file.originalname || 'plan.pdf';
    let rendered = 0;
    for (const sheet of p.sheets) {
      if (!picked.has(`${pIdx}:${sheet.index}`)) continue;
      let page = null;
      try {
        page = p.doc.loadPage(sheet.index);
        const isPlan = sheet.role === 'furniture-plan' || sheet.role === 'plan';
        const scale = renderScale(sheet.widthPt, sheet.heightPt, isPlan, planEdgePx);
        const pixmap = page.toPixmap(mupdf.Matrix.scale(scale, scale), mupdf.ColorSpace.DeviceRGB, false, true);
        const pngBase64 = Buffer.from(pixmap.asPNG()).toString('base64');
        pixmap.destroy?.();
        visionAssets.push({
          base64Data: pngBase64,
          mimeType: 'image/png',
          originalname: `${name} (Page ${sheet.index + 1})`,
        });
        rendered++;
      } catch (err) {
        console.warn(`⚠️ [PlanPreprocessor] Page ${sheet.index + 1} of "${name}" could not be rendered:`, err.message);
        continue;
      } finally {
        page?.destroy?.();
      }
      const signals = extractCadSignals(sheet.text);
      const parts = [
        `Page ${sheet.index + 1}/${sheet.pageCount} (${name}) [${ROLE_LABELS[sheet.role] || 'Drawing'}]${sheet.title ? ` — ${sheet.title}` : ''}`,
        signals.scales.length ? `Scales: ${signals.scales.join(', ')}` : null,
        signals.areas.length ? `Explicit Room Areas: ${signals.areas.join(', ')}` : null,
        signals.tags.length ? `Detected CAD Tags: ${signals.tags.join(', ')}` : null,
        signals.dims.length ? `Dimension Strings: ${signals.dims.join(', ')}` : null,
        signals.textSnippet ? `CAD Text Sample: ${signals.textSnippet}` : null,
      ].filter(Boolean);
      pageSummaries.push(parts.join('\n  '));
      sheetsRead.push({ file: fIdx, page: sheet.index + 1, role: sheet.role, title: sheet.title });
    }
    if (!rendered) {
      // No sheet could be drawn: the model gets the PDF itself, as before.
      visionAssets.push(file);
      pageSummaries.push(`Sheet "${name}" (raw PDF fallback)`);
      notPdf.add(fIdx);
    }
  }

  let geometryJobs = [];
  let geometryNote = '';
  if (geometry && pdfs.length) {
    // Two sheets at most: a read takes 10 to 30 s, and the reads of two sheets run side by
    // side only when they land on two server instances (one instance reads one at a time).
    const geo = chooseGeometrySheets(pdfs.map((p) => p.sheets), { max: 2 });
    if (notPdf.size) geometryNote = 'an image or unreadable file is in the upload';
    else if (!geo.sheets.length) geometryNote = geo.reason;
    else if (geo.sheets.some(({ file, index }) => !picked.has(`${file}:${index}`))) geometryNote = 'a plan sheet is not among the sheets the AI reads';
    else {
      for (const { file, index } of geo.sheets) {
        const p = pdfs[file];
        const sent = pdfForSheet(mupdf, p.doc, p.buf, index);
        if (!sent) { geometryNote = `sheet ${index + 1} is too large to send`; geometryJobs = []; break; }
        geometryJobs.push({ file: p.fIdx, index, name: p.file.originalname || 'plan.pdf', ...sent });
      }
    }
  }

  for (const p of pdfs) p.doc.destroy?.();

  return {
    visionAssets,
    cadContext: pageSummaries.join('\n\n'),
    sheetsRead,
    geometryJobs,
    geometryNote,
  };
}
