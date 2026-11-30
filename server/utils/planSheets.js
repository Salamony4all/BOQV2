/**
 * Which sheets of a plan PDF the AI reads, and which ones Design & Build measures.
 *
 * Every sheet is looked at once, cheaply: the titles printed on it (lines that name a kind of
 * drawing, in the largest type of the sheet; the title block, printed on every sheet, names
 * no sheet) and the room names written on it. Each title line gets a role and the sheet takes
 * the most useful one. Only an untitled sheet is also measured by how much it draws (paths
 * stroked or filled, counted without recording them): that walks the whole drawing, which on
 * a heavy CAD sheet takes a good part of a second. The drawing count and the shared-line rule
 * come from Design & Build's page chooser (pages/sheets.ts).
 */

export const MAX_SURVEYED_SHEETS = 25;
/** Sheets always looked at, whatever the time: as many as the AI reads at most. */
export const MIN_SURVEYED_SHEETS = 6;
/** A sheet that draws less than this is no plan (a cover, a notes sheet, a schedule). */
export const MIN_PLAN_STROKES = 400;
/** Lines this close in size to a sheet's largest title are titles too (view labels under a box heading). */
const TITLE_SIZE_BAND = 0.75;

const W = {
  drawingList: /\b(drawing\s*(list|register|index|schedule)|sheet\s*(index|list)|list\s*of\s*drawings|table\s*of\s*contents)\b/i,
  // Text boxes on a sheet: notes, specification sections (SECTION 01 45 00), code summaries.
  textBox: /\b(notes?|key\s*plan|section\s*\d{2}\s*\d{2}\s*\d{2}|code\s*(analysis|summary|compliance)|virginia|nfpa|ibc)\b/i,
  existing: /\b(existing|demolition|demolish|demo\s*(plan|rcp)|strip[-\s]*out|as[-\s]*built\s*survey|survey\s*plan)\b/i,
  schedule: /\b(schedules?|legend|key\s*to\s*symbols|symbols?\s*key|finish(es)?\s*key|material\s*key)\b/i,
  rcp: /\b(reflected\s*ceiling|ceiling\s*(plan|layout)|r\.?c\.?p\.?|lighting\s*(plan|layout))\b/i,
  services: /\b(electrical|power\s*(plan|layout)|small\s*power|data\s*(plan|layout)|mechanical|hvac|plumbing|drainage|fire\s*(alarm|fighting|protection|strategy|escape)|sprinkler|life\s*safety|egress)\b/i,
  finishes: /\b(floor\s*finish(es)?|finish(es)?\s*(plan|layout)|flooring\s*(plan|layout)|floor\s*pattern|wall\s*finish(es)?|setting\s*out)\b/i,
  joinery: /\b(joinery|millwork|cabinetry|furniture\s*(details?|elevations?|sections?)|(counter|desk|wardrobe|vanity|kitchen|booth|banquette)\s*(details?|elevations?|sections?))\b/i,
  detail: /\b(elevations?|sections?|details?|enlarged|part\s*plan|typical\s*(room|unit|bay|toilet)|isometric|axonometric|perspective|renders?|3d\s*view|blow[-\s]*up)\b/i,
  partPlan: /\b(rest\s*rooms?|toilets?|w\.?c\.?s?|washrooms?|kitchen|pantry|stair\s*(case|well)?s?|staircase|lift|core|bath\s*rooms?|showers?|en[-\s]*suite)\b.*\b(plans?|layouts?)\b/i,
  furniture: /\b(furniture|furnishing|ff\s*&\s*e|ffe|seating\s*(plan|layout)|space\s*plan(ning)?|interior\s*layout|workstation\s*layout|office\s*layout|desk\s*layout|loose\s*items?)\b/i,
  floorPlan: /\b(floor\s*plan|general\s*arrangement|g\.?a\.?\s*plan)\b/i,
  site: /\b(site\s*(plan|layout)|block\s*plan|location\s*plan|landscap\w*|roof\s*plan)\b/i,
  plan: /\b(floor\s*plan|plans?|layout|general\s*arrangement|g\.?a\.?\s*plan|level\s*\d+|ground\s*floor|first\s*floor|second\s*floor|mezzanine|basement)\b/i,
  cover: /\b(cover\s*(sheet|page)?|title\s*sheet|general\s*notes|sheet\s*notes|notes|abbreviations|specifications?|location\s*map)\b/i,
};

