import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { promises as fs } from 'node:fs';
import fsSync from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import process from 'node:process';


const execFileAsync = promisify(execFile);
import { renderPDFWithLayoutMuPDF } from './utils/pdfRendererMupdf.js';
import { uploadToSupabase, supabase } from './utils/supabaseStorage.js';

import { extractGeometricTable } from './geometricTableParser.js';

export const EXTRACTOR_VERSION = 'wordpdf-universal-v22.0-dynamic-header-boq-spec';
const PAGE_BREAK = '\f';

export function normalizeInlineText(value = '') {
  return String(value || '')
    .replace(/\u00a0/g, ' ')
    .replace(/[\uFFFD]+/g, ' ')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

export function normalizeStructuredText(value = '') {
  return String(value || '')
    .replace(/\r\n?/g, '\n')
    .split(PAGE_BREAK)
    .map(page => page.split('\n').map(normalizeInlineText).join('\n').replace(/\n{3,}/g, '\n\n').trim())
    .join(`\n${PAGE_BREAK}\n`)
    .trim();
}

function cell(value = '', source = 'extracted', extra = {}) {
  return { value: normalizeInlineText(value), image: null, images: [], source, confidence: source === 'extracted' ? 0.98 : 0.8, ...extra };
}
function safeNumber(v) {
  const s = String(v ?? '').replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  return s ? Number(s[0]) : null;
}
function money(v) { const n = safeNumber(v); return n === null ? '' : n.toFixed(3).replace(/\.000$/, '.000'); }
function pageOfIndex(text, index) { return text.slice(0, index).split(PAGE_BREAK).length; }
function warning(code, message, extra = {}) { return { code, message, ...extra }; }

async function emit(callback, value) {
  try { await callback?.(value); } catch (error) { console.warn(`[${EXTRACTOR_VERSION}] progress callback failed: ${error.message}`); }
}

// Reconstructs pdftotext-`-layout`-style text from MuPDF structured text:
// clusters lines into visual rows by y-center, orders by x, and pads gaps so
// multi-column BOQ rows land on ONE text line (what all v12/v16/v17 regex
// parsers were written against). Raw asText() emits one cell per line, which
// destroys row structure and makes every parser miss.
export function mupdfLayoutPageText(page) {
  const lines = [];
  let cur = null;
  const flush = () => { if (cur && cur.text.trim()) lines.push(cur); cur = null; };
  page.toStructuredText().walk({
    beginLine(bbox) { flush(); cur = { x0: bbox[0], y0: bbox[1], x1: bbox[2], y1: bbox[3], text: '' }; },
    onChar(c) { if (cur) cur.text += c; },
    endLine() { flush(); }
  });
  flush();

  lines.sort((a, b) => (a.y0 + a.y1) - (b.y0 + b.y1) || a.x0 - b.x0);
  const rows = [];
  for (const ln of lines) {
    const cy = (ln.y0 + ln.y1) / 2;
    const h = ln.y1 - ln.y0;
    const row = rows.find(r => Math.abs(r.cy - cy) <= Math.max(h, r.h) * 0.6);
    if (row) { row.items.push(ln); row.cy = (row.cy + cy) / 2; row.h = Math.max(row.h, h); }
    else rows.push({ cy, h, items: [ln] });
  }
  rows.sort((a, b) => a.cy - b.cy);

  const CH = 5; // ~char width in PDF units
  return rows.map(r => {
    r.items.sort((a, b) => a.x0 - b.x0);
    let out = '', xEnd = 0;
    for (const it of r.items) {
      out += ' '.repeat(Math.max(1, Math.round(((out ? it.x0 - xEnd : it.x0)) / CH))) + it.text.trim();
      xEnd = it.x1;
    }
    return out;
  }).join('\n');
}

export async function mupdfLayoutPages(pdfPath) {
  const mupdf = await import('mupdf');
  const data = await fs.readFile(pdfPath);
  const doc = mupdf.Document.openDocument(new Uint8Array(data), 'application/pdf');
  const pages = [];
  for (let i = 0; i < doc.countPages(); i++) {
    try {
      const text = mupdfLayoutPageText(doc.loadPage(i));
      if (text && text.trim()) pages.push(text);
    } catch (e) {}
  }
  return pages;
}

async function pdfToTextMupdf(pdfPath) {
  const pages = await mupdfLayoutPages(pdfPath);
  return normalizeStructuredText(pages.join(`\n${PAGE_BREAK}\n`));
}

async function pdfToTextVercel(pdfPath, workDir) {
  // MuPDF-WASM is the proven text path: it recovers full row sets on both branded
  // (68 rows, LF-xxx codes) and non-branded (36 rows) schedules, matching Vercel output.
  // Native `pdftotext -layout` under-recovers locally (56 / 14 rows) and is kept only
  // as opt-in fallback via PDF_TEXT_ENGINE=pdftotext.
  if (process.env.PDF_TEXT_ENGINE !== 'pdftotext') {
    try {
      return await pdfToTextMupdf(pdfPath);
    } catch (err) {
      console.log(`[WordPdfExtractorVercel] MuPDF text failed (${err.message}), falling back to pdftotext...`);
    }
  }
  // On Vercel the native `pdftotext` (Poppler) binary is not present in the
  // serverless runtime, so the exec always throws. Skip it entirely there and
  // go straight to the pure-JS WebAssembly MuPDF text path (no wasted spawn,
  // no error noise, faster cold path).
  if (process.env.VERCEL === '1') {
    return pdfToTextMupdf(pdfPath);
  }
  try {
    const output = path.join(workDir, 'document.txt');
    await execFileAsync('pdftotext', ['-layout', '-enc', 'UTF-8', pdfPath, output], { timeout: 300_000, maxBuffer: 8 * 1024 * 1024 });
    return normalizeStructuredText(await fs.readFile(output, 'utf8'));
  } catch (err) {
    console.log(`[WordPdfExtractorVercel] pdftotext unavailable (${err.message}). Using WebAssembly MuPDF direct text...`);
    return pdfToTextMupdf(pdfPath);
  }
}

// v16 Parsers
export function joinSplitBillNumbers(text) {
  const lines = text.split('\n');
  for (let i = 0; i < lines.length - 1; i++) {
    const line = lines[i];
    const nextLine = lines[i + 1];
    const billMatch = line.match(/^([ \t]*Bill\s+No\.?)(?![ \t]*\d)/i);
    if (billMatch) {
      const numMatch = nextLine.match(/^([ \t]*)(0*\d+\.\d+)\b/);
      if (numMatch) {
        const numberStr = numMatch[2];
        lines[i] = line.replace(/^([ \t]*Bill\s+No\.?)/i, `$1 ${numberStr}`);
        lines[i + 1] = nextLine.replace(/^([ \t]*)(0*\d+\.\d+)\b/, `$1${' '.repeat(numberStr.length)}`);
      }
    }
  }
  return lines.join('\n');
}

function parseBillNo(rawText) {
  const text = joinSplitBillNumbers(rawText);
  if (!/Bill\s+No\.?\s*\d+\.\d+/i.test(text)) return null;
  const starts = [...text.matchAll(/Bill\s+No\.?\s*(\d+\.\d+)\b/gi)];
  const rows = [];
  const uomQtyRx = /\b(LS|job|m3|m2|m²|M\.L\.?|ML|No\.?|Nos|PCS|Set|Lot|Each|Item|m)\s+([\d,.]+)\b/i;
  const codeRx = /\b(?:Item\s+Code\s+)?([A-Z]{1,6}[-_]\d{1,4}[A-Z]?)\b/gi;
  for (let i = 0; i < starts.length; i++) {
    const m = starts[i];
    const end = i + 1 < starts.length ? starts[i + 1].index : text.length;
    const segment = normalizeInlineText(text.slice(m.index + m[0].length, end));
    const uqMatches = [...segment.matchAll(new RegExp(uomQtyRx.source, 'gi'))];
    const uq = uqMatches.at(-1); if (!uq) continue;
    const before = normalizeInlineText(segment.slice(0, uq.index));
    const after = segment.slice((uq.index || 0) + uq[0].length);
    // Financial values are always parsed from the numeric tail after UOM/quantity.
    // Product-code digits such as LA-102 are before UOM and can never become rates.
    const nums = [...after.matchAll(/\b[\d,]+(?:\.\d+)?\b/g)].map(x => x[0]);
    if (nums.length < 2) continue;
    const rateText = nums[0], amountText = nums[1];
    const codes = [...before.matchAll(codeRx)].map(x=>x[1].toUpperCase());
    const productCode = [...new Set(codes)].join(' / ');
    const infoRx = /\b(?:Item\s+Code\s+[A-Z0-9_/-]+(?:\s+and\s+[A-Z0-9_/-]+)?|As per specifications|To the approval of the Engineer|Brushed brass finish)\s*$/i;
    const info = before.match(infoRx);
    const additional = info ? normalizeInlineText(info[0]) : '';
    const details = info ? normalizeInlineText(before.slice(0, info.index)) : before;
    const qty=safeNumber(uq[2]), rate=safeNumber(rateText), amount=safeNumber(amountText);
    if (!details || qty===null || rate===null || amount===null) continue;
    rows.push({id:`bill-${m[1]}`,pageNum:pageOfIndex(text,m.index),sectionLabel:'',cells:[cell(`Bill No. ${m[1]}`),cell(productCode),cell(details),cell(additional),cell(uq[1]),cell(uq[2]),cell(rateText),cell(amountText)],provenance:{parser:'bill-no',sourceRange:[m.index,end]},warnings:Math.abs(qty*rate-amount)>Math.max(.01,amount*.001)?[warning('ARITHMETIC_MISMATCH',`${qty} x ${rate} != ${amount}`)]:[]});
  }
  return candidate('Bill No BOQ',['Item No','Product Code','Item Description','Additional Information','UOM','Quantity','Rate','Amount'],rows,'bill-no',.99);
}
function parseSerialFinancial(text) {
  if (!/Sl\.?No\s+(Image Reference|Img\s*\.?\s*Ref|Image\s+Referenc)\s+(Item Description|Discription|Description)\s+(QTY|Qty)/i.test(text)) return null;
  const rows = [];
  const lineRx = /^[ \t]*(\d{1,4})[ \t]+(?:(.*?)[ \t]+)?(\d+(?:\.\d+)?)[ \t]+(Nos\.?|No\.?|PCS|Set|Lot|Each|M2|SQM|LM|Sqm\.?|m2|m²|Sq\.?Ft\.?|SqFt)[ \t]+([\d,]+(?:\.\d+)?)[ \t]+([\d,]+(?:\.\d+)?)[ \t]*$/gmi;
  const matches = [...text.matchAll(lineRx)];
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const prevEnd = i ? matches[i - 1].index + matches[i - 1][0].length : Math.max(0, m.index - 2000);
    let context = normalizeInlineText(text.slice(prevEnd, m.index));
    const originMatches = [...context.matchAll(/\b(LOCAL[-\s]*UAE|FAR\s+EAST)\b/gi)];
    const originMatch = originMatches.at(-1);
    const origin = originMatch ? originMatch[1].replace(/\s+/g, ' ').toUpperCase() : '';
    let desc = originMatch ? normalizeInlineText(context.slice(originMatch.index + originMatch[0].length)) : context;
    desc = normalizeInlineText([desc, m[2]].filter(Boolean).join(' '));
    desc = desc.replace(/Date:.*?Total \(AED\)/i, '').replace(/Page \d+ of \d+.*$/i, '').trim();
    if (!desc) continue;
    const qty = safeNumber(m[3]); const rate = safeNumber(m[5]); const amount = safeNumber(m[6]);
    rows.push({ id: `serial-${m[1]}`, pageNum: pageOfIndex(text, m.index), sectionLabel: '', cells: [cell(m[1]), cell(origin), cell(desc), cell(m[3]), cell(m[4]), cell(m[5]), cell(m[6])], provenance: { parser: 'serial-financial' }, warnings: Math.abs(qty * rate - amount) > 0.02 ? [warning('ARITHMETIC_MISMATCH', `${qty} x ${rate} != ${amount}`)] : [] });
  }
  return candidate('Serial Financial BOQ', ['SL.No','Image Reference','Item Description','QTY','Unit','Unit Price','Total'], rows, 'serial-financial', 0.98);
}

function parseSedus(text) {
  if (!/Sedus/i.test(text) || !/Position Net/i.test(text)) return null;
  const rows = [];
  const rx = /(?:^|\n)\s*(\d+(?:\.\d+){2,})\s+([A-Za-z0-9-]+)\s+([\s\S]*?)(\d[\d,]*)\s+[\s\S]*?Position Net\s+([\d,]+\.\d{2})\s+([\d,]+\.\d{2})/g;
  let m;
  while ((m = rx.exec(text)) !== null) {
    const qty = safeNumber(m[4]); const rate = safeNumber(m[5]); const amount = safeNumber(m[6]);
    let desc = normalizeInlineText(m[3]).replace(/Article code \/ description Quantity SP\/EUR.*$/i, '').slice(0, 1200);
    if (!desc || qty === null || rate === null || amount === null || qty > 100000) continue;
    const alternative = /Alternative position Not included in total amount/i.test(m[0]);
    rows.push({ id: `sedus-${m[1]}-${m[2]}`, pageNum: pageOfIndex(text, m.index), sectionLabel: '', cells: [cell(m[1]), cell(m[2]), cell(desc), cell(m[4]), cell(m[5]), cell(m[6])], alternative, provenance: { parser: 'sedus-position' }, warnings: Math.abs(qty * rate - amount) > Math.max(0.02, amount * 0.001) ? [warning('ARITHMETIC_MISMATCH', `${qty} x ${rate} != ${amount}`)] : [] });
  }
  return candidate('Sedus Position Quote', ['Hierarchy','Article Code','Description','Quantity','SP/EUR','TP/EUR'], rows, 'sedus-position', 0.96);
}

const CANONICAL_HEADER = ['S.No', 'Image', 'Product Code', 'Item Description', 'Unit', 'Quantity', 'Unit Rate', 'Total'];

