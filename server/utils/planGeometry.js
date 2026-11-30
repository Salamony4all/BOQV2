/**
 * Counts and sizes of a plan's furniture and sanitary ware from the drawing itself, for the
 * plan BOQ: Design & Build's extraction route reads the sheet's vectors (walls, doors and the
 * pieces drawn in them) without any AI, and its counts are reconciled with the AI's lines
 * (src/features/boq/planPieceTypes.js).
 *
 * The read runs while the AI reads the same sheets, so it adds no time unless it is the
 * slower of the two, and it is bounded: a read that is not done by the deadline is dropped
 * and the AI's list stands as it is. Reads are kept by the bytes sent, so asking again for
 * the same plan (another scope, a retry) does not read it twice.
 */
import crypto from 'node:crypto';
import { countPieces, reconcilePlanCounts, parseDimsMm, familyByKey } from '../../src/features/boq/planPieceTypes.js';

export const DESIGN_BUILD_URL = String(process.env.DESIGN_BUILD_URL || process.env.VITE_DESIGN_BUILD_URL || 'https://design-and-build-v2.vercel.app').replace(/\/+$/, '');
/** A hosted function takes request bodies up to 4.5 MB. */
export const BODY_LIMIT_BYTES = Math.floor(4.3 * 1024 * 1024);
/** A sheet read with fewer walls than this is no floor plan; its pieces are not counted. */
export const MIN_PLAN_WALLS = 8;

const CACHE_TTL_MS = 30 * 60 * 1000;
const CACHE_MAX = 30;
const cache = new Map();

const hashOf = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) { cache.delete(key); return null; }
  return hit.value;
}

function cachePut(key, value) {
  cache.set(key, { at: Date.now(), value });
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
}

export function clearGeometryCache() { cache.clear(); }

/**
 * What to send for one sheet of an open PDF: a one-sheet file as it is, else the sheet copied
 * into a PDF of its own (a fraction of the set's size, and all the route has to open). Null
 * when it is still too large for a hosted function.
 */
export function pdfForSheet(mupdf, doc, bytes, pageIndex) {
  if (doc.countPages() === 1) return bytes.length <= BODY_LIMIT_BYTES ? { body: Buffer.from(bytes), page: null } : null;
  const out = new mupdf.PDFDocument();
  try {
    out.graftPage(-1, doc, pageIndex);
    const one = Buffer.from(out.saveToBuffer('compress,garbage=compact').asUint8Array());
    return one.length <= BODY_LIMIT_BYTES ? { body: one, page: null } : null;
  } finally {
    out.destroy?.();
  }
}

/** The pieces of a read, with only what the BOQ needs. */
const compactPiece = (p) => ({
  kind: p.kind,
  subtype: p.subtype,
  room: p.room || null,
  widthM: Number(p.widthM) || 0,
  depthM: Number(p.depthM) || 0,
  shape: p.shape,
  confidence: p.confidence,
});

/**
 * Reads one sheet with Design & Build's extraction route and keeps its counts: walls, doors,
 * windows and furniture pieces. Never throws: a failed read comes back with `ok: false` and
 * the reason.
 */
export async function readSheetGeometry({ body, page = null, baseUrl = DESIGN_BUILD_URL, timeoutMs = 40000, fetchImpl = globalThis.fetch }) {
  const t0 = Date.now();
  const key = `${hashOf(body)}:${page || ''}`;
  const kept = cacheGet(key);
  if (kept) return { ...kept, cached: true, ms: 0 };
  const result = { ok: false, walls: 0, doors: 0, windows: 0, pieces: [], ms: 0, error: '' };
  try {
    const url = `${baseUrl}/api/extraction/mupdf?stream=true${page ? `&page=${page}` : ''}`;
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/pdf', accept: 'application/x-ndjson' },
      body,
      signal: AbortSignal.timeout(Math.max(1000, timeoutMs)),
    });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let done = false;
    const take = (line) => {
      if (!line.trim()) return;
      let c;
      try { c = JSON.parse(line); } catch { return; }
      if (c.type === 'stage-walls') result.walls = c.result?.walls?.length ?? 0;
      else if (c.type === 'stage-doors') result.doors = c.acceptedDoors?.length ?? 0;
      else if (c.type === 'stage-windows') result.windows = c.windowSpecs?.length ?? 0;
      else if (c.type === 'stage-furniture') {
        result.pieces = (c.furniture?.pieces || []).map(compactPiece);
        result.ok = true;
        done = true;
      } else if (c.type === 'stage-complete') {
        // A plan with no furniture symbols ends without a furniture stage: read, no pieces.
        result.ok = c.ok !== false;
        done = true;
      } else if (c.type === 'error') {
        result.error = String(c.error || 'read failed');
        done = true;
      }
    };
    while (!done) {
      const { value, done: end } = await reader.read();
      if (end) break;
      buf += decoder.decode(value, { stream: true });
      let nl;
      while (!done && (nl = buf.indexOf('\n')) >= 0) {
        take(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
      }
    }
    if (!done && buf) take(buf);
    try { await reader.cancel(); } catch { /* finished */ }
    if (!result.ok && !result.error) result.error = 'no furniture stage in the answer';
  } catch (err) {
    result.error = err?.name === 'TimeoutError' ? 'timed out' : String(err?.message || err);
  }
  result.ms = Date.now() - t0;
  // A read is kept, and so is a definite no (a 4xx, or the route finding no walls); a crash
  // or a timeout may go another way next time, and the route may finish the read meanwhile.
  if (result.ok || /^HTTP 4\d\d$|No building region/.test(result.error)) cachePut(key, result);
  return result;
}