/**
 * Roles from most to least useful for a BOQ: a sheet takes the first one any of its titles
 * has. An existing or demolition plan stays one whatever its legend says, unless a proposed
 * plan shares the sheet; legends and notes come last, as most plan sheets carry them.
 */
export const ROLE_ORDER = ['furniture-plan', 'plan', 'existing', 'joinery', 'finishes', 'rcp', 'detail', 'services', 'site', 'schedule', 'cover'];

const ROOM_WORDS = /\b(bed\s*room|bedroom|living|lounge|kitchen|pantry|dining|toilet|w\.?c\.?|bath(room)?|shower|office|meeting|conference|board\s*room|reception|lobby|corridor|store|storage|majlis|prayer|work\s*station|open\s*plan|cafe|canteen|wardrobe|dressing|balcony|terrace|laundry|utility|staff|guest|suite|studio|ward|classroom|lab(oratory)?)\b/gi;

const LEVEL_WORDS = [
  [/\blower\s*ground\b/gi, () => 'lg'],
  [/\bupper\s*ground\b/gi, () => 'ug'],
  [/\b(basement|cellar)(\s*(\d+|[a-z])\b)?/gi, (m) => `b${m[3] || ''}`],
  [/\b(?<!(lower|upper)\s)ground(\s*floor)?\b/gi, () => 'g'],
  [/\bmezzanine\b/gi, () => 'm'],
  [/\b(first|1st)\s*(and\s*\w+\s*)?(floor|level)s?\b/gi, () => '1'],
  [/\b(second|2nd)(\s*(and|&)\s*\w+)?\s*(floor|level)s?\b/gi, () => '2'],
  [/\b(third|3rd)\s*(floor|level)s?\b/gi, () => '3'],
  [/\b(fourth|4th)\s*(floor|level)s?\b/gi, () => '4'],
  [/\b(fifth|5th)\s*(floor|level)s?\b/gi, () => '5'],
  [/\b(\d{1,2})(st|nd|rd|th)\s*(floor|level)\b/gi, (m) => String(Number(m[1]))],
  [/\b(level|lvl|floor|flr)\s*[-–_.:]?\s*(\d{1,2})\b/gi, (m) => String(Number(m[2]))],
  [/\bL\s*[-_]?\s*(\d{1,2})\b/g, (m) => String(Number(m[1]))],
  [/\btypical\s*floors?\b/gi, () => 'typical'],
];

const cleanLine = (t) => String(t || '').replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();
const isWordy = (l) => l.length >= 4 && l.length <= 80 && /[A-Za-z]{3}/.test(l);

/**
 * Lines of a sheet with their font size, from MuPDF structured text. Consecutive lines of one
 * text block in the same size are joined: a title set over two or three lines ("LEVEL 03" /
 * "DEMOLITION PLAN" / "AND RCP") reads as one, and a paragraph of notes becomes too long to
 * pass for a title.
 */
export function sheetLines(page) {
  const lines = [];
  try {
    const st = page.toStructuredText('preserve-whitespace');
    const json = JSON.parse(st.asJSON());
    st.destroy?.();
    for (const b of json.blocks || []) {
      let run = null;
      for (const l of b.lines || []) {
        const text = cleanLine(l.text);
        if (!text) continue;
        const size = Number(l.font?.size) || 0;
        if (run && Math.abs(run.size - size) <= 0.5) {
          run.text = `${run.text} ${text}`;
        } else {
          if (run) lines.push(run);
          run = { text, size };
        }
      }
      if (run) lines.push(run);
    }
  } catch { /* a sheet without a text layer has no lines */ }
  return lines;
}

/**
 * Lines printed on many sheets of a set, lower-cased: those on more than half of them, and
 * apart those on nearly every one (`all`). A line that names no drawing is no sheet's title
 * when it is on more than half of the sheets (the project or client name); one that names a
 * drawing only when it is on nearly every sheet (a title block field), as a set may show one
 * floor on many sheets under the same title.
 */
export function commonLines(linesPerSheet) {
  const half = new Set();
  const all = new Set();
  if (linesPerSheet.length < 3) return { half, all };
  const counts = new Map();
  for (const lines of linesPerSheet) {
    for (const t of new Set(lines.filter((l) => isWordy(l.text)).map((l) => l.text.toLowerCase()))) counts.set(t, (counts.get(t) || 0) + 1);
  }
  for (const [t, n] of counts) {
    if (n > linesPerSheet.length / 2) half.add(t);
    if (n >= linesPerSheet.length * 0.9) all.add(t);
  }
  return { half, all };
}