function cleanDescription(value) {
  return normalizeInlineText(value)
    .replace(/Article code \/ description\s+Quantity\s+SP\/EUR\s*\(excl\. VAT\)\s+TP\/EUR\s*\(excl\. VAT\)/gi, ' ')
    .replace(/Page\s+\d+\s+of\s+\d+/gi, ' ')
    .replace(/Position Net\s+[\d,.]+\s+[\d,.]+/gi, ' ')
    .replace(/Intermediate total:[\s\S]*$/i, ' ')
    .replace(/Alternative position Not included in total amount/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseOfmlProductSummary(text) {
  if (!/Sedus/i.test(text) || !/Intermediate total:\s*FU-/i.test(text)) return null;
  const familyRx = /^[ \t]*(\d+(?:\.\d+){2})[ \t]*(?:\n[ \t]*)?(FU-[A-Z0-9_#]+-[A-Z0-9_#/-]+)[ \t]+([^\n]+)/gmi;
  const starts = [...text.matchAll(familyRx)];
  const rows = [];
  for (let i = 0; i < starts.length; i++) {
    const m = starts[i]; const end = i + 1 < starts.length ? starts[i + 1].index : text.length;
    const block = text.slice(m.index, end);
    const hierarchy = m[1], productCode = m[2], familyTitle = normalizeInlineText(m[3]);
    const childRx = new RegExp(`^[ \\t]*${hierarchy.replace(/\./g,'\\.')}\\.(\\d+)[ \\t]*([\\d,]+)?[ \\t]*\\n[ \\t]*([A-Za-z0-9-]+)[ \\t]*\\n([\\s\\S]*?)(?=^[ \\t]*Series:|^[ \\t]*Position Net)`, 'mi');
    const child = block.match(childRx);
    const qty = child?.[2] ? child[2].replace(/,/g, '') : '';
    const articleCode = child?.[3] || '';
    let technical = cleanDescription(child?.[4] || '');
    technical = technical.replace(/SP\/EUR\s+TP\/EUR\s+Article code \/ description\s+Quantity\s+\(excl\. VAT\)\s+\(excl\. VAT\)/gi, ' ').trim();
    const positions = [...block.matchAll(/Position Net[ \t]+([\d,]+\.\d{2})[ \t]+([\d,]+\.\d{2})/g)];
    let commercial = positions[0];
    for (const pos of positions) {
      const preceding = block.slice(Math.max(0, pos.index - 350), pos.index);
      if (!/Alternative position Not included in total amount/i.test(preceding)) { commercial = pos; break; }
    }
    const totalRx = new RegExp(`Intermediate total:[ \\t]*${productCode.replace(/[-/\\^$*+?.()|[\]{}]/g,'\\$&')}[^\\n]*?([\\d,]+\\.\\d{2})`, 'i');
    const total = block.match(totalRx)?.[1] || commercial?.[2] || '';
    const rate = commercial?.[1] || '';
    const desc = [familyTitle, technical, articleCode ? `Manufacturer Article: ${articleCode}` : ''].filter(Boolean).join('\n\n');
    const childOffset = child && child.index !== undefined ? child.index : 0;
    const itemPage = pageOfIndex(text, m.index + childOffset);
    rows.push({ id: `ofml-${productCode}`, pageNum: itemPage, sectionLabel: '', isHeader: false, isSummary: false,
      cells: [cell(String(rows.length + 1)), cell(''), cell(productCode), cell(desc), cell(''), cell(qty), cell(rate), cell(total)],
      metadata: { serialAnchor: productCode, hierarchy, articleCode, alternative: false, sourceRange: [m.index, end] },
      provenance: { parser: 'ofml-product-summary', anchor: productCode }, warnings: [] });
  }
  return candidate('Product Schedule', CANONICAL_HEADER, rows, 'ofml-product-summary', 0.985);
}

function parseGenericFinancialSchedule(text) {
  if (!/(S\.?No|SL\.?No).{0,120}(DESCRIPTION|Description).{0,100}(UNIT|Unit).{0,50}(QTY|Qty).{0,80}(RATE|Rate).{0,80}(AMOUNT|Amount)/i.test(normalizeInlineText(text))) return null;
  const rx = /^[ \t]*(\d{1,4})[ \t]+(.*?)[ \t]*(SET|EA|No(?:’s|'s|s|\.)?|PCS|Pcs|Lot|Each|Item|M2|m2|SQM|LM|ML|job|LS)[ \t]+([\d,.]+)[ \t]+([\d,.]+)[ \t]+([\d,.]+)[ \t]*$/gmi;
  const matches = [...text.matchAll(rx)].filter(m => Number(m[1]) > 0 && Number(m[1]) < 10000);
  const rows = [];
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const prior = i ? matches[i - 1].index + matches[i - 1][0].length : Math.max(0, m.index - 3000);
    let context = text.slice(prior, m.index);
    const pageHeader = context.lastIndexOf('S.No'); if (pageHeader >= 0) context = context.slice(pageHeader + 4);
    let desc = normalizeInlineText([context, m[2]].filter(Boolean).join(' '));
    desc = desc.replace(/^(REF\.IMAGE|DESCRIPTION|UNIT|QTY|RATE|AMOUNT \([^)]+\))+/i, '').replace(/^(CUSTOM|FAREAST|FAR EAST|LOCAL[- ]UAE)\s+/i, '').trim();
    if (desc.length < 3) desc = `Item ${m[1]}`;
    const qty = safeNumber(m[4]), rate = safeNumber(m[5]), amount = safeNumber(m[6]);
    rows.push({ id: `generic-${m[1]}`, pageNum: pageOfIndex(text, m.index), sectionLabel: '', cells: [cell(m[1]), cell(''), cell(desc), cell(m[3]), cell(m[4]), cell(m[5]), cell(m[6])], provenance: { parser: 'generic-financial' }, warnings: Math.abs(qty * rate - amount) > Math.max(.02, amount * 0.001) ? [warning('ARITHMETIC_MISMATCH', `${qty} x ${rate} != ${amount}`)] : [] });
  }
  return candidate('Universal Product Schedule', ['S.No','Image','Description','Unit','QTY','Rate','Amount'], rows, 'generic-financial', 0.96);
}

function parseHierarchicalBoq(text) {
  if (!/(Item\s*No|Item\s+Description).{0,150}(Description|Unit).{0,100}(Unit|Qty)/i.test(normalizeInlineText(text))) return null;
  const lines = text.split('\n'); const rows = [];
  const lineRx = /^[ \t]*(\d{1,3}(?:\.\d{1,3})+)[ \t]+(?:(.*?)[ \t]+)?(job|m3|M3|M\.L\.?|ML|No\.?|NO|Nos|PCS|Set|Lot|Each|Item|m2|m²|SQM|LM)[ \t]+([\d,.]+)(?:[ \t]+([\d,.]+))?(?:[ \t]+([\d,.]+))?[ \t]*$/i;
  let page = 1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes(PAGE_BREAK)) page++;
    const m = lines[i].match(lineRx); if (!m) continue;
    let desc = normalizeInlineText(m[2]);
    if (desc.length < 3) {
      const follow = [];
      for (let j=i+1; j<Math.min(lines.length,i+5); j++) {
        if (/^[ \t]*\d{1,3}(?:\.\d{1,3})+\b/.test(lines[j])) break;
        if (normalizeInlineText(lines[j])) follow.push(lines[j]);
      }
      desc = normalizeInlineText(follow.join(' '));
    }
    if (desc.length < 3) desc = `BOQ item ${m[1]}`;
    rows.push({ id: `hier-${m[1]}`, pageNum: page, sectionLabel: m[1].split('.')[0], cells: [cell(m[1]), cell(''), cell(desc), cell(m[3]), cell(m[4]), cell(m[5] || ''), cell(m[6] || '')], provenance: { parser: 'hierarchical-boq' }, warnings: [] });
  }
  return candidate('Hierarchical BOQ', ['Item No','Image','Description','Unit','Qty','Unit Cost','Total Cost'], rows, 'hierarchical-boq', 0.97);
}

// v17 Parsers
const cleanV17 = v => String(v ?? '').replace(/\u00a0/g, ' ').replace(/[\uFFFD]+/g, ' ').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, ' ').trim();
const cV17 = (value = '', images = []) => ({ value: cleanV17(value), images: Array.isArray(images) ? images : [], image: images?.[0] || null, isMerged: false });
const rowV17 = (v, pageNum = 1, metadata = {}) => ({ cells: v.map(x => cV17(x)), isHeader: false, isSummary: false, pageNum, sectionLabel: '', metadata });
function cleanDescV17(s) { return cleanV17(s).replace(/^(?:DESCRIPTION|Item Description|IMAGE REF|FINISH|Unit|Quantity|Unit Rate|Amount R\.O\.)\s*/i, '').replace(/\b(?:teknion Page \d+ of \d+|www\.teknion\.com)\b.*$/i, '').trim(); }

export function parseTeknionV17(raw) {
  const text = cleanV17(raw); if (!/teknion/i.test(text) || !/Unit Net Price/i.test(text)) return null;
  const rx = /(\d{3})\.\s+(FU-[A-Z]{2}-[A-Z0-9]+)\s+Description:\s*(\d[\d,]*)\s+\$([\d,]+\.\d{2})\s+\$([\d,]+\.\d{2})\s+(.+?)(?=\s+\d{3}\.\s+FU-|\s+teknion\s+Page|\s+Total\s+Product\s+Net|$)/gi;
  const rows = []; let m; while ((m = rx.exec(text))) rows.push(rowV17([m[1], '', m[2], cleanDescV17(m[6]), '', m[3], m[4], m[5]], Math.max(1, Math.ceil(rows.length / 6)), { serialAnchor: m[1], productAnchor: m[2] }));
  if (rows.length < 10) return null; 
  return candidateV17('Product Schedule', rows, 'universal-v17-teknion', 0.99, { totalProductNet: (text.match(/Total Product Net[^$]*\$([\d,]+\.\d{2})/i) || [])[1] || '' });
}

export function parseStudio184V17(raw) {
  const text = cleanV17(raw);
  const hasStudioTitle = /STUDIO\s*-?\s*184\s*KEYS/i.test(text);
  const hasStudioHeader = /SN\s+Location\s+INDICATIVE\s+IMAGE/i.test(text) || (/SN\s+Location/i.test(text) && /TOTAL AMOUNT/i.test(text));
  if (!(hasStudioTitle || hasStudioHeader) || !/UNIT RATE/i.test(text)) return null;
  const starts = [...text.matchAll(/(?:^|\s)(\d{1,3})\s+(TWIN BED|LIVING ROOM|BAR CHAIR|CONSOLE TABLE|ARTWORK|CURTAIN)\s+/gi)]; const rows = [];
  for (let i = 0; i < starts.length; i++) { const m = starts[i], end = i + 1 < starts.length ? starts[i + 1].index : text.length, seg = text.slice(m.index + m[0].length, end); const tail = seg.match(/\b(\d[\d,]*)\s+([\d,]+\.\d{2})\s+(?:QAR\s+)?([\d,]+\.\d{2})(?:\s+QAR)?\b/i); if (!tail) continue; let desc = cleanDescV17(seg.slice(0, tail.index)); if (!desc) continue; rows.push(rowV17([m[1], '', '', `${cleanV17(m[2])}\n\n${desc}`, '', tail[1], tail[2], tail[3]], pageOfIndex(raw, m.index), { serialAnchor: m[1], location: cleanV17(m[2]) })); }
  if (rows.length < 8) return null; 
  return candidateV17('Product Schedule', rows, 'universal-v17-studio184', 0.985, { currency: 'QAR' });
}

export function parseMuscatNestedV17(raw) {
  const text = String(raw || ''); if (!/MUSCAT UNIVERSITY NEW CAMPUS/i.test(text) || !/Unit Rate/i.test(text)) return null;
  const lines = text.split(/\r?\n/); const anchors = [];
  const lineRx = /^\s*([A-Z])\s+(.*?)\s+(Nr|No|item|m|Nos\.?|PCS|Set|Each)\s+(\d[\d,]*|-)\s+([\d,]+\.\d{2,3}|RATE ONLY|EXCLUDED)\s+([\d,]+\.\d{2,3}|RATE ONLY|EXCLUDED)\s*$/i;
  for (let i = 0; i < lines.length; i++) { const m = lines[i].match(lineRx); if (m) anchors.push({ i, m }); }
  const rows = [];
  for (let a = 0; a < anchors.length; a++) {
    const { i, m } = anchors[a], end = a + 1 < anchors.length ? anchors[a + 1].i : lines.length; const block = [m[2], ...lines.slice(i + 1, end)].join(' '); const refs = [...block.matchAll(/Ref\.\s*([A-Z0-9][A-Z0-9.,\/-]*)/gi)]; const ref = refs.at(-1); const code = ref ? cleanV17(ref[1]).replace(/,$/, '') : ''; let desc = cleanDescV17(block); desc = desc.replace(/\b(?:LOCAL UAE|FAREAST|NARBUTAS\s*-?\s*LITHUANIA|B&T\s*-?\s*TURKEY|SEDIA|SOKOA\s*-?\s*FRANCE|FURNWARENEWZELAND)\b/gi, ' ').replace(/\s+/g, ' ').trim(); if (!desc || /^(Page No|BILL|TOTAL|SUB TOTAL)/i.test(desc)) continue; const serial = String(rows.length + 1); rows.push(rowV17([serial, '', code, desc, m[3], m[4], m[5], m[6]], pageOfIndex(raw, lines.slice(0, i).join('\n').length), { serialAnchor: code || serial, sourceItemLabel: m[1] }));
  }
  if (rows.length < 10) return null; 
  return candidateV17('Product Schedule', rows, 'universal-v17-muscat-nested', 0.985, { currency: 'OMR' });
}

function parseCivilBoq(text) {
  if (!/Restoration Work/i.test(text) && !/CIVIL WORK/i.test(text)) return null;
  const rows = [];
  const lineRx = /^[ \t]*(\d+)[ \t]+(?:(.*?)[ \t]+)?([\d,]+(?:\.\d+)?)[ \t]+(Cum|Sqm|Nos?\.?|Rm|Kg|MT|Job|L\.?S\.?|P\.?C\.?|Bag|Rft|RM|Rm)[ \t]+([\d,]+(?:\.\d+)?)[ \t]+([\d,]+(?:\.\d+)?)[ \t]*$/gmi;
  const matches = [...text.matchAll(lineRx)];
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const prevEnd = i ? matches[i - 1].index + matches[i - 1][0].length : Math.max(0, m.index - 3000);
    let context = text.slice(prevEnd, m.index);
    let desc = normalizeInlineText([context, m[2]].filter(Boolean).join(' '));
    desc = desc.replace(/Sr\s+Item\s+Total\s+Item Description\s+Rate\s+Unit\s+Amount\s+No\.\s+Code\s+Quantity/gi, '').trim();
    const rateText = m[3];
    const qtyText = m[5];
    const amountText = m[6];
    rows.push({
      id: `civil-${m[1]}`,
      pageNum: pageOfIndex(text, m.index),
      sectionLabel: '',
      cells: [cell(m[1]), cell(''), cell(desc), cell(m[4]), cell(qtyText), cell(rateText), cell(amountText)],
      provenance: { parser: 'civil-boq' },
      warnings: []
    });
  }
  return candidate('Civil BOQ', ['S.No', 'Product Code', 'Item Description', 'Unit', 'QTY', 'Rate', 'Amount'], rows, 'civil-boq', 0.98);
}