/**
 * Reads every sheet of `jobs` ([{ file, index, name, body, page }]) at once, each bounded by
 * `deadline` (epoch ms). The pieces count only when every sheet was read as a floor plan
 * (enough walls): counts of part of the plan would mislead.
 */
export async function readPlanGeometry(jobs = [], { deadline = Date.now() + 40000, baseUrl, fetchImpl, log = () => {} } = {}) {
  if (!jobs.length) return { usable: false, sheets: [], pieces: [], note: '' };
  const sheets = await Promise.all(jobs.map(async (job) => {
    const r = await readSheetGeometry({ body: job.body, page: job.page, baseUrl, fetchImpl, timeoutMs: deadline - Date.now() });
    log(`  📐 [Plan Geometry] ${job.name || 'plan'} sheet ${job.index + 1}: ${r.ok ? `${r.walls} walls, ${r.doors} doors, ${r.pieces.length} pieces` : `not read (${r.error})`} in ${r.ms} ms${r.cached ? ' (kept read)' : ''}`);
    return { file: job.file, page: job.index + 1, name: job.name || '', ok: r.ok, walls: r.walls, doors: r.doors, windows: r.windows, pieces: r.pieces, ms: r.ms, cached: !!r.cached, error: r.error };
  }));
  const failed = sheets.find((s) => !s.ok);
  if (failed) return { usable: false, sheets, pieces: [], note: `sheet ${failed.page} not read (${failed.error})` };
  const notPlan = sheets.find((s) => s.walls < MIN_PLAN_WALLS);
  if (notPlan) return { usable: false, sheets, pieces: [], note: `sheet ${notPlan.page} reads as no floor plan (${notPlan.walls} walls)` };
  const pieces = sheets.flatMap((s) => s.pieces);
  return { usable: true, sheets, pieces, note: '' };
}

const lineText = (item) => [item.name, item.description].filter(Boolean).join(' — ');
const DIMS_RE = /(\d{3,4}(?:\.\d+)?)\s*(?:mm)?\s*[x×*]\s*(\d{3,4}(?:\.\d+)?)(?:\s*(?:mm)?\s*[x×*]\s*(\d{2,4}(?:\.\d+)?))?(?:\s*mm)?/i;

/** A description with its size replaced by (or, without one, followed by) the drawing's. */
export function withSize(description, sizeText) {
  const d = String(description || '').trim();
  if (DIMS_RE.test(d)) return d.replace(DIMS_RE, sizeText);
  return d ? `${d.replace(/[;.\s]+$/, '')} (${sizeText})` : sizeText;
}

const appendEvidence = (item, note) => ({ ...item, evidence: [item.evidence, note].filter(Boolean).join(' · ') });

/**
 * The AI's plan items with the drawing's counts and sizes applied (reconcilePlanCounts), and
 * a summary of what changed. Each item the drawing speaks to gets `countCheck` ({ drawing,
 * ai, family, action }) and a note in its evidence; lines the drawing shows and the AI did
 * not list are added. Items are returned unchanged when the geometry is not usable.
 */