/**
 * The role one title line gives its sheet, or null when it names no kind of drawing. A floor
 * plan named with its ceiling plan ("FLOOR PLAN AND RCP") is a floor plan: the sheet carries one.
 */
export function lineRole(text) {
  const t = String(text || '');
  if (W.drawingList.test(t) || W.textBox.test(t)) return 'cover';
  if (W.existing.test(t)) return 'existing';
  if (W.joinery.test(t)) return 'joinery';
  if (W.detail.test(t) || W.partPlan.test(t)) return 'detail';
  if (W.furniture.test(t)) return 'furniture-plan';
  if (W.floorPlan.test(t)) return 'plan';
  if (W.schedule.test(t) && !/\b(plan|layout)\b/i.test(t)) return 'schedule';
  if (W.rcp.test(t)) return 'rcp';
  if (W.services.test(t)) return 'services';
  if (W.finishes.test(t)) return 'finishes';
  if (W.site.test(t)) return 'site';
  if (W.plan.test(t)) return 'plan';
  if (W.cover.test(t)) return 'cover';
  return null;
}

const median = (xs) => {
  if (!xs.length) return 0;
  const v = [...xs].sort((a, b) => a - b);
  return v[Math.floor(v.length / 2)];
};

/** A sentence or a paragraph (notes, specifications): never a title. */
const isSentence = (l) => l.text.length > 60 || /[.;]$/.test(l.text);

/** A line that reads as a drawing title: short, no sentence, in capitals or larger than the body text. */
const titleLike = (l, bodySize) => {
  if (isSentence(l)) return false;
  const letters = l.text.replace(/[^A-Za-z]/g, '');
  const upper = letters.replace(/[^A-Z]/g, '').length;
  return upper >= letters.length * 0.6 || l.size >= bodySize * 1.2;
};

/**
 * The sheet's titles: the lines that read as titles and name a kind of drawing, in its
 * largest such type (and those nearly as large: view labels under a larger box heading),
 * else its largest lines that are no sentence.
 */
export function sheetTitles(lines, common = { half: new Set(), all: new Set() }) {
  const own = lines.filter((l) => isWordy(l.text));
  const bodySize = median(own.map((l) => l.size));
  const named = own.filter((l) => titleLike(l, bodySize) && lineRole(l.text) && !common.all.has(l.text.toLowerCase()));
  const pool = named.length ? named : own.filter((l) => !isSentence(l) && !common.half.has(l.text.toLowerCase()));
  if (!pool.length) return [];
  const top = Math.max(...pool.map((l) => l.size));
  const titles = pool.filter((l) => l.size >= top * TITLE_SIZE_BAND).sort((a, b) => b.size - a.size);
  return [...new Set(titles.map((l) => l.text))].slice(0, 8);
}

/** Floors or levels the titles name, as a sorted list ('g', '1', 'b', ...). */
export function sheetLevels(titles = []) {
  const found = new Set();
  for (const t of titles) {
    for (const [re, key] of LEVEL_WORDS) {
      for (const m of String(t).matchAll(re)) found.add(key(m));
    }
  }
  return [...found].sort();
}