function parseTenderBoq(text) {
  if (!/Page\s+Item Description/i.test(text) || !/Uom\s+Quantity/i.test(text)) return null;
  const rows = [];
  const lines = text.split('\n');
  const rowValueRx = /[ \t]+(m|m2|m3|m²|No\.?|Nos?|Sum|Each|job|hr|Pcs|Set|Lot|LS|Sum)[ \t]+([\d,.]+)[ \t]+([\d,.]+)(?:[ \t]+([\d,.]+))?[ \t]*$/i;
  
  let currentPos = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = line.match(rowValueRx);
    if (m) {
      let itemNumber = '';
      let startIdx = i;
      for (let j = i; j >= Math.max(0, i - 10); j--) {
        const matchStart = lines[j].match(/^([ \t]*\d+(?:[ \t]+\d+)*)[ \t]+[A-Za-z]/);
        if (matchStart) {
          itemNumber = matchStart[1].trim().replace(/[ \t]+/g, '.');
          startIdx = j;
          break;
        }
      }
      
      const descLines = [];
      for (let k = startIdx; k <= i; k++) {
        let lText = lines[k];
        if (k === startIdx) {
          lText = lText.replace(/^([ \t]*\d+(?:[ \t]+\d+)*)/, '');
        }
        if (k === i) {
          lText = lText.slice(0, lText.length - m[0].length);
        }
        descLines.push(lText.trim());
      }
      
      const desc = normalizeInlineText(descLines.filter(Boolean).join(' '));
      if (desc) {
        const unit = m[1];
        const qtyText = m[2];
        const rateText = m[3];
        const amountText = m[4] || '';
        
        rows.push({
          id: `tender-${itemNumber || i}`,
          pageNum: pageOfIndex(text, currentPos),
          sectionLabel: itemNumber ? itemNumber.split('.')[0] : '',
          cells: [cell(itemNumber || String(rows.length + 1)), cell(''), cell(desc), cell(unit), cell(qtyText), cell(rateText), cell(amountText)],
          provenance: { parser: 'tender-boq' },
          warnings: []
        });
      }
    }
    currentPos += line.length + 1;
  }
  return candidate('Tender BOQ', ['Item No', 'Image', 'Description', 'Unit', 'Qty', 'Unit Cost', 'Total Cost'], rows, 'tender-boq', 0.98);
}