export function applyPlanGeometry(items = [], geometry = null, { includeFitout = false } = {}) {
  const base = {
    read: !!geometry?.sheets?.length,
    usable: !!geometry?.usable,
    note: geometry?.note || '',
    sheets: (geometry?.sheets || []).map(({ pieces, ...s }) => ({ ...s, pieces: pieces?.length || 0 })),
    confirmed: 0,
    changed: 0,
    added: 0,
    kept: 0,
    sized: 0,
    families: {},
  };
  if (!geometry?.usable) return { items, geometry: base };
  const counts = countPieces(geometry.pieces);
  const read = [...counts.values()].reduce((n, e) => n + e.count, 0);
  if (!read) return { items, geometry: { ...base, usable: false, note: 'no furniture symbols read on the drawing' } };

  const lines = items.map((item, i) => ({ id: i, text: lineText(item), qty: item.qty, unit: item.unit, dims: parseDimsMm(item.dimensions) || parseDimsMm(item.description) }));
  const result = reconcilePlanCounts(lines, counts, { includeFitout });
  const out = items.map((item) => ({ ...item }));
  const changeById = new Map(result.changes.map((c) => [c.id, c]));
  const sizeById = new Map(result.sizes.map((s) => [s.id, s]));

  for (const [family, f] of Object.entries(result.families)) {
    if (f.action === 'added' || f.action === 'measured') continue;
    const label = familyByKey(family)?.label || family;
    for (const id of f.lines) {
      const check = { drawing: f.geometry, ai: f.ai, family, label, action: f.action, read };
      let item = { ...out[id], countCheck: check };
      const change = changeById.get(id);
      if (f.action === 'confirmed') {
        item = appendEvidence({ ...item, countSource: 'drawing', confidence: 'high' }, `The drawing's count agrees: ${f.geometry}`);
      } else if (f.action === 'geometry') {
        if (change) item = { ...item, qty: change.to, countCheck: { ...check, was: change.from } };
        item = appendEvidence({ ...item, countSource: 'drawing' }, `Counted on the drawing: ${f.geometry} (the AI read ${f.ai})`);
      } else if (f.action === 'kept-ai') {
        item = appendEvidence({ ...item, countSource: 'ai' }, `The drawing shows ${f.geometry}, the AI read ${f.ai}: the AI's count is kept, worth a check`);
      } else if (f.action === 'not-in-drawing') {
        item = appendEvidence({ ...item, countSource: 'ai' }, 'Not found among the symbols on the drawing');
      }
      const size = sizeById.get(id);
      if (size) {
        item = appendEvidence({ ...item, dimensions: size.text, description: withSize(item.description, size.text), sizeSource: 'drawing' }, `Size measured on the drawing: ${size.text}`);
      }
      out[id] = { ...item, countCheck: { ...item.countCheck, qty: item.qty } };
    }
    base.families[family] = { drawing: f.geometry, ai: f.ai, action: f.action };
    if (f.action === 'confirmed') base.confirmed += 1;
    else if (f.action === 'geometry') base.changed += 1;
    else if (f.action === 'kept-ai') base.kept += 1;
  }
  base.sized = result.sizes.length;

  for (const a of result.additions) {
    base.families[a.family] = { drawing: (base.families[a.family]?.drawing || 0) + a.qty, ai: 0, action: 'added' };
    base.added += 1;
    out.push({
      location: a.location,
      scope: a.fitout ? 'Fitout (MEP)' : 'Furniture',
      code: '',
      name: a.label,
      dimensions: a.sizeText,
      materialSpec: '',
      categoryHint: a.category || '',
      confidence: 'medium',
      evidence: `Counted ${a.qty} on the drawing; the AI read did not list ${a.qty === 1 ? 'it' : 'them'}`,
      description: a.sizeText ? `${a.label} (${a.sizeText})` : a.label,
      qty: a.qty,
      unit: 'Nos',
      countSource: 'drawing',
      sizeSource: a.sizeText ? 'drawing' : undefined,
      countCheck: { drawing: a.qty, ai: 0, family: a.family, label: familyByKey(a.family)?.label || a.family, action: 'added', qty: a.qty },
    });
  }
  return { items: out, geometry: base };
}

/** One line for the plan summary: what the drawing check did, or why it did not run. */
export function geometrySummaryLine(g) {
  if (!g || (!g.read && !g.note)) return '';
  if (!g.usable) return g.note ? `Drawing count check skipped: ${g.note}.` : '';
  const parts = [];
  if (g.confirmed) parts.push(`${g.confirmed} confirmed`);
  if (g.changed) parts.push(`${g.changed} corrected`);
  if (g.added) parts.push(`${g.added} added`);
  if (g.kept) parts.push(`${g.kept} to check`);
  return parts.length ? `Counts checked against the drawing: ${parts.join(', ')}.` : 'Counts checked against the drawing.';
}