const ITEM_SHEET = /\b(qty|quantity)\s*[:=]\s*\d+|\blocation\s*[:"\u201c]/i;

/**
 * Role of a sheet: the most useful role (ROLE_ORDER) of its titles of two words or more, else
 * of its one-word titles (a title broken over lines leaves fragments such as "PLAN"), where a
 * bare "PLAN" beside elevations or sections is the plan view of a detail; null for an untitled
 * sheet. A sheet drawing one item with its quantity or location ("QTY: 11", an FF&E or
 * joinery item sheet) is joinery. `detailViews` tells whether the sheet also carries
 * elevations, sections or enlarged part plans.
 */
export function sheetRole(titles = [], text = '') {
  const roleOf = (list) => {
    const roles = list.map(lineRole).filter(Boolean);
    return ROLE_ORDER.find((r) => roles.includes(r)) || null;
  };
  const words = (t) => t.split(/\s+/).filter((w) => /[A-Za-z]{2}/.test(w)).length;
  let role = roleOf(titles.filter((t) => words(t) >= 2));
  if (!role) {
    const one = roleOf(titles);
    const views = titles.map(lineRole);
    role = one === 'plan' && views.includes('joinery') ? 'joinery' : one === 'plan' && views.includes('detail') ? 'detail' : one;
  }
  const detailViews = titles.some((t) => ['detail', 'joinery'].includes(lineRole(t)));
  if (ITEM_SHEET.test(text) && (!role || role === 'detail' || (role === 'plan' && detailViews))) role = 'joinery';
  return { role, detailViews };
}

/** Role of an untitled sheet: a plan when it draws a good deal and names rooms, or draws a lot. */
export function untitledRole({ strokes = 0, roomWords = 0 } = {}) {
  if (strokes >= MIN_PLAN_STROKES && roomWords >= 3) return 'plan';
  return strokes >= MIN_PLAN_STROKES * 5 ? 'plan' : 'other';
}

/** Paths a page strokes or fills, counted without recording them (pages/route.ts). */
export function countStrokes(mupdf, page) {
  let n = 0;
  let device = null;
  try {
    device = new mupdf.Device({ fillPath() { n++; }, strokePath() { n++; } });
    page.run(device, mupdf.Matrix.identity);
  } catch { /* an unreadable drawing: the count so far stands */ }
  try { device?.close?.(); } catch { /* already closed */ }
  try { device?.destroy?.(); } catch { /* already gone */ }
  return n;
}

/**
 * How much of the drawn page (its MediaBox) the sheet shows (its crop box, the page bounds):
 * a sheet cropped to one room still holds the vectors of the whole drawing, and Design &
 * Build reads them all. 1 when it cannot tell.
 */
export function croppedShare(page, shownArea) {
  try {
    const media = page.getObject?.()?.getInheritable?.('MediaBox');
    if (!media || media.isNull?.()) return 1;
    const m = media.asJS ? media.asJS() : null;
    if (!Array.isArray(m) || m.length < 4) return 1;
    const mediaArea = Math.abs((m[2] - m[0]) * (m[3] - m[1]));
    return mediaArea > 0 ? Math.min(1, shownArea / mediaArea) : 1;
  } catch {
    return 1;
  }
}

/**
 * Every sheet of an open PDF (up to MAX_SURVEYED_SHEETS): index, titles, role, levels, room
 * words, page size in points, its text (for the AI's CAD notes) and, for an untitled sheet,
 * its drawing count (`strokes`, null otherwise). Reading a heavy CAD sheet's text takes a
 * fifth of a second or more, so past the first MIN_SURVEYED_SHEETS the survey stops once
 * `budgetMs` is spent; sheets left unread are not listed.
 */
export function surveySheets(mupdf, doc, { maxSheets = MAX_SURVEYED_SHEETS, budgetMs = Infinity, now = Date.now } = {}) {
  const count = doc.countPages();
  const n = Math.min(count, maxSheets);
  const raw = [];
  const started = now();
  for (let i = 0; i < n; i++) {
    if (i >= MIN_SURVEYED_SHEETS && now() - started > budgetMs) break;
    const page = doc.loadPage(i);
    try {
      const lines = sheetLines(page);
      const b = page.getBounds();
      const text = lines.map((l) => l.text).join('\n');
      const widthPt = Math.max(1, b[2] - b[0]);
      const heightPt = Math.max(1, b[3] - b[1]);
      raw.push({
        index: i,
        lines,
        text,
        widthPt,
        heightPt,
        cropped: croppedShare(page, widthPt * heightPt) < 0.9,
        roomWords: (text.match(ROOM_WORDS) || []).length,
      });
    } finally {
      page.destroy?.();
    }
  }
  const common = commonLines(raw.map((r) => r.lines));
  return raw.map(({ lines, ...r }) => {
    const titles = sheetTitles(lines, common);
    let { role, detailViews } = sheetRole(titles, r.text);
    let strokes = null;
    if (!role) {
      const page = doc.loadPage(r.index);
      try { strokes = countStrokes(mupdf, page); } finally { page.destroy?.(); }
      role = untitledRole({ strokes, roomWords: r.roomWords });
    }
    const planTitles = titles.filter((t) => ['furniture-plan', 'plan'].includes(lineRole(t)));
    return { ...r, strokes, pageCount: count, titles, title: titles[0] || '', role, detailViews, levels: sheetLevels(planTitles.length ? planTitles : titles) };
  });
}

const AI_RANK = {
  furniture: { 'furniture-plan': 1, plan: 2, joinery: 3, schedule: 4, other: 6 },
  fitout: { 'furniture-plan': 1, plan: 1, finishes: 2, schedule: 2, joinery: 3, rcp: 3, detail: 4, services: 5, existing: 5, other: 6 },
};
const FALLBACK_RANK = { detail: 1, joinery: 1, plan: 1, 'furniture-plan': 1, finishes: 2, rcp: 3, existing: 4, other: 5, services: 6, schedule: 7, site: 8, cover: 9 };
const FURNITURE_SCHEDULE = /\b(furniture|ff\s*&\s*e|ffe|loose|seating|chairs?|joinery|millwork|equipment|appliances?)\b/i;

/** Rank of a sheet for the AI read (lower first), or undefined when the scope does not want it. */
export function aiRank(sheet, includeFitout) {
  const rank = includeFitout ? AI_RANK.fitout : AI_RANK.furniture;
  // A furniture-only read wants only the schedules of furniture, not doors or finishes.
  if (!includeFitout && sheet.role === 'schedule' && !FURNITURE_SCHEDULE.test(sheet.titles.join(' '))) return undefined;
  return rank[sheet.role];
}

/**
 * Sheets the AI reads, as [{ file, index }] in file and page order: by rank (plans, then
 * schedules and joinery, then the rest the scope wants), the sheet naming most rooms first
 * within a rank, up to `max` in all, every file keeping at least one. Covers and site sheets
 * are left out, and for furniture only, existing, ceiling, finishes and services sheets. A
 * file where nothing qualifies gives its sheets most like drawings of the space (details,
 * then finishes and ceiling plans, ...), covers last.
 */
export function chooseAiSheets(files, { includeFitout = false, max = 6 } = {}) {
  const picked = [];
  const spare = [];
  for (const [file, sheets] of files.entries()) {
    const ranked = sheets.map((s) => ({ file, index: s.index, rank: aiRank(s, includeFitout), rooms: s.roomWords || 0, role: s.role }));
    const wanted = ranked.filter((s) => s.rank !== undefined && s.role !== 'other');
    // Nothing the scope wants: the sheets most like drawings of the space, covers last.
    const pool = (wanted.length ? ranked.filter((s) => s.rank !== undefined) : ranked.map((s) => ({ ...s, rank: 10 + (FALLBACK_RANK[s.role] ?? 5) })))
      .sort((a, b) => a.rank - b.rank || b.rooms - a.rooms || a.index - b.index);
    if (pool.length) picked.push(pool.shift());
    spare.push(...pool);
  }
  spare.sort((a, b) => a.rank - b.rank || b.rooms - a.rooms || a.file - b.file || a.index - b.index);
  while (picked.length < max && spare.length) picked.push(spare.shift());
  return picked
    .sort((a, b) => a.file - b.file || a.index - b.index)
    .map(({ file, index }) => ({ file, index }));
}

const disjoint = (lists) => {
  const seen = new Set();
  for (const l of lists) {
    if (!l.length) return false;
    for (const x of l) { if (seen.has(x)) return false; seen.add(x); }
  }
  return true;
};

/**
 * Sheets Design & Build measures, as { sheets: [{ file, index }], reason }. The furniture
 * plans of a file if it has any, else its floor plans; never a sheet that also carries
 * enlarged plans, sections or elevations (their pieces would be counted again), and none
 * at all when a plan sheet is cropped from a larger drawing (its hidden pieces would count). Several
 * sheets of one file are measured only when each names its own floors: a general plan and a
 * furniture plan of the same floor would count every piece twice. Sheets of different files
 * are taken as different areas. At most `max` sheets: a set with more is not measured, as
 * counts of part of it would mislead.
 */
export function chooseGeometrySheets(files, { max = 3 } = {}) {
  const chosen = [];
  for (const [file, sheets] of files.entries()) {
    const plans = sheets.filter((s) => (s.role === 'furniture-plan' || s.role === 'plan') && !s.detailViews);
    if (plans.some((s) => s.cropped)) return { sheets: [], reason: 'a plan sheet shows part of a larger drawing' };
    const furniture = plans.filter((s) => s.role === 'furniture-plan');
    const pool = furniture.length ? furniture : plans;
    if (!pool.length) continue;
    if (pool.length > 1 && !disjoint(pool.map((s) => s.levels))) {
      return { sheets: [], reason: 'several plan sheets of the same floor' };
    }
    chosen.push(...pool.map((s) => ({ file, index: s.index })));
  }
  if (!chosen.length) return { sheets: [], reason: 'no floor plan sheet' };
  if (chosen.length > max) return { sheets: [], reason: `the plan is on ${chosen.length} sheets; the drawing check reads ${max === 1 ? 'one' : `up to ${max}`}` };
  return { sheets: chosen, reason: '' };
}