function parseAlshayaStyleSchedule(text) {
  const isBoq = /Description/i.test(text) && /(Qty|Quantity)/i.test(text) && /(Unit|UOM)/i.test(text);
  if (!isBoq) return null;

  const rows = [];
  const lines = text.split('\n');
  
  const lineRx = /^[ \t]*([A-Za-z0-9_#.-]+)[ \t]+(?:(LF\s*[-_]?\s*\d{1,4}[A-Za-z]?|[A-Z0-9_#-]{2,15})[ \t]+)?(.*?)[ \t]*(?:(?:([\d,.]+)[ \t]+(Nos\.?|No\.?s?|No\.s|PCS|Set|Lot|Each|M2|SQM|LM|Sqm\.?|m2|m²|Sq\.?Ft\.?|SqFt|NOS|EA|U|Cum|job|sum|Nos)|(Nos\.?|No\.?s?|No\.s|PCS|Set|Lot|Each|M2|SQM|LM|Sqm\.?|m2|m²|Sq\.?Ft\.?|SqFt|NOS|EA|U|Cum|job|sum|Nos)[ \t]+([\d,.]+)))[ \t]*(?:([\d,.]+)[ \t]+([\d,.]+))?[ \t]*$/i;
  
  let pendingItemNo = null;
  let pendingLineIdx = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^BILL\s+NO|^PROJECT\s*:/i.test(line.trim())) continue;

    const standaloneMatch = line.match(/^[ \t]*([A-Za-z0-9.-]{1,6})[ \t]*$/);
    if (standaloneMatch) {
      const val = standaloneMatch[1];
      if (!/^(SET|PCS|NOS|EA|U|m|m2|m3|LS|sum|job)$/i.test(val)) {
        pendingItemNo = val;
        pendingLineIdx = i;
      }
    }

    const m = line.match(lineRx);
    if (!m) continue;
    
    let itemNo = m[1];
    if (/^(BILL|PROJECT|TOTAL|SUBTOTAL|GRAND|PAGE)$/i.test(itemNo) || itemNo.length > 8) continue;

    let specCode = m[2] || '';
    let desc = m[3].trim();
    
    const isBullet = /^[-\*•+xo]$/.test(itemNo) || itemNo.toLowerCase() === 'x';
    const recentPending = (pendingItemNo && (i - pendingLineIdx <= 8));
    
    if (isBullet || recentPending) {
      if (pendingItemNo) {
        itemNo = pendingItemNo;
        if (isBullet && m[1] !== itemNo) {
          desc = (m[1] + ' ' + desc).trim();
        }
        pendingItemNo = null;
      } else if (isBullet) {
        itemNo = '';
      }
    }

    if (!specCode) {
      const codeMatch = desc.match(/^(LF\s*[-_]?\s*\d{1,4}[A-Za-z]?)\b/i) || desc.match(/^([A-Za-z0-9_#-]{2,15})[ \t]{2,}(.*)/);
      if (codeMatch) {
        specCode = codeMatch[1];
        desc = desc.slice(codeMatch[0].length).trim();
      } else if (desc.match(/^[A-Za-z0-9_#-]{2,15}$/)) {
        specCode = desc;
        desc = '';
      }
    }
    
    specCode = normalizeMaterialCodeV21(specCode);
    
    const qtyText = m[4] || m[7];
    const unit = m[5] || m[6];
    const rateText = m[8] || '';
    const amountText = m[9] || '';
    
    const qty = safeNumber(qtyText);
    const rate = safeNumber(rateText);
    const amount = safeNumber(amountText);
    
    const descLines = [desc];
    const startLimit = pendingLineIdx !== -1 && i - pendingLineIdx <= 8 ? pendingLineIdx + 1 : i - 6;
    for (let j = i - 1; j >= Math.max(0, startLimit); j--) {
      const prevLine = lines[j].trim();
      if (!prevLine) continue;
      if (prevLine.match(/^[ \t]*([A-Za-z0-9_#.-]+)\b/) || prevLine.match(/Page|BILL|TOTAL|Amount|Rate|Qty|Description/i)) {
        break;
      }
      descLines.unshift(prevLine);
    }
    
    const fullDesc = normalizeInlineText(descLines.filter(Boolean).join(' '));
    const idx = text.indexOf(line);
    
    rows.push({
      id: `alshaya-${itemNo}-${i}`,
      pageNum: pageOfIndex(text, idx >= 0 ? idx : 0),
      sectionLabel: '',
      cells: [
        cell(itemNo),
        cell(specCode),
        cell(fullDesc),
        cell(unit),
        cell(qtyText),
        cell(rateText),
        cell(amountText)
      ],
      provenance: { parser: 'alshaya-schedule' },
      warnings: (qty !== null && rate !== null && amount !== null && amount > 0)
        ? (Math.abs(qty * rate - amount) > Math.max(0.02, amount * 0.001) ? [warning('ARITHMETIC_MISMATCH', `${qty} x ${rate} != ${amount}`)] : [])
        : []
    });
  }

  if (rows.length < 5) return null;

  return candidate(
    'Alshaya Style Schedule',
    ['S.No', 'Product Code', 'Item Description', 'Unit', 'Quantity', 'Unit Rate', 'Total'],
    rows,
    'alshaya-schedule',
    0.98
  );
}

function candidateV17(name, rows, engine, confidence = 0.97, audit = {}) {
  const parsedRows = rows.map(r => ({
    id: r.id || `row-${r.cells[0].value}`,
    pageNum: r.pageNum,
    sectionLabel: r.sectionLabel || '',
    cells: r.cells.map(c => cell(c.value, 'extracted', { images: c.images, image: c.image })),
    metadata: r.metadata || {}
  }));
  return candidate(name, CANONICAL_HEADER, parsedRows, engine.replace('universal-v17-', ''), confidence, audit);
}

// Canonicalization & Stitching utilities
/**
 * Compute the extracted BOQ summary (grand total) for a table — mirrors the
 * local wordcom extractor. Sums the Amount/Total column across costed rows,
 * producing { totalAmount } that TableViewer renders as the grand-total card.
 * Skips header/summary rows and non-numeric amounts.
 */
export function computeExtractedSummary(table) {
    if (!table || !table.rows || !table.header) return { totalAmount: 0 };
    const h = table.header.map(x => normalizeInlineText(x).toLowerCase());
    const amountIdx = h.findIndex(x => /amount|total|tp\/eur|\bsum\b/i.test(x));
    if (amountIdx === -1) return { totalAmount: 0 };
    let total = 0, seen = false;
    for (const row of table.rows) {
        if (!row || row.isHeader || row.isSummary) continue;
        const val = row.cells?.[amountIdx]?.value;
        if (val == null) continue;
        const n = parseFloat(String(val).replace(/[, ]/g, ''));
        if (!isNaN(n)) { total += n; seen = true; }
    }
    return { totalAmount: seen ? total.toFixed(2) : 0 };
}

function canonicalizeTable(table) {
  if (!table) return table;
  const h = table.header.map(x => normalizeInlineText(x).toLowerCase());
  const idx = (rx) => h.findIndex(x => rx.test(x));
  const serialIdx = idx(/(s\.?no|sl\.?no|item no|hierarchy|item code|serial|mark|pos|ref|item|#|tag|bay|division|section|artikelnr|artikelnummer|position|الرقم|الرمز|البند)/i);
  const imageIdx = idx(/(image|photo|picture|img|thumbnail|drawing|sketch|صورة)/i);
  const codeIdx = idx(/(product code|article code|item code|ref code|code|mark|tag|offer code|spec code|artikelnummer|artikelnr|nrm2 ref|csi section|رمز)/i);
  
  let descIdx = h.findIndex(x => /^description$|item description|item details|scope|specification|particulars|scope of supply|detailed product scope|leistungsbeschreibung|spezifikation|bezeichnung|work description|مواصفات|تفاصيل/i.test(x));
  if (descIdx === -1) descIdx = h.findIndex(x => /description|details|specification|particulars|scope|leistungsbeschreibung|spezifikation|bezeichnung|مواصفات|تفاصيل/i.test(x));
  if (descIdx === -1) descIdx = h.findIndex(x => /item name|product|material/i.test(x));

  const unitIdx = idx(/(unit|uom|measurement|meas|einheit|stk|stck|menge|الوحدة|unite)/i);
  const qtyIdx = idx(/(qty|quantity|estimated quantity|tender qty|req\.?\s*qty|qty dispatched|menge|anzahl|الكمية|required qty)/i);
  const rateIdx = idx(/(unit rate|unit price|rate|sp\/eur|unit cost|agreed tariff|price|einheitspreis|preis|tariff|السعر)/i);
  const totalIdx = idx(/(amount|total|tp\/eur|extended amount|net cost|total value|net amount|extended value|gesamtbetrag|gesamt|betrag|lump sum|الإجمالي|cost)/i);




  const hasImage = imageIdx >= 0;
  const targetHeader = hasImage
    ? ['S.No', 'Image', 'Product Code', 'Item Description', 'Unit', 'Quantity', 'Unit Rate', 'Total']
    : ['S.No', 'Product Code', 'Item Description', 'Unit', 'Quantity', 'Unit Rate', 'Total'];

  if (table.header.join('|') === targetHeader.join('|')) return table;

  const rows = table.rows.map((row, ri) => {
    const get = (i) => i >= 0 ? row.cells[i] : cell('');
    const serial = normalizeInlineText(get(serialIdx).value) || String(ri + 1);
    const code = codeIdx >= 0 ? get(codeIdx) : cell('');
    
    let descValue = cleanDescription(get(descIdx).value);
    if (!descValue && row.cells) {
      const parts = [];
      table.header.forEach((headerName, i) => {
        if (/description|details|item name|additional/i.test(headerName)) {
          const val = cleanDescription(row.cells[i]?.value);
          if (val && !parts.includes(val)) parts.push(val);
        }
      });
      descValue = parts.join(' ');
    }
    const description = cell(descValue);

    const cells = hasImage
      ? [cell(serial), get(imageIdx), code, description, get(unitIdx), get(qtyIdx), get(rateIdx), get(totalIdx)]
      : [cell(serial), code, description, get(unitIdx), get(qtyIdx), get(rateIdx), get(totalIdx)];

    if (hasImage) {
      const imgCell = cells[1];
      imgCell.images = imgCell.images || [];
      imgCell.image = imgCell.images[0] || imgCell.image || null;
    }

    return { ...row, id: row.id || `row-${serial}`, sectionLabel: '', isHeader: false, isSummary: false,
      cells,
      metadata: { ...(row.metadata || {}), serialAnchor: row.metadata?.serialAnchor || serial, sourceHeader: table.header }
    };
  });
  return { ...table, sheetName: table.sheetName || 'Product Schedule', header: [...targetHeader], columnCount: targetHeader.length, rows };
}

export function dedupeRows(rows) {
  const seen = new Set(); const output = [];
  for (const row of rows || []) {
    const key = [row.pageNum, row.sectionLabel, ...row.cells.map(c => normalizeInlineText(c.value).toLowerCase())].join('|');
    if (seen.has(key)) continue;
    seen.add(key); output.push(row);
  }
  return output;
}

function buildAudit(table) {
  const warnings = table.rows.flatMap(r => (r.warnings || []).map(w => ({ rowId: r.id, pageNum: r.pageNum, ...w })));
  return { parser: table.engineUsed, rowCount: table.rows.length, confidence: table.confidence, quality: table.quality, warningCount: warnings.length, warnings, repairedCells: table.rows.flatMap(r => r.cells.filter(c => c.source !== 'extracted')) };
}

function candidate(name, header, rows, parser, baseConfidence, extraAudit = {}) {
  if (!rows?.length) return null;
  const arithmeticPass = rows.filter(r => !(r.warnings || []).some(w => w.code === 'ARITHMETIC_MISMATCH')).length / rows.length;
  const completeness = rows.filter(r => r.cells.filter(c => c.value).length >= Math.min(4, header.length)).length / rows.length;
  const confidence = Math.min(0.995, baseConfidence * 0.6 + arithmeticPass * 0.25 + completeness * 0.15);
  return { sheetName: name, header, rows, columnCount: header.length, engineUsed: `${EXTRACTOR_VERSION}-${parser}`, confidence, quality: { rowCount: rows.length, arithmeticPass, completeness }, ...extraAudit };
}

function repairArithmeticFromSource(table, text) {
  if (/boq-spec-merge|specification|material/i.test(table?.engineUsed || '') && !(table.header || []).some(h => /rate|price|amount|total/i.test(String(h)))) return table;
  const qi=table.header.findIndex(h=>/qty|quantity/i.test(h)),ri=table.header.findIndex(h=>/rate|price|sp\/eur/i.test(h)),ai=table.header.findIndex(h=>/amount|total|tp\/eur/i.test(h));
  if(qi<0||ri<0||ai<0)return table;
  for(const row of table.rows||[]){
    const q=safeNumber(row.cells[qi]?.value),rate=safeNumber(row.cells[ri]?.value),amount=safeNumber(row.cells[ai]?.value);
    if(q===null||rate===null||amount===null||Math.abs(q*rate-amount)<=Math.max(.02,amount*.001))continue;
    const range=row.provenance?.sourceRange; if(!range)continue;
    const seg=normalizeInlineText(String(text).slice(range[0],range[1]));
    const vals=[...seg.matchAll(/\b[\d,]+(?:\.\d+)?\b/g)].map(m=>({raw:m[0],n:safeNumber(m[0]),i:m.index})).filter(x=>x.n!==null);
    let best=null;
    for(let i=0;i<vals.length;i++)for(let j=i+1;j<vals.length;j++){
      const r=vals[i],a=vals[j]; const err=Math.abs(q*r.n-a.n);
      if(err<=Math.max(.02,a.n*.001)){const score=j*100+i; if(!best||score>best.score)best={r,a,score};}
    }
    if(best){row.cells[ri]={...row.cells[ri],value:best.r.raw,source:'arithmetic-repair',confidence:.98};row.cells[ai]={...row.cells[ai],value:best.a.raw,source:'arithmetic-repair',confidence:.98};row.warnings=(row.warnings||[]).filter(w=>w.code!=='ARITHMETIC_MISMATCH');row.warnings.push(warning('ARITHMETIC_REPAIRED',`${q} x ${best.r.n} = ${best.a.n}`));}
  }
  const pass=(table.rows||[]).filter(r=>!(r.warnings||[]).some(w=>w.code==='ARITHMETIC_MISMATCH')).length/Math.max(1,table.rows.length);
  table.quality={...(table.quality||{}),arithmeticPass:pass}; return table;
}

function sourceDeclaredTotal(text, table) {
  const patterns = table?.engineUsed?.includes('ofml-product-summary')
    ? [/\bNet Total\s+EUR\s+([\d,]+\.\d{2})/i,/\bTotal Price\s+EUR\s+([\d,]+\.\d{2})/i]
    : [/(?:^|\n)\s*Total\s+([\d,]+(?:\.\d+)?)/im,/([\d,]+(?:\.\d+)?)\s+[\d,]+(?:\.\d+)?\s+[\d,]+(?:\.\d+)?\s+Total\s+VAT\s+G\.Total/i,/TOTAL VALUE IN OMR\s+([\d,]+(?:\.\d+)?)/i,/\bSub\s*Total\s+([\d,]+(?:\.\d+)?)/i];
  for (const rx of patterns) { const matches=[...String(text).matchAll(new RegExp(rx.source,rx.flags.includes('g')?rx.flags:rx.flags+'g'))]; const m=matches.at(-1); if(m?.[1]) return {label:'Source line total',value:m[1]}; }
  return null;
}
function reconcileSelectedTable(table, text) {
  const totalIdx=table.header.findIndex(h=>/amount|total|tp\/eur/i.test(h));
  const extracted=(table.rows||[]).reduce((a,r)=>a+(safeNumber(r.cells[totalIdx]?.value)||0),0);
  const declared=sourceDeclaredTotal(text,table);
  const out={...table};
  out.reconciliation={extractedLineTotal:extracted.toFixed(2),sourceDeclaredTotal:declared?.value||'',difference:'',status:'NOT_AVAILABLE'};
  if(declared){const d=safeNumber(declared.value),diff=d-extracted;out.reconciliation.difference=diff.toFixed(2);out.reconciliation.status=Math.abs(diff)<=Math.max(.02,Math.abs(d)*.0001)?'PASS':'REVIEW';
    if(out.reconciliation.status==='REVIEW'){out.confidence=Math.min(out.confidence,.89);out.quality={...(out.quality||{}),reconciled:false};}
  }
  return out;
}

/**
 * A table with no image column whose pages only carry letterhead / watermark pictures ends up
 * with a handful of unrelated images on a few rows. Keep pairing only when it covers the table.
 */
function dropSparseImagePairing(table, headerBefore) {
  const hadImageColumn = headerBefore.some(h => /image|photo|picture/i.test(String(h)));
  if (hadImageColumn) return;
  const rows = table.rows || [];
  const withImages = rows.filter(r => (r.cells || []).some(c => c?.images?.length || c?.image)).length;
  if (withImages >= rows.length * 0.3) return;
  const addedIdx = table.header.length > headerBefore.length ? table.header.findIndex(h => /image|photo|picture/i.test(String(h))) : -1;
  for (const r of rows) {
    for (const c of r.cells || []) { if (c) { c.images = []; c.image = null; } }
    if (addedIdx >= 0) r.cells.splice(addedIdx, 1);
  }
  if (addedIdx >= 0) { table.header.splice(addedIdx, 1); table.columnCount = table.header.length; }
}

/** Line amounts in reading order: the last filled cell of each row when it is a money value.
 *  Rows that end in words (RATE ONLY, INCLUDED) carry no amount and are skipped. */
function amountSequence(table) {
  const out = [];
  for (const row of table?.rows || []) {
    const cells = (row.cells || []).map(c => String(c?.value || '').trim()).filter(Boolean);
    const v = (cells[cells.length - 1] || '').replace(/,/g, '');
    if (/^\d+\.\d+$/.test(v)) out.push(Number(v).toFixed(2));
  }
  return out;
}

/** True when both tables list the same line amounts in the same order (at least 3 of them). */
function sameAmountSequence(a, b) {
  const x = amountSequence(a), y = amountSequence(b);
  if (x.length < 3 || x.length !== y.length) return false;
  return x.every((v, i) => v === y[i]);
}

function longestTextChars(table) {
  return (table?.rows || []).reduce((sum, row) => sum + Math.max(0, ...(row.cells || []).map(c => String(c?.value || '').length)), 0);
}

/** All the words a table captured (figures aside): what the reader would have to re-type. */
function totalTextChars(table) {
  return (table?.rows || []).reduce((sum, row) => sum + (row.cells || []).reduce((n, c) => {
    const v = String(c?.value || '');
    return n + (/[^\d\s.,%$-]/.test(v) ? v.length : 0);
  }, 0), 0);
}

/** Share of rows carrying a price: an unpriced tender schedule cannot be verified by arithmetic. */
function pricedShare(table) {
  const rows = table?.rows || [];
  if (!rows.length) return 0;
  const moneyCols = (table.header || []).map((h, i) => (/rate|price|amount|total|cost|value/i.test(String(h)) && !/qty|quantity/i.test(String(h)) ? i : -1)).filter(i => i >= 0);
  if (!moneyCols.length) return 0;
  const priced = rows.filter(r => moneyCols.some(i => { const n = Number(String(r.cells?.[i]?.value || '').replace(/[^\d.]/g, '')); return Number.isFinite(n) && n > 0; })).length;
  return priced / rows.length;
}

/** Share of rows that name an item and give its quantity. */
function measuredShare(table) {
  const rows = table?.rows || [];
  if (!rows.length) return 0;
  const qtyCol = (table.header || []).findIndex(h => /qty|quantity|qnty/i.test(String(h)));
  if (qtyCol < 0) return 0;
  const ok = rows.filter(r => /\d/.test(String(r.cells?.[qtyCol]?.value || '')) && (r.cells || []).some((c, i) => i !== qtyCol && /[A-Za-z\u0600-\u06ff]{3}/.test(String(c?.value || '')))).length;
  return ok / rows.length;
}

/** The geometric result replaces a pattern result only on evidence that the pattern one is worse. */
export function shouldPreferGeometric(geometric, selected, acceptanceThreshold = 0.94) {
  if (!geometric || !(geometric.confidence >= 0.94)) return false;
  if (!selected || !(selected.confidence >= acceptanceThreshold)) return true;
  if (/boq-spec-merge|specification|material/i.test(selected.engineUsed || '')) return false;
  const enoughRows = geometric.rows.length >= selected.rows.length * 0.9;
  // Same figures, different words: when the layout reading balances to the document's own
  // total and carries the pattern result's line amounts in the same order, the two agree on
  // the rows and differ only in which words went to which row. A pattern parser splits the
  // text at the figures, so a description that wraps above and below its figures leaks into
  // the neighbouring rows (and the page heading into the first). The geometry knows where
  // each line sits on the page, so its descriptions win.
  if (geometric.reconciliation?.status === 'PASS' && sameAmountSequence(geometric, selected)) return true;
  // Truncated descriptions are the signature of a pattern parser matching the wrong layout
  if (enoughRows && longestTextChars(geometric) >= longestTextChars(selected) * 1.25) return true;
  // Unpriced schedules: no arithmetic can referee, so a pattern parser's confidence is only a
  // claim. The layout reading wins when its rows are structurally sound (name + quantity on
  // nearly every row) and it kept at least as much of the document's text - fewer rows with
  // the same words means the pattern split items apart, more rows means it missed them.
  if (pricedShare(selected) < 0.2 && geometric.quality?.unpricedSchedule) {
    if (totalTextChars(geometric) >= totalTextChars(selected) * 0.9) return true;
    // ... or when the pattern result is not even a clean list of items (rows without a
    // quantity are halves of split items, stray notes, footers)
    return measuredShare(selected) < 0.85;
  }
  return false;
}

export function selectBestCandidate(candidates) {
  const valid = candidates.filter(Boolean);
  if (!valid.length) return null;
  const maxRows = Math.max(...valid.map(c => c.rows.length));
  return valid.map(c => {
    const arithmeticPass = c.quality?.arithmeticPass ?? 1;
    const completeness = c.quality?.completeness ?? 0;
    const confidence = Number.isFinite(c.confidence) ? c.confidence : 0.5;
    return { c, score: confidence * 0.55 + arithmeticPass * 0.2 + completeness * 0.15 + Math.min(1, c.rows.length / maxRows) * 0.1 };
  }).sort((a, b) => b.score - a.score)[0].c;
}

async function extractAndPairImagesVercel(pdfPath, table, sessionId, preloadedLayouts = []) {
  const publicRoot = process.env.VERCEL === '1'
    ? path.join(os.tmpdir(), 'extracted_images', sessionId)
    : path.join(process.cwd(), 'public', 'temp', 'extracted_images', sessionId);
    
  await fs.mkdir(publicRoot, { recursive: true });

  let layouts = preloadedLayouts;
  try {
    if (!layouts.length) layouts = await renderPDFWithLayoutMuPDF(pdfPath);
  } catch (error) {
    console.warn(`[WordPdfExtractorVercel] Wasm image extraction failed: ${error.message}`);
    return;
  }

  // 1. Group all extracted images by MD5 hash to compute page frequencies
  const hashToPages = new Map();
  const allImages = [];
  
  for (const layout of layouts) {
    const pageNum = layout.page;
    if (!layout.extractedImages) continue;
    for (const img of layout.extractedImages) {
      try {
        const imgData = img.buffer || (img.path && fsSync.existsSync(img.path) ? await fs.readFile(img.path) : null);
        if (!imgData) continue;
        const hash = crypto.createHash('md5').update(imgData).digest('hex');
        
        allImages.push({ ...img, pageNum, hash });
        if (!hashToPages.has(hash)) hashToPages.set(hash, new Set());
        hashToPages.get(hash).add(pageNum);
      } catch (e) {
        console.warn(`[WordPdfExtractorVercel] Failed to compute image hash: ${e.message}`);
      }
    }
  }

  // 2. Identify logos/headers (image hashes present on 2+ unique pages THAT ARE in margins or have logo aspect ratios)
  const logoHashes = new Set();
  const templateRepeatThreshold = Math.max(8, Math.ceil(layouts.length * 0.20));
  for (const [hash, pagesSet] of hashToPages.entries()) {
    const isDocumentTemplate = pagesSet.size >= templateRepeatThreshold;
    if (pagesSet.size >= 2) {
      const firstImg = allImages.find(x => x.hash === hash);
      if (firstImg) {
        const ar = firstImg.w / firstImg.h;
        const layout = layouts.find(l => l.page === firstImg.pageNum);
        const pageHeight = layout?.viewport?.height || 1000;
        const isMargin = firstImg.y < 100 || firstImg.y > (pageHeight - 100);
        const isLogoAr = ar > 3.2 || ar < 0.2;
        
        if (isDocumentTemplate || isLogoAr || isMargin) {
          logoHashes.add(hash);
          console.log(`[WordPdfExtractorVercel] Filtering logo/template image (hash: ${hash}, pages: ${pagesSet.size}, ar: ${ar.toFixed(2)}, y: ${firstImg.y})`);
        }
      }
    }
  }

  // 3. Pair remaining product images using spatial proximity
  const snIdx = table.header.findIndex(h => /s\.?no|sl\.?no|sn|item\s*no|serial/i.test(h));
  const descIdx = table.header.findIndex(h => /desc/i.test(h));
  let imgIdx = table.header.findIndex(h => /\b(image|photo|picture|img|pic|illustration|drawing|sketch)\b/i.test(h) || /\b(image\s*ref|photo\s*ref|pic\s*ref)\b/i.test(h));

  if (imgIdx === -1) {
    imgIdx = table.header.findIndex(h => /^(image|photo|picture|img|pic)$/i.test(h.trim()));
  }

  if (imgIdx === -1 && allImages.length > 0) {
    // Insert an Image column if not already present
    imgIdx = 1;
    table.header.splice(imgIdx, 0, 'Image');
    for (const r of table.rows) {
      r.cells.splice(imgIdx, 0, { value: '', image: null, images: [], source: 'extracted', confidence: 0.98 });
    }
  }

  if (imgIdx === -1) {
    console.log('[WordPdfExtractorVercel] Table has no image column. Skipping image pairing.');
    return;
  }

  const normalizeStr = (s) => String(s || '').replace(/[^a-z0-9]/gi, '').toLowerCase();

  // 3a. Upload and finalize any card-extracted images already attached to rows in parallel chunks
  const uploadTasks = [];
  const imageColumnIndices = [];
  table.header.forEach((h, idx) => {
    if (/\b(image|images|photo|photos|picture|img|pic|illustration|drawing|sketch)\b/i.test(h)) {
      imageColumnIndices.push(idx);
    }
  });
  if (!imageColumnIndices.includes(imgIdx) && imgIdx !== -1) imageColumnIndices.push(imgIdx);

  for (let i = 0; i < table.rows.length; i++) {
    const row = table.rows[i];
    for (let c = 0; c < (row.cells || []).length; c++) {
      const cell = row.cells[c];
      const attachedImages = cell?.images || (cell?.image ? [cell.image] : []);
      if (!attachedImages.length) continue;

      for (let j = 0; j < attachedImages.length; j++) {
        const img = attachedImages[j];
        if (typeof img === 'string' && img.startsWith('http')) continue;
        if (img?.url && typeof img.url === 'string' && (img.url.startsWith('http') || img.url.startsWith('/temp/'))) continue;

        const pageNum = row.metadata?.specPage || row.pageNum || 1;
        const filename = `page_${pageNum}_row_${i}_col_${c}_img_${j}_${crypto.randomUUID().slice(0, 8)}.png`;
        const destPath = path.join(publicRoot, filename);
        uploadTasks.push({ row, cellColIdx: c, imgIndex: j, img, filename, destPath, pageNum });
      }
    }
  }

  // Process uploads in parallel batches of 10
  const BATCH_SIZE = 10;
  for (let b = 0; b < uploadTasks.length; b += BATCH_SIZE) {
    const batch = uploadTasks.slice(b, b + BATCH_SIZE);
    await Promise.all(batch.map(async ({ row, cellColIdx, imgIndex, img, filename, destPath, pageNum }) => {
      const isVercel = process.env.VERCEL === '1';
      let imageUrl = isVercel ? null : `/temp/extracted_images/${sessionId}/${filename}`;
      let imgBuffer = null;
      try {
        if (Buffer.isBuffer(img)) {
          imgBuffer = img;
        } else if (img?.buffer) {
          imgBuffer = Buffer.isBuffer(img.buffer) ? img.buffer : Buffer.from(img.buffer);
        } else if (img?.data) {
          imgBuffer = Buffer.isBuffer(img.data) ? img.data : Buffer.from(img.data);
        } else if (img?.path && fsSync.existsSync(img.path)) {
          imgBuffer = await fs.readFile(img.path);
        }

        if (imgBuffer) {
          await fs.writeFile(destPath, imgBuffer);
        } else if (img?.path && fsSync.existsSync(img.path)) {
          await fs.copyFile(img.path, destPath);
        }

        const isVercelEnv = !!(process.env.VERCEL === '1' || process.env.AWS_LAMBDA_FUNCTION_NAME);
        // Upload to Supabase whenever configured (local + Vercel) so items carry public URLs, not localhost
        if (supabase && (imgBuffer || fsSync.existsSync(destPath))) {
          try {
            const dataToUpload = imgBuffer || await fs.readFile(destPath);
            const supabasePath = `extracted-images/${sessionId}/${filename}`;
            const uploadResult = await uploadToSupabase('assets', supabasePath, dataToUpload, {
              contentType: 'image/png',
              cacheControl: '3600'
            });
            if (uploadResult?.url) imageUrl = uploadResult.url;
          } catch (supErr) {
            console.warn(`[WordPdfExtractorVercel] Supabase upload notice for card image ${filename}: ${supErr.message}`);
          }
        }
      } catch (saveErr) {
        console.warn(`[WordPdfExtractorVercel] Failed saving card image ${filename}: ${saveErr.message}`);
      }

      if (imageUrl) {
        const cleanObj = {
          url: imageUrl,
          extension: 'png',
          source: 'pdf-wasm-mupdf',
          pageNum,
          confidence: 0.95
        };
        const imgs = [...(row.cells[cellColIdx].images || [])];
        imgs[imgIndex] = cleanObj;
        row.cells[cellColIdx].images = imgs;
        row.cells[cellColIdx].image = imgs[0] || cleanObj;

        // Mirror to primary image column if this cell is not the primary image column
        if (imgIdx !== -1 && imgIdx !== cellColIdx) {
          const primaryImgs = [...(row.cells[imgIdx]?.images || [])];
          if (!primaryImgs.some(p => p.url === imageUrl)) {
            primaryImgs.push(cleanObj);
            row.cells[imgIdx].images = primaryImgs;
            row.cells[imgIdx].image = primaryImgs[0] || cleanObj;
          }
        }
      }
    }));
  }

  // 3b. For rows on tabular pages that DO NOT have attached images, perform spatial layout pairing
  for (const layout of layouts) {
    const pageNum = layout.page;
    const pageRows = table.rows.filter(r => (r.pageNum === pageNum || r.metadata?.pageNum === pageNum) && (!r.cells[imgIdx]?.images?.length));
    if (!pageRows.length) continue;

    const pageHeight = layout.viewport?.height || 1000;
    const productImages = allImages
      .filter(img => {
        if (img.pageNum !== pageNum) return false;
        if (logoHashes.has(img.hash)) return false; // Filtered logo
        
        const ar = img.w / img.h;
        const isProportional = ar >= 0.2 && ar <= 3.2;
        const isNotMargin = img.y > 35 && img.y < (pageHeight - 35);
        return img.w >= 20 && img.h >= 20 && isProportional && isNotMargin;
      })
      .sort((a, b) => a.y - b.y || a.x - b.x);


    if (!productImages.length) continue;

    console.log(`[WordPdfExtractorVercel] Native pairing page ${pageNum}: ${pageRows.length} rows, ${productImages.length} product images`);

    const textItems = (layout.textItems || []).map(it => ({
      str: it.text || it.str || '',
      x: it.x,
      y: it.y
    }));

    // Step 3a: Determine anchorY for each row on this page
    const anchorYList = [];
    for (let i = 0; i < pageRows.length; i++) {
      const row = pageRows[i];
      const targetSN = normalizeStr(row.cells[snIdx]?.value || '');
      
      const snMatch = textItems.find(it => {
        const norm = normalizeStr(it.str);
        const isXOk = it.x !== undefined && it.x < 150;
        return norm === targetSN && norm.length > 0 && isXOk;
      });

      let descMatch = null;
      if (!snMatch && descIdx !== -1) {
        const descWords = (row.cells[descIdx]?.value || '')
          .split(/\s+/)
          .map(w => normalizeStr(w))
          .filter(w => w.length > 3);
          
        if (descWords.length > 0) {
          const firstTargetWord = descWords[0];
          descMatch = textItems.find((it, itIdx) => {
            const normStr = normalizeStr(it.str);
            if (normStr !== firstTargetWord) return false;
            if (descWords.length > 1) {
              const secondTargetWord = descWords[1];
              const limit = Math.min(textItems.length, itIdx + 6);
              for (let nextIdx = itIdx + 1; nextIdx < limit; nextIdx++) {
                if (normalizeStr(textItems[nextIdx].str) === secondTargetWord) {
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
      anchorYList.push(anchorY);
    }

    // Step 3b: Interpolate missing anchorY values
    let firstKnownIdx = anchorYList.findIndex(y => y !== null);
    if (firstKnownIdx === -1) {
      for (let i = 0; i < pageRows.length; i++) {
        anchorYList[i] = 150 + (i * (pageHeight - 300) / pageRows.length);
      }
    } else {
      for (let i = 0; i < firstKnownIdx; i++) {
        anchorYList[i] = Math.max(100, anchorYList[firstKnownIdx] - (firstKnownIdx - i) * 80);
      }
      let lastKnownIdx = firstKnownIdx;
      for (let i = firstKnownIdx + 1; i < pageRows.length; i++) {
        if (anchorYList[i] !== null) {
          const gap = i - lastKnownIdx;
          if (gap > 1) {
            const step = (anchorYList[i] - anchorYList[lastKnownIdx]) / gap;
            for (let k = lastKnownIdx + 1; k < i; k++) {
              anchorYList[k] = anchorYList[lastKnownIdx] + (k - lastKnownIdx) * step;
            }
          }
          lastKnownIdx = i;
        }
      }
      for (let i = lastKnownIdx + 1; i < pageRows.length; i++) {
        anchorYList[i] = Math.min(pageHeight - 100, anchorYList[lastKnownIdx] + (i - lastKnownIdx) * 80);
      }
    }

    // Step 3c: Define regions and assign images using maximum bounding box overlap
    const rowRegions = [];
    for (let i = 0; i < pageRows.length; i++) {
      const startY = i === 0 ? 100 : (anchorYList[i - 1] + anchorYList[i]) / 2;
      const endY = i === pageRows.length - 1 ? pageHeight - 100 : (anchorYList[i] + anchorYList[i + 1]) / 2;
      rowRegions.push({ startY, endY, images: [] });
    }

    for (const img of productImages) {
      const imgTop = img.y;
      const imgBottom = img.y + img.h;
      let bestRowIdx = -1;
      let maxOverlap = 0;

      for (let r = 0; r < rowRegions.length; r++) {
        const overlapStart = Math.max(imgTop, rowRegions[r].startY);
        const overlapEnd = Math.min(imgBottom, rowRegions[r].endY);
        const overlap = Math.max(0, overlapEnd - overlapStart);

        if (overlap > maxOverlap) {
          maxOverlap = overlap;
          bestRowIdx = r;
        }
      }

      if (bestRowIdx === -1 || maxOverlap === 0) {
        const centerY = img.y + img.h / 2;
        for (let r = 0; r < rowRegions.length; r++) {
          if (centerY >= rowRegions[r].startY && centerY < rowRegions[r].endY) {
            bestRowIdx = r;
            break;
          }
        }
      }

      if (bestRowIdx !== -1) {
        rowRegions[bestRowIdx].images.push(img);
      }
    }

    // Step 3d: Prepare parallel upload tasks for all matched images on this page
    const pageUploadTasks = [];
    for (let i = 0; i < pageRows.length; i++) {
      const row = pageRows[i];
      const regionImages = rowRegions[i].images;

      if (regionImages.length > 0) {
        regionImages.sort((a, b) => a.x - b.x);

        for (let j = 0; j < regionImages.length; j++) {
          const img = regionImages[j];
          const filename = `page_${pageNum}_row_${i}_img_${j}_${crypto.randomUUID().slice(0, 8)}.png`;
          const destPath = path.join(publicRoot, filename);
          pageUploadTasks.push({ row, rowIdx: i, imgIdxInRow: j, img, filename, destPath, pageNum });
        }
      }
    }

    // Process page image uploads in parallel batches of 8
    const PAGE_BATCH_SIZE = 8;
    const rowImagesMap = new Map(); // row -> array of uploaded images

    for (let b = 0; b < pageUploadTasks.length; b += PAGE_BATCH_SIZE) {
      const batch = pageUploadTasks.slice(b, b + PAGE_BATCH_SIZE);
      await Promise.all(batch.map(async ({ row, rowIdx, imgIdxInRow, img, filename, destPath, pageNum }) => {
        const isVercel = process.env.VERCEL === '1';
        let imageUrl = isVercel ? null : `/temp/extracted_images/${sessionId}/${filename}`;

        try {
          if (img.buffer) {
            await fs.writeFile(destPath, img.buffer);
          } else if (img.path && fsSync.existsSync(img.path)) {
            await fs.copyFile(img.path, destPath);
          }

          const isVercelEnv = !!(process.env.VERCEL === '1' || process.env.AWS_LAMBDA_FUNCTION_NAME);
          // Upload to Supabase whenever configured (local + Vercel) so items carry public URLs, not localhost
          if (supabase) {
            try {
              const imgData = img.buffer || (fsSync.existsSync(destPath) ? await fs.readFile(destPath) : null);
              if (imgData) {
                const supabasePath = `extracted-images/${sessionId}/${filename}`;
                const uploadResult = await uploadToSupabase('assets', supabasePath, imgData, {
                  contentType: 'image/png',
                  cacheControl: '3600'
                });
                if (uploadResult?.url) {
                  imageUrl = uploadResult.url;
                }
              }
            } catch (supErr) {
              console.warn(`[WordPdfExtractorVercel] Supabase upload notice for ${filename}: ${supErr.message}`);
            }
          }

          if (imageUrl) {
            if (!rowImagesMap.has(row)) rowImagesMap.set(row, []);
            rowImagesMap.get(row).push({
              order: imgIdxInRow,
              item: {
                url: imageUrl,
                extension: 'png',
                source: 'pdf-wasm-mupdf',
                pageNum,
                confidence: 0.85
              }
            });
          }
        } catch (e) {
          console.error(`[WordPdfExtractorVercel] Failed to process native image ${filename}: ${e.message}`);
        }
      }));
    }

    // Assign collected images in order to their rows
    for (const [row, imgItems] of rowImagesMap.entries()) {
      imgItems.sort((a, b) => a.order - b.order);
      const cleanImgs = imgItems.map(x => x.item);
      if (cleanImgs.length > 0) {
        row.cells[imgIdx].image = cleanImgs[0];
        row.cells[imgIdx].images = cleanImgs;
        console.log(`[WordPdfExtractorVercel] Region paired ${cleanImgs.length} images to row ${row.cells[snIdx]?.value || 'item'} page ${pageNum}`);
      }
    }
  }
}

// V18 layout-card parser for specification sheets and presentation-style PDFs.
function extractDocumentMetadataV18(text = '') {
  const t = String(text).replace(/\u00a0/g, ' ');
  const month = '(?:JANUARY|FEBRUARY|MARCH|APRIL|MAY|JUNE|JULY|AUGUST|SEPTEMBER|OCTOBER|NOVEMBER|DECEMBER)';
  return {
    documentNo: (t.match(/Document\s*No\.?\s*[:\-]?\s*([A-Z0-9][A-Z0-9 .\/-]{5,})/i) || [,''])[1].trim(),
    issue: (t.match(/\b(ISSUE\s+FOR\s+(?:TENDER|CONSTRUCTION|APPROVAL|INFORMATION))\b/i) || [,''])[1].trim(),
    date: (t.match(new RegExp(`\\b(${month}\\s+\\d{4})\\b`, 'i')) || t.match(/\b(\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{2,4})\b/) || [,''])[1].trim()
  };
}
const clean = v => String(v || '').replace(/\s+/g, ' ').trim();
function parseSpecificationSheetsV18(rawText, pages = []) {
  const text = String(rawText || '');
  if (!/(SPECIFICATION\s+SHEETS|\bTYPE\b[\s\S]{0,300}\bSIZE\b[\s\S]{0,300}\bFINISH\b)/i.test(text)) return null;
  const pageTexts = text.split(/\f|--- PAGE BREAK ---/);
  const rows = [];
  pageTexts.forEach((pageText, pageIndex) => {
    const heads = [...pageText.matchAll(/\bLF\s*[-–]\s*(\d{3})((?:\s*\/\s*\d{3})*)\s*[-–:]?\s*([^\n\r]+)/gi)];
    heads.forEach((h, i) => {
      const end = heads[i + 1]?.index ?? pageText.length;
      const block = pageText.slice(h.index, end);
      const codes = [h[1], ...[...h[2].matchAll(/\d{3}/g)].map(x => x[0])];
      const get = (name, next) => clean((block.match(new RegExp(`\\b${name}\\b\\s*([\\s\\S]*?)(?=\\b(?:${next.join('|')})\\b|$)`, 'i')) || [,''])[1]);
      const values = { title: clean(h[3]), type: get('TYPE',['SIZE','FINISH','SUPPLIER']), size: get('SIZE',['FINISH','SUPPLIER','TYPE']), finish: get('FINISH',['SUPPLIER','TYPE','SIZE']), supplier: get('SUPPLIER',['TYPE','SIZE','FINISH']) };
      codes.forEach(code => rows.push({ id:`spec-LF-${code}`, pageNum:pageIndex+1, cells:[
        {value:`LF-${code}`,images:[]}, {value:values.title,images:[]}, {value:values.type,images:[]}, {value:values.size,images:[]}, {value:values.finish,images:[]}, {value:values.supplier,images:[]}, {value:'',images:[]}
      ], metadata:{sourceType:'specification-card'} }));
    });
  });
  if (!rows.length) return null;
  return { sheetName:'Specification Schedule', header:['Item Code','Item','Type','Size','Finish','Supplier / Reference','Images'], rows, columnCount:7, engineUsed:'wordpdf-universal-v18-spec-sheet', confidence:0.985, supportsMultiImages:true };
}


function v19Norm(v = '') { return String(v || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim(); }
function v19Cell(value = '') { return { value: v19Norm(value), image: null, images: [], source: 'extracted', confidence: 0.96 }; }
function v19Codes(text = '') {
  const m = String(text).match(/LF\s*[-–]\s*(\d{3})((?:\s*\/\s*(?:LF\s*[-–]\s*)?\d{3})*)/i);
  return m ? [m[1], ...[...m[2].matchAll(/\d{3}/g)].map(x => x[0])].map(n => `LF-${String(Number(n)).padStart(3,'0')}`) : [];
}
function v19TextItem(it) { return v19Norm(it.text || it.str || ''); }
function v19JoinItems(items) {
  return items.sort((a,b) => (a.y-b.y) || (a.x-b.x)).map(v19TextItem).filter(Boolean).join(' ').replace(/\s+/g,' ').trim();
}
function v19FieldFromRegion(items, field, nextFields) {
  const label = items.filter(it => new RegExp(`^${field}$`,'i').test(v19TextItem(it))).sort((a,b)=>a.y-b.y)[0];
  if (!label) return '';
  const nextY = items.filter(it => nextFields.some(n => new RegExp(`^${n}$`,'i').test(v19TextItem(it))) && it.y > label.y).map(it=>it.y).sort((a,b)=>a-b)[0] ?? Infinity;
  return v19JoinItems(items.filter(it => it.y >= label.y - 2 && it.y < nextY && !new RegExp(`^${field}$`,'i').test(v19TextItem(it))));
}
function parseMaterialLayoutsV19(layouts, rawText = '') {
  if (!Array.isArray(layouts) || !layouts.length) return null;
  const entities = [];

  for (const layout of layouts) {
    const width = layout.viewport?.width || 1920;
    const height = layout.viewport?.height || 1080;
    const pageNum = layout.page;

    const lineItems = (layout.textItems || []).filter(it => v19Norm(it.text || it.str).length > 0);
    const allText = lineItems.map(it => it.text || it.str).join(' ');
    
    // Check if this is a spec slide
    const labelKinds = ['TYPE', 'SIZE', 'FINISH', 'SUPPLIER'].filter(n => new RegExp(`\\b${n}\\b`, 'i').test(allText));
    if (labelKinds.length < 3) continue;

    // Find card headers: e.g. "LF-006 – DISPLAY TABLE" or "LF-001/ 002/ 004/ 005 – MODULAR BENCH"
    const headerRx = /\bLF\s*[-–]\s*\d{3}/i;
    const headers = [];
    for (const it of lineItems) {
      const t = v19Norm(it.text || it.str);
      if (headerRx.test(t)) {
        const existingIdx = headers.findIndex(h => Math.abs(h.x - it.x) < 250 && Math.abs(h.y - it.y) < 100);
        if (existingIdx === -1) {
          headers.push({ ...it, text: t });
        } else if (t.length > headers[existingIdx].text.length) {
          headers[existingIdx] = { ...it, text: t };
        }
      }
    }

    if (!headers.length) continue;
    headers.sort((a, b) => a.x - b.x || a.y - b.y);

    // Build precise bounding boxes for each header card using geometric column bands
    const cards = [];
    const colWidth = width / headers.length;
    for (let i = 0; i < headers.length; i++) {
      const h = headers[i];
      const left = i * colWidth;
      const right = (i + 1) * colWidth;
      cards.push({ header: h, left, right, top: 0, bottom: height });
    }

    for (const card of cards) {
      const hText = card.header.text;
      const prefixMatch = hText.match(/([A-Z]{1,4})\s*[-–]\s*(\d{1,4})/i);
      let codes = [];
      if (prefixMatch) {
        const prefix = prefixMatch[1].toUpperCase();
        const codeSection = hText.split(/\s*[-–:]\s*(?=[A-Za-z]{3,})/)[0] || hText;
        const numbers = [...codeSection.matchAll(/(\d{1,4})/g)].map(m => `${prefix}-${m[1].padStart(3, '0')}`);
        codes = [...new Set(numbers)];
      } else {
        const codeMatches = [...hText.matchAll(/([A-Z]{1,4})\s*[-–]\s*(\d{1,4})/gi)].map(m => `${m[1].toUpperCase()}-${m[2].padStart(3, '0')}`);
        codes = [...new Set(codeMatches)];
      }
      if (!codes.length) {
        const fallback = hText.match(/([A-Z]{1,4}\s*[-–]\s*\d{1,4})/i);
        if (fallback) codes = [fallback[1].toUpperCase().replace(/\s+/g, '')];
      }
      const title = v19Norm(hText.replace(/^[A-Z]{1,4}\s*[-–]\s*[\d\s\/\,\-]+(?:\s*[-–:]\s*)?/i, ''));

      const cardTextItems = lineItems.filter(it => {
        const x = Number(it.x || 0);
        const y = Number(it.y || 0);
        return x >= card.left && x < card.right && y >= card.header.y - 10;
      });

      const getFieldValue = (fieldLabel, nextLabels) => {
        const labelItem = cardTextItems.find(it => new RegExp(`^${fieldLabel}$`, 'i').test(v19Norm(it.text || it.str)));
        if (!labelItem) return '';
        const nextY = cardTextItems
          .filter(it => nextLabels.some(nl => new RegExp(`^${nl}$`, 'i').test(v19Norm(it.text || it.str))) && it.y > labelItem.y)
          .map(it => it.y)
          .sort((a, b) => a - b)[0] ?? height;

        const valLines = cardTextItems.filter(it => {
          const t = v19Norm(it.text || it.str);
          if (!t || /^(TYPE|SIZE|FINISH|SUPPLIER|PG\s*\|\s*\d+)$/i.test(t)) return false;
          if (it.y < labelItem.y - 2 || it.y >= nextY || it.x <= labelItem.x + 5) return false;
          const isSub = cardTextItems.some(o => o !== it && Math.abs(o.y - it.y) < 5 && v19Norm(o.text || o.str).length > t.length && v19Norm(o.text || o.str).includes(t));
          return !isSub;
        }).sort((a, b) => a.y - b.y || a.x - b.x);

        const seen = new Set();
        const cleanWords = [];
        for (const vl of valLines) {
          const t = v19Norm(vl.text || vl.str);
          if (!seen.has(t)) {
            seen.add(t);
            cleanWords.push(t);
          }
        }
        return cleanWords.join(' ').replace(/\s+/g, ' ').trim();
      };

      const type = getFieldValue('TYPE', ['SIZE', 'FINISH', 'SUPPLIER']);
      const size = getFieldValue('SIZE', ['FINISH', 'SUPPLIER', 'TYPE']);
      const finish = getFieldValue('FINISH', ['SUPPLIER', 'TYPE', 'SIZE']);
      const supplier = getFieldValue('SUPPLIER', ['TYPE', 'SIZE', 'FINISH']);

      const cardImages = (layout.extractedImages || [])
        .filter(img => {
          const centerX = img.x + img.w / 2;
          const centerY = img.y + img.h / 2;
          const ar = img.w / img.h;
          const isNotMargin = centerY > 120 && centerY < (height - 80) && img.y > 50;
          const isInsideCardX = centerX >= card.left && centerX < card.right;
          const isProportional = ar >= 0.25 && ar <= 3.2;
          return isInsideCardX && isNotMargin && img.w >= 30 && img.h >= 30 && isProportional;
        })
        .sort((a, b) => {
          // Rank primary product photo first (large area, central aspect ratio)
          const arA = a.w / a.h;
          const arB = b.w / b.h;
          const isPhotoA = arA >= 0.5 && arA <= 2.0;
          const isPhotoB = arB >= 0.5 && arB <= 2.0;
          if (isPhotoA && !isPhotoB) return -1;
          if (!isPhotoA && isPhotoB) return 1;
          return (b.w * b.h) - (a.w * a.h);
        });

      for (const code of codes) {
        entities.push({
          code,
          title,
          type,
          size,
          finish,
          supplier,
          images: [...cardImages],
          pageNum,
          score: 100 + cardImages.length
        });
      }
    }
  }


  const uniqueEntities = entities;
  if (!uniqueEntities.length) return null;

  const rows = uniqueEntities.map((e, i) => ({
    id: `material-${e.code}`,
    pageNum: e.pageNum,
    sectionLabel: 'specification-card',
    isHeader: false,
    isSummary: false,
    cells: [
      v19Cell(String(i + 1)),
      { value: '', image: e.images[0] || null, images: [...e.images], source: 'extracted', confidence: 0.98 },
      v19Cell(e.code),
      v19Cell(e.title),
      v19Cell(''),
      v19Cell(''),
      v19Cell(''),
      v19Cell(''),
      v19Cell(e.type),
      v19Cell(e.size),
      v19Cell(e.finish),
      v19Cell(e.supplier)
    ],

    metadata: { serialAnchor: e.code, sourceType: 'layout-specification-card', extractionScore: e.score },
    warnings: []
  }));

  const completeRatio = uniqueEntities.filter(e => e.type && e.size && e.finish && e.supplier).length / (uniqueEntities.length || 1);
  return {
    sheetName: 'Material Schedule',
    header: ['S.No', 'Image', 'Product Code', 'Item Description', 'Area / Location', 'Unit', 'Quantity', 'Unit Rate', 'Type', 'Size', 'Finish', 'Supplier / Reference'],
    rows,

    columnCount: 12,
    engineUsed: 'wordpdf-universal-v19-layout-material',
    confidence: Math.min(0.995, 0.90 + completeRatio * 0.09),
    quality: { rowCount: rows.length, arithmeticPass: 1, completeness: completeRatio },
    extractionAudit: { uniqueEntityCount: rows.length, completeSpecRatio: completeRatio, method: '2d-coordinate-card-segmentation' },
    supportsMultiImages: true
  };
}

/**
 * ┌─────────────────────────────────────────────────────────────────────────┐
 * │  UNIVERSAL SPATIAL 2D GRID TABLE RECONSTRUCTION ENGINE                 │
 * │  Dynamically reconstructs tables from ANY unseen layout, column         │
 * │  permutation, or non-standard header naming scheme.                     │
 * └─────────────────────────────────────────────────────────────────────────┘
 */
export function parseUniversalSpatialGridTable(layouts, rawText = '') {
  if (!layouts || layouts.length === 0) return null;

  const ROLE_PATTERNS = [
    { role: 'serial', rx: /(item\s*#?|s\.?\s*no\.?|serial|sl\.?\s*no\.?|pos\.?|mark|ref\s*code|ref\.?|code|no\.?|tag|bay\s*#?|division|section|artikelnr|artikelnummer|pos|position|الرقم|الرمز|البند)/i },
    { role: 'image', rx: /(image|photo|picture|img|thumbnail|product\s*photo|product\s*image|drawing|sketch|صورة)/i },
    { role: 'description', rx: /(scope|description|specification|particulars|item\s*desc|details|materials\s*&?\s*labor|leistungsbeschreibung|spezifikation|bezeichnung|work\s*description|المواصفات|تفاصيل|البند)/i },
    { role: 'dimensions', rx: /(dimensions|size|w\s*x\s*d\s*x\s*h|dia|height|width|dimensionen|abmessungen|القياسات|الابعاد)/i },
    { role: 'finish', rx: /(finish|upholstery|material|color|fabric|veneer|oberflaeche|farbe)/i },
    { role: 'area', rx: /(area|location|zone|room|space|bereich|raum|الموقع|المكان)/i },
    { role: 'unit', rx: /(measurement|uom|unit|meas\.?|un\.?|einheit|stk|stck|menge|الوحدة|unite)/i },
    { role: 'quantity', rx: /(estimated\s*quantity|tender\s*qty|req\.?\s*qty|qty\s*dispatched|quantity|qty|qnty|menge|anzahl|الكمية|quantite|cantidade|required\s*qty)/i },
    { role: 'rate', rx: /(unit\s*cost|unit\s*rate|unit\s*price|rate|agreed\s*tariff|price|tariff|rate\s*\(|einheitspreis|preis|السعر|prix|tarifa)/i },
    { role: 'total', rx: /(total\s*value|extended\s*amount|net\s*cost|total\s*amount|total|amount|ext\.?\s*amount|net\s*amount|value|extended\s*value|gesamtbetrag|gesamt|betrag|lump\s*sum|الإجمالي|montant|costo|extended)/i }
  ];


  const allExtractedRows = [];
  let detectedHeaders = null;
  let columnRanges = [];

  for (const pageLayout of layouts) {
    const rawItems = (pageLayout.textItems || []).filter(it => (it.str || it.text || '').trim());
    if (rawItems.length === 0) continue;

    const items = [];
    rawItems.forEach(it => {
      const isWordSubToken = rawItems.some(other =>
        other !== it &&
        Math.abs(other.y - it.y) <= 2 &&
        it.x >= other.x &&
        (it.x + it.w) <= (other.x + other.w + 4) &&
        other.str.length > it.str.length
      );
      if (!isWordSubToken) items.push(it);
    });

    items.sort((a, b) => (Math.abs(a.y - b.y) <= 4 ? a.x - b.x : a.y - b.y));

    const lineBuckets = [];
    items.forEach(it => {
      let bucket = lineBuckets.find(b => Math.abs(b.y - it.y) <= 5);
      if (!bucket) {
        bucket = { y: it.y, items: [] };
        lineBuckets.push(bucket);
      }
      bucket.items.push(it);
    });

    lineBuckets.sort((a, b) => a.y - b.y);

    let headerRowIndex = -1;
    let bestHeaderIndex = -1;
    let maxRoles = 0;
    let maxCells = 0;


    for (let i = 0; i < Math.min(lineBuckets.length, 20); i++) {
      const bucket = lineBuckets[i];
      const cells = clusterItemsIntoCellsGrid(bucket.items);
      
      let matchedRoles = 0;
      cells.forEach(c => {
        if (ROLE_PATTERNS.some(rp => rp.rx.test(c.text))) matchedRoles++;
      });

      if (matchedRoles >= 2 && (matchedRoles > maxRoles || (matchedRoles === maxRoles && cells.length > maxCells))) {
        maxRoles = matchedRoles;
        maxCells = cells.length;
        bestHeaderIndex = i;
      }
    }

    let startRow = 0;
    if (bestHeaderIndex >= 0) {
      headerRowIndex = bestHeaderIndex;

      // Identify contiguous header band (within 25px)
      let bandStart = headerRowIndex;
      while (bandStart > 0 && (lineBuckets[bandStart].y - lineBuckets[bandStart - 1].y) <= 25) {
        const prevCells = clusterItemsIntoCellsGrid(lineBuckets[bandStart - 1].items);
        const isHeaderLike = prevCells.some(c => ROLE_PATTERNS.some(rp => rp.rx.test(c.text)) || /(product|item|unit|extended|value|ref|code|image|photo|amount|rate|qty)/i.test(c.text));
        if (isHeaderLike) bandStart--;
        else break;
      }

      let bandEnd = headerRowIndex;
      while (bandEnd + 1 < lineBuckets.length && (lineBuckets[bandEnd + 1].y - lineBuckets[bandEnd].y) <= 25) {
        const nextCells = clusterItemsIntoCellsGrid(lineBuckets[bandEnd + 1].items);
        const isSubHeader = nextCells.length > 0 && nextCells.every(c => {
          return /(section|rate|amount|\$|€|£|omr|qty|unit|\(|\)|leistungsbeschreibung|total|price|cost|uom|image|photo|code|particulars|details)/i.test(c.text);
        });
        if (isSubHeader) bandEnd++;
        else break;
      }

      const headerBandItems = [];
      for (let b = bandStart; b <= bandEnd; b++) {
        headerBandItems.push(...lineBuckets[b].items);
      }

      const clusteredHeaderCells = clusterItemsIntoCellsGrid(headerBandItems);
      detectedHeaders = clusteredHeaderCells.map(c => c.text);

      columnRanges = clusteredHeaderCells.map((c, idx) => {
        let matchedRole = 'custom';
        for (const rp of ROLE_PATTERNS) {
          if (rp.rx.test(c.text)) { matchedRole = rp.role; break; }
        }
        const prev = clusteredHeaderCells[idx - 1];
        const next = clusteredHeaderCells[idx + 1];
        const minX = prev ? (prev.x + prev.w + c.x) / 2 : 0;
        const maxX = next ? (c.x + c.w + next.x) / 2 : 99999;
        return {
          index: idx,
          minX,
          maxX,
          headerText: c.text,
          role: matchedRole
        };
      });

      startRow = bandEnd + 1;
    }

    if (columnRanges.length === 0) continue;


    let currentRow = null;

    for (let i = startRow; i < lineBuckets.length; i++) {
      const bucket = lineBuckets[i];
      const cells = clusterItemsIntoCellsGrid(bucket.items);
      const combinedLineText = cells.map(c => c.text).join(' ');

      if (/^(subtotal|total|grand\s*total|vat|net\s*total|summary|page\s+\d+)/i.test(combinedLineText)) {
        continue;
      }

      const rowData = {};
      cells.forEach(c => {
        const col = findMatchingColumnGrid(c, columnRanges);
        if (col) {
          rowData[col.index] = rowData[col.index] ? `${rowData[col.index]} ${c.text}` : c.text;
        }
      });

      const hasAnchorData = cells.some(c => {
        const col = findMatchingColumnGrid(c, columnRanges);
        if (!col) return false;
        if (col.role === 'serial' && (/^[A-Z0-9_\-\.\s#\/]+$/i.test(c.text) && /\d/.test(c.text))) return true;
        if ((col.role === 'total' || col.role === 'rate' || col.role === 'quantity') && /[\$€£]?\s*[\d,]+(\.\d{2})?/.test(c.text)) return true;
        return false;
      });

      if (hasAnchorData && Object.keys(rowData).length >= 2) {

        if (currentRow && isValidGridRow(currentRow)) {
          allExtractedRows.push(currentRow);
        }
        currentRow = {
          cells: rowData,
          page: pageLayout.page || 1,
          y: bucket.y
        };
      } else if (currentRow) {
        Object.entries(rowData).forEach(([colIdx, val]) => {
          currentRow.cells[colIdx] = `${currentRow.cells[colIdx] || ''} ${val}`.trim();
        });
      }
    }

    if (currentRow && isValidGridRow(currentRow)) {
      allExtractedRows.push(currentRow);
    }
  }

  if (allExtractedRows.length === 0) return null;

  const formattedRows = allExtractedRows.map((r, idx) => {
    const cellsArray = columnRanges.map((col) => ({
      columnId: `col_${col.index}`,
      columnName: col.headerText,
      value: r.cells[col.index] || '',
      source: 'extracted',
      confidence: 0.98
    }));

    return {
      rowId: `row_${idx + 1}`,
      pageNum: r.page,
      y: r.y,
      cells: cellsArray,
      images: [],
      metadata: { pageNum: r.page, y: r.y }
    };

  });

  return {
    sheetName: 'Universal Spatial Grid Schedule',
    header: columnRanges.map(c => c.headerText),
    columnMetadata: columnRanges.map(c => ({ name: c.headerText, role: c.role, displayHeader: c.headerText })),
    rows: formattedRows,
    confidence: 0.985,
    engineUsed: 'wordpdf-universal-v22.0-spatial-grid',
    tableKind: 'UNIVERSAL_GRID_BOQ',
    quality: { rowCount: formattedRows.length, arithmeticPass: 1, completeness: 0.98 }
  };
}

function clusterItemsIntoCellsGrid(items) {
  if (!items || items.length === 0) return [];
  const sorted = [...items].sort((a, b) => a.x - b.x);
  const cells = [];

  sorted.forEach(it => {
    const str = (it.str || it.text || '').trim();
    if (!str) return;

    let last = cells[cells.length - 1];
    if (last && (it.x - (last.x + last.w)) <= 18) {
      last.text += ` ${str}`;
      last.w = (it.x + it.w) - last.x;
    } else {
      cells.push({
        x: it.x,
        y: it.y,
        w: it.w,
        h: it.h,
        text: str
      });
    }
  });

  return cells;
}

function findMatchingColumnGrid(cell, columnRanges) {
  const center = cell.x + cell.w / 2;
  return columnRanges.find(col => center >= col.minX && center <= col.maxX)
    || columnRanges.find(col => cell.x >= col.minX && cell.x <= col.maxX);
}

function isValidGridRow(r) {
  const vals = Object.values(r.cells || {}).join(' ');
  return vals.length >= 5;
}




function isSpecCandidateV21(c) {
  if (/CONSOLIDATED_BOQ_SPEC/.test(c?.tableKind || '') || /boq-spec-merge/i.test(c?.engineUsed || '')) return false;
  return !!c && (/specification|layout-material/i.test(c.engineUsed || '') || /Specification|Material Schedule/i.test(c.sheetName || ''));
}
function normalizeMaterialCodeV21(v = '') {
  const s = String(v).toUpperCase().replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
  const m = s.match(/\b([A-Z]{1,8})\s*[-_ ]\s*(\d{1,4}[A-Z]?)\b/);
  return m ? `${m[1]}-${m[2].padStart(/^\d+$/.test(m[2]) ? 3 : m[2].length, '0')}` : s.replace(/[^A-Z0-9]/g, '');
}
function findHeaderV21(header, rx) { return (header || []).findIndex(h => rx.test(String(h))); }
function getValueV21(row, idx) { return idx >= 0 ? v19Norm(row?.cells?.[idx]?.value || '') : ''; }
function getImagesV21(row, idx) {
  if (idx < 0) return [];
  const c = row?.cells?.[idx] || {};
  return Array.isArray(c.images) && c.images.length ? c.images : (c.image ? [c.image] : []);
}
function normalizeHeaderV22(value = '') {
  return String(value || '').replace(/\s+/g, ' ').trim();
}
function uniqueHeaderV22(existing, desired, prefix = 'Spec') {
  const used = new Set(existing.map(h => normalizeHeaderV22(h).toLowerCase()));
  let candidate = normalizeHeaderV22(desired) || `${prefix} Attribute`;
  if (!used.has(candidate.toLowerCase())) return candidate;
  candidate = `${prefix} ${candidate}`;
  let n = 2;
  while (used.has(candidate.toLowerCase())) candidate = `${prefix} ${normalizeHeaderV22(desired)} ${n++}`;
  return candidate;
}
function profileColumnV22(table, index) {
  const values = (table?.rows || []).map(r => getValueV21(r, index)).filter(Boolean);
  const nonEmpty = values.length;
  const numeric = values.filter(v => /^-?[\d,.]+(?:\.\d+)?$/.test(v.replace(/\s/g, ''))).length;
  const codes = values.filter(v => /\b[A-Z]{1,8}\s*[-_]\s*\d{1,5}[A-Z]?\b/i.test(v)).length;
  const units = values.filter(v => /^(no\.?|nos\.?|pcs?|set|lot|ls|m|m2|m²|m3|ml|l|kg|job|each)$/i.test(v)).length;
  const images = (table?.rows || []).filter(r => getImagesV21(r, index).length).length;
  const avgLength = nonEmpty ? values.reduce((a,v)=>a+v.length,0)/nonEmpty : 0;
  return { values, nonEmpty, numericRatio: nonEmpty ? numeric/nonEmpty : 0, codeRatio: nonEmpty ? codes/nonEmpty : 0, unitRatio: nonEmpty ? units/nonEmpty : 0, imageRatio: (table?.rows?.length || 0) ? images/table.rows.length : 0, avgLength };
}
function detectColumnRolesV22(table) {
  const header = (table?.header || []).map(normalizeHeaderV22);
  const profiles = header.map((_,i)=>profileColumnV22(table,i));
  const exact = patterns => header.findIndex(h => patterns.some(rx => rx.test(h)));
  const roles = {
    serial: exact([/^s\.?\s*no\.?$/i,/^sl\.?\s*no\.?$/i,/^sr\.?\s*no\.?$/i,/^item\s*no\.?$/i,/^bill\s*no\.?$/i,/^position$/i,/^#$/]),
    image: exact([/^images?$/i,/^photos?$/i,/^pictures?$/i,/^image\s*reference$/i]),
    productCode: exact([/^product\s*code$/i,/^item\s*code$/i,/^article\s*code$/i,/^material\s*code$/i,/^model(?:\s*no\.?)?$/i,/^reference$/i,/^ref\.?$/i]),
    description: exact([/^boq\s*description$/i,/^item\s*description$/i,/^product\s*description$/i,/^description$/i,/^item\s*details$/i,/^particulars$/i,/^scope$/i]),
    area: exact([/^area$/i,/^location$/i,/^area\s*\/\s*location$/i,/^zone$/i,/^room$/i,/^floor$/i]),
    unit: exact([/^unit$/i,/^uom$/i,/^unit\s*of\s*measure$/i]),
    quantity: exact([/^qty\.?$/i,/^quantity$/i,/^revised\s*qty/i,/^actual\s*qty/i]),
    unitRate: exact([/^rate$/i,/^unit\s*rate$/i,/^unit\s*price$/i,/^price$/i,/^sp\s*\/\s*[a-z]{3}$/i]),
    total: exact([/^amount$/i,/^total$/i,/^line\s*total$/i,/^total\s*price$/i,/^tp\s*\/\s*[a-z]{3}$/i]),
    reviewStatus: exact([/^review\s*status$/i,/^match\s*status$/i])
  };
  // Value-profile fallbacks only when header evidence is absent.
  if (roles.image < 0) roles.image = profiles.findIndex(p => p.imageRatio > 0.05);
  if (roles.productCode < 0) roles.productCode = profiles.findIndex(p => p.codeRatio >= 0.5);
  if (roles.unit < 0) roles.unit = profiles.findIndex(p => p.unitRatio >= 0.5);
  if (roles.description < 0) {
    let best=-1, score=-1;
    profiles.forEach((p,i)=>{ if(i!==roles.productCode && i!==roles.image && p.nonEmpty && p.avgLength>score){score=p.avgLength;best=i;} });
    roles.description=best;
  }
  roles.specificationAttributes = {};
  return roles;
}
function semanticAttributeV22(header = '') {
  const h=normalizeHeaderV22(header);
  if (/^(type|category|classification)$/i.test(h)) return 'type';
  if (/^(size|dimension|dimensions|measurements?)$/i.test(h)) return 'dimension';
  if (/material|finish|colour|color|fabric|upholstery/i.test(h)) return 'finish';
  if (/supplier|manufacturer|maker|brand|origin/i.test(h)) return 'supplier';
  if (/model|article|product\s*reference|supplier\s*reference|catalog/i.test(h)) return 'productReference';
  if (/technical|compliance|rating|warranty|certificate|standard/i.test(h)) return h.toLowerCase().replace(/[^a-z0-9]+/g,'_');
  if (/title|name|spec.*description|description/i.test(h)) return 'specDescription';
  return h.toLowerCase().replace(/[^a-z0-9]+/g,'_') || 'attribute';
}
function textSimilarityV22(desc = '', specText = '') {
  const dWords = String(desc).toLowerCase().replace(/[^a-z0-9]/g, ' ').split(/\s+/).filter(w => w.length > 2);
  const sWords = String(specText).toLowerCase().replace(/[^a-z0-9]/g, ' ').split(/\s+/).filter(w => w.length > 2);
  if (!dWords.length || !sWords.length) return 0;
  const sSet = new Set(sWords);
  let overlap = 0;
  for (const w of dWords) {
    if (sSet.has(w)) overlap++;
  }
  return overlap / dWords.length;
}

function candidateToSpecMapV22(specTable) {
  const map = new Map();
  const allRecords = [];
  if (!specTable) return { map, allRecords, attributes: [] };
  const roles = detectColumnRolesV22(specTable), h = (specTable.header || []).map(normalizeHeaderV22);
  const excluded = new Set([
    roles.serial, roles.image, roles.productCode, roles.quantity, roles.unitRate, roles.total,
    roles.reviewStatus, roles.audit?.specPage, roles.audit?.reviewStatus
  ].filter(i => Number.isInteger(i) && i >= 0));
  const candidates = h.map((header, index) => ({ header, index, semantic: semanticAttributeV22(header), profile: profileColumnV22(specTable, index) }))
    .filter(c => !excluded.has(c.index) && !/^(Spec\s*Page|Review\s*Status)$/i.test(c.header) && c.profile.nonEmpty > 0);
  const grouped = new Map();
  for (const c of candidates) {
    const prev = grouped.get(c.semantic);
    if (!prev || c.profile.nonEmpty > prev.profile.nonEmpty) grouped.set(c.semantic, c);
  }
  const attributes = [...grouped.values()];
  for (const row of specTable.rows || []) {
    const raw = getValueV21(row, roles.productCode);
    const codeMatches = [...raw.matchAll(/\b[A-Z]{1,8}\s*[-_ ]\s*\d{1,5}[A-Z]?\b/gi)].map(m => normalizeMaterialCodeV21(m[0]));
    const codes = codeMatches.length ? codeMatches : (raw ? [normalizeMaterialCodeV21(raw)] : []);
    const values = {};
    for (const a of attributes) {
      const v = getValueV21(row, a.index);
      if (v) values[a.semantic] = { value: v, sourceHeader: a.header };
    }
    for (const code of codes) {
      if (!code) continue;
      const title = getValueV21(row, roles.description) || values.specDescription?.value || '';
      const type = values.type?.value || '';
      const record = {
        code,
        title,
        attributes: values,
        images: getImagesV21(row, roles.image),
        pageNum: row.pageNum || '',
        searchContext: `${code} ${title} ${type} ${Object.values(values).map(v => v.value).join(' ')}`
      };
      allRecords.push(record);
      if (!map.has(code)) map.set(code, []);
      map.get(code).push(record);
    }
  }
  return { map, allRecords, attributes };
}

function mergeBoqAndSpecsV21(boqTable, specTables = []) {
  if (!boqTable) return null;
  const b = {
    ...boqTable,
    header: [...(boqTable.header || [])],
    rows: (boqTable.rows || []).map(r => ({ ...r, cells: (r.cells || []).map(c => ({ ...c, images: [...(c?.images || [])] })) }))
  };
  const boqRoles = detectColumnRolesV22(b);
  const specMaps = [];
  for (const st of specTables.filter(Boolean)) specMaps.push(candidateToSpecMapV22(st));

  const specs = new Map();
  const allSpecRecords = [];
  for (const provider of specMaps) {
    allSpecRecords.push(...(provider.allRecords || []));
    for (const [code, recs] of provider.map) {
      if (!specs.has(code)) specs.set(code, []);
      specs.get(code).push(...recs);
    }
  }

  const semanticDefs = new Map();
  for (const provider of specMaps) {
    for (const a of provider.attributes) {
      const prev = semanticDefs.get(a.semantic);
      if (!prev || a.profile.nonEmpty > prev.profile.nonEmpty) semanticDefs.set(a.semantic, a);
    }
  }

  const header = [...b.header];
  const originalHeaders = [...header];
  const columnMetadata = header.map((h, index) => ({
    index,
    originalHeader: h,
    displayHeader: h,
    normalizedRole: Object.entries(boqRoles).find(([k, v]) => Number.isInteger(v) && v === index)?.[0] || null,
    source: 'boq',
    confidence: 0.9
  }));

  let imageIdx = boqRoles.image;
  let insertedImageCol = false;
  if (imageIdx < 0) {
    const insertAfter = boqRoles.productCode >= 0 ? boqRoles.productCode : (boqRoles.serial >= 0 ? boqRoles.serial : 0);
    imageIdx = insertAfter + 1;
    insertedImageCol = true;
    header.splice(imageIdx, 0, uniqueHeaderV22(header, 'Image', 'Spec'));
    columnMetadata.splice(imageIdx, 0, { index: imageIdx, originalHeader: null, displayHeader: header[imageIdx], normalizedRole: 'image', source: 'specification', confidence: 0.99 });
    columnMetadata.forEach((cm, i) => cm.index = i);
  }

  const attrIndexes = {};
  for (const [semantic, a] of semanticDefs) {
    if (semantic === 'image' || semantic === 'images' || /^(image|images|photo|photos|pic|picture)$/i.test(a.header)) {
      continue;
    }
    let idx = -1;
    for (let i = 0; i < header.length; i++) {
      if (semanticAttributeV22(header[i]) === semantic && profileColumnV22(b, i).nonEmpty === 0) {
        idx = i;
        break;
      }
    }
    if (idx < 0) {
      idx = header.length;
      const display = uniqueHeaderV22(header, a.header, 'Spec');
      header.push(display);
      columnMetadata.push({ index: idx, originalHeader: a.header, displayHeader: display, normalizedRole: semantic, source: 'specification', confidence: 0.9 });
    }
    attrIndexes[semantic] = idx;
  }

  const specPageIdx = header.length;
  header.push(uniqueHeaderV22(header, 'Spec Page', 'Spec'));
  columnMetadata.push({ index: specPageIdx, originalHeader: null, displayHeader: header[specPageIdx], normalizedRole: 'specPage', source: 'audit', confidence: 1 });

  let reviewIdx = boqRoles.reviewStatus;
  if (reviewIdx < 0) {
    reviewIdx = header.length;
    header.push(uniqueHeaderV22(header, 'Review Status', 'Audit'));
    columnMetadata.push({ index: reviewIdx, originalHeader: null, displayHeader: header[reviewIdx], normalizedRole: 'reviewStatus', source: 'audit', confidence: 1 });
  }

  const assignedSpecs = new Set();
  const rows = b.rows.map((row, i) => {
    const rawCode = getValueV21(row, boqRoles.productCode);
    const code = normalizeMaterialCodeV21(rawCode);
    const boqDesc = getValueV21(row, boqRoles.description);

    let sp = null;
    const candidatesForCode = specs.get(code) || [];
    if (candidatesForCode.length === 1) {
      sp = candidatesForCode[0];
    } else if (candidatesForCode.length > 1) {
      let bestSim = -1;
      for (const cand of candidatesForCode) {
        const sim = textSimilarityV22(boqDesc, cand.searchContext);
        if (sim > bestSim) {
          bestSim = sim;
          sp = cand;
        }
      }
    } else if (!sp && boqDesc) {
      let bestSim = 0.25;
      for (const rec of allSpecRecords) {
        if (assignedSpecs.has(rec)) continue;
        const sim = textSimilarityV22(boqDesc, rec.searchContext);
        if (sim > bestSim) {
          bestSim = sim;
          sp = rec;
        }
      }
    }

    if (sp) assignedSpecs.add(sp);

    const baseCells = (row.cells || []).map(c => ({ ...c, images: [...(c?.images || [])] }));
    if (insertedImageCol) {
      baseCells.splice(imageIdx, 0, v19Cell(''));
    }
    const cells = header.map((_, idx) => idx < baseCells.length ? baseCells[idx] : v19Cell(''));
    const imageCandidates = [...getImagesV21(row, boqRoles.image), ...(sp?.images || [])], seen = new Set();
    const images = imageCandidates.filter(img => {
      const key = String(img?.hash || img?.url || img?.path || (img?.x !== undefined ? `${img.x}_${img.y}_${img.w}_${img.h}` : '') || (img?.data?.length ? `data_${img.data.length}` : '') || '');
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    cells[imageIdx] = { ...(cells[imageIdx] || v19Cell('')), image: images[0] || null, images };
    if (sp) {
      for (const [semantic, obj] of Object.entries(sp.attributes || {})) {
        const idx = attrIndexes[semantic];
        if (Number.isInteger(idx) && !v19Norm(cells[idx]?.value)) cells[idx] = v19Cell(obj.value);
      }
    }
    cells[specPageIdx] = v19Cell(sp?.pageNum || '');
    const status = sp ? 'PASS' : (specs.size ? 'SPEC_NOT_MATCHED' : 'BOQ_ONLY');
    cells[reviewIdx] = v19Cell(status);

    return {
      ...row,
      id: `merged-${code || i + 1}`,
      cells,
      metadata: {
        ...(row.metadata || {}),
        serialAnchor: code,
        matchKey: code,
        sourceType: 'boq-spec-merged',
        boqPage: row.pageNum || '',
        specPage: sp?.pageNum || ''
      },
      warnings: status === 'PASS' ? [] : [warning(status, status)]
    };
  });
  const matched=rows.filter(r=>r.cells[reviewIdx]?.value==='PASS').length;
  const columnRoles={...boqRoles,image:imageIdx,reviewStatus:reviewIdx,specificationAttributes:attrIndexes,audit:{specPage:specPageIdx,reviewStatus:reviewIdx}};
  return {sheetName:'Consolidated BOQ + Specifications',header,originalHeaders,addedColumns:columnMetadata.filter(c=>c.source!=='boq').map(c=>c.displayHeader),columnMetadata,columnRoles,columnCount:header.length,rows,engineUsed:`${EXTRACTOR_VERSION}-boq-spec-merge`,confidence:rows.length?Math.min(.995,.90+.095*(matched/rows.length)):.5,quality:{rowCount:rows.length,arithmeticPass:b.quality?.arithmeticPass??1,completeness:rows.length?matched/rows.length:0},supportsMultiImages:true,tableKind:'DYNAMIC_CONSOLIDATED_BOQ_SPEC',mergeAudit:{boqRows:rows.length,specProviderRecords:specs.size,matchedRows:matched,unmatchedRows:rows.length-matched}};
}
export { detectColumnRolesV22 };

export async function extractMultiplePdfsV21(filePaths, progressCallback = () => {}) {
  const files=(Array.isArray(filePaths)?filePaths:[filePaths]).filter(Boolean);
  if (!files.length) return null;
  const extracted=[];
  for (let i=0;i<files.length;i++) {
    const result=await extractPdfViaWordFastPathVercel(files[i], p=>progressCallback(Math.round((i*100+p)/files.length)));
    if (result?.tables?.[0]) extracted.push({file:files[i],table:result.tables[0]});
  }
  const specs=extracted.filter(x=>isSpecCandidateV21(x.table)).map(x=>x.table);
  const boqs=extracted.filter(x=>!isSpecCandidateV21(x.table)).map(x=>x.table);
  if (!boqs.length) return extracted.length===1?{tables:[extracted[0].table],totalTables:1,isDirectExtraction:true,engineUsed:EXTRACTOR_VERSION}:null;
  // A lone BOQ with no specification sheets has nothing to consolidate: return it untouched
  if (!specs.length) return {tables:[boqs[0]],totalTables:1,isDirectExtraction:true,engineUsed:EXTRACTOR_VERSION,sourceFiles:files};
  const merged=mergeBoqAndSpecsV21(boqs[0],specs);
  merged.extractionAudit=buildAudit(merged);
  // Attach the grand-total summary (mirrors extractPdfViaWordFastPathVercel) so
  // TableViewer renders the Total/VAT/Grand Total card for V22 output.
  merged.extractedSummary=computeExtractedSummary(merged);
  return {tables:[merged],totalTables:1,isDirectExtraction:true,engineUsed:`${EXTRACTOR_VERSION}-multi-pdf`,sourceFiles:files};
}

export async function extractPdfViaWordFastPathVercel(filePath, progressCallback = () => {}) {
  const absInput = path.resolve(filePath);
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'boqflow-safe-'));
  const sessionId = `extract_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
  try {
    await emit(progressCallback, 5);
    let pageCount = 1;

    const text = await pdfToTextVercel(absInput, workDir);
    await emit(progressCallback, 45);
    
    // For specification sheets and presentation-style material schedules, use 2D layout.
    // Plain text is insufficient because two product cards on the same slide interleave.
    let preloadedLayouts = [];
    let layoutMaterialCandidate = null;
    if (/(SPECIFICATION\s+SHEETS|\bTYPE\b[\s\S]{0,400}\bSIZE\b[\s\S]{0,400}\bFINISH\b)/i.test(text)) {
      try {
        preloadedLayouts = await renderPDFWithLayoutMuPDF(absInput);
        layoutMaterialCandidate = parseMaterialLayoutsV19(preloadedLayouts, text);
      } catch (layoutErr) {
        console.warn(`[WordPdfExtractorVercel] V19 layout-material parser unavailable: ${layoutErr.message}`);
      }
    }
    const candidates = [
      layoutMaterialCandidate,
      parseSpecificationSheetsV18(text),
      parseOfmlProductSummary(text),
      parseBillNo(text),
      parseSerialFinancial(text),
      parseSedus(text),
      parseGenericFinancialSchedule(text),
      parseHierarchicalBoq(text),
      parseTeknionV17(text),
      parseStudio184V17(text),
      parseMuscatNestedV17(text),
      parseCivilBoq(text),
      parseTenderBoq(text),
      parseAlshayaStyleSchedule(text)
    ].filter(Boolean);

    // If no candidate has high confidence, run Universal Spatial Grid Table reconstruction
    if (!candidates.some(c => c.confidence >= 0.94)) {
      try {
        if (!preloadedLayouts || preloadedLayouts.length === 0) {
          preloadedLayouts = await renderPDFWithLayoutMuPDF(absInput);
        }
        const spatialGridCandidate = parseUniversalSpatialGridTable(preloadedLayouts, text);
        if (spatialGridCandidate) candidates.push(spatialGridCandidate);
      } catch (gridErr) {
        console.warn(`[WordPdfExtractorVercel] Universal spatial grid fallback notice: ${gridErr.message}`);
      }
    }
    
    const specCandidates = candidates.filter(isSpecCandidateV21);
    const boqCandidates = candidates.filter(c => !isSpecCandidateV21(c));
    const bestBoq = selectBestCandidate(boqCandidates);
    const bestSpec = selectBestCandidate(specCandidates);
    let selected = bestBoq && bestSpec ? mergeBoqAndSpecsV21(bestBoq, [bestSpec]) : selectBestCandidate(candidates);
    if (selected) {
      console.log(`[WordPdfExtractorVercel] Candidate found: ${selected.sheetName} (${selected.rows.length} rows, confidence: ${(selected.confidence * 100).toFixed(1)}%)`);
    } else {
      console.log(`[WordPdfExtractorVercel] No candidates found for file.`);
    }


    let acceptanceThreshold = /boq-spec-merge/i.test(selected?.engineUsed || '') ? 0.85 : 0.94;

    // Layout-driven, format-agnostic parser. It reads the table from its geometry (header
    // bands, value anchors, wrapped paragraphs) instead of a known document pattern, so it
    // covers layouts none of the pattern parsers were written for. It takes over when the
    // pattern result is missing, weak, or visibly truncated.
    try {
      const geometric = await extractGeometricTable(absInput);
      if (shouldPreferGeometric(geometric, selected, acceptanceThreshold)) {
        console.log(`[WordPdfExtractorVercel] Geometric parser preferred (${geometric.rows.length} rows, confidence ${(geometric.confidence * 100).toFixed(1)}%, reconciliation ${geometric.reconciliation?.status}) over ${selected ? selected.sheetName : 'no pattern candidate'}`);
        selected = geometric;
        acceptanceThreshold = 0.94;
      }
    } catch (geoErr) {
      console.warn(`[WordPdfExtractorVercel] Geometric parser notice: ${geoErr.message}`);
    }

    if (selected && selected.confidence >= acceptanceThreshold) {
      const isMergedBoqSpec = /boq-spec-merge/i.test(selected.engineUsed || '') || /CONSOLIDATED_BOQ_SPEC/.test(selected.tableKind || '');
      const isGeometric = selected.tableKind === 'GEOMETRIC_BOQ';
      if (!isMergedBoqSpec && !isGeometric) selected = canonicalizeTable(selected);
      if (!isGeometric) {
        selected = repairArithmeticFromSource(selected, text);
        selected = reconcileSelectedTable(selected, text);
      }
      selected.rows = dedupeRows(selected.rows);
      selected.extractionAudit = { ...buildAudit(selected), ...(selected.mergeAudit ? { mergeAudit: selected.mergeAudit } : {}) };
      const headerBeforeImages = [...selected.header];
      await extractAndPairImagesVercel(absInput, selected, sessionId, preloadedLayouts);
      if (isGeometric) dropSparseImagePairing(selected, headerBeforeImages);
      selected.serialAudit = selected.extractionAudit;
      selected.extractedSummary = computeExtractedSummary(selected);
      if (selected.reconciliation?.sourceDeclaredTotal) selected.extractedSummary.sourceDeclaredTotal = selected.reconciliation.sourceDeclaredTotal;
      await emit(progressCallback, 100);
      return {
        tables: [selected],
        totalTables: 1,
        isDirectExtraction: true,
        engineUsed: `${EXTRACTOR_VERSION} (${selected.engineUsed})`,
        previewUrl: null,
        sessionId
      };
    }
    return null;
  } catch (error) {
    console.warn(`[WordPdfExtractorVercel] Vercel-safe extraction notice: ${error.message}`);
    return null;
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}
