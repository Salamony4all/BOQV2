/**
 * Furniture and sanitary families shared by the plan BOQ (server) and the Design & Build
 * enrichment (dock): which pieces Design & Build reads from a drawing belong to a family,
 * which BOQ lines name one, and how the counts of the drawing reconcile with the lines.
 *
 * The drawing's count is exact for the symbols Design & Build recognises; a vision model
 * reading the same plan often miscounts many small symbols. So where both name a family,
 * the drawing's count is taken, unless one of them has plainly counted something else: a
 * line counting groups ("workstation cluster of 6", "set of 4 chairs"), a drawing count over
 * four times the AI's (from three lines' worth up), or under 60% of it (symbols drawn in a
 * block the reader does not know). Then the AI's count stays, and the line says what the
 * drawing found.
 */

/** Room kinds Design & Build gives pieces (furniture-symbols.ts RoomContext), as BOQ locations. */
const ROOM_NAMES = {
  wc: 'Toilets',
  kitchen: 'Kitchen',
  'commercial-kitchen': 'Commercial kitchen',
  dining: 'Dining',
  bedroom: 'Bedrooms',
  meeting: 'Meeting rooms',
  office: 'Offices',
  lounge: 'Lounge',
  reception: 'Reception',
  retail: 'Retail',
  storage: 'Storage',
};

const sub = (p) => String(p?.subtype || '');
const kind = (p) => String(p?.kind || '');

/**
 * The families, in no particular order (a BOQ line takes the family named earliest in its
 * text). `words` finds the family in a line; a match inside one of the `not` phrases does not
 * count ("bedside" is no bed, "basin mixer" no basin). `size` says what the drawing's size
 * may do to a line: 'replace' a different size, or only 'fill' a missing one (chairs and
 * desks: a symbol's outline may be a generic block, or a cluster of desks).
 */
export const PIECE_FAMILIES = [
  {
    key: 'bed', label: 'Bed', category: 'Furniture', size: 'replace', shortFirst: true,
    sizeRange: [[1.8, 2.4], [0.8, 2.2]],
    piece: (p) => ['single-bed', 'double-bed'].includes(sub(p)) || kind(p) === 'bed',
    words: /\b(beds?|bedsteads?|divans?)\b/gi,
    not: [/\bbed[-\s]*side\b/gi, /\bsofa[-\s]*beds?\b/gi, /\bbed\s*(spreads?|linens?|sheets?|covers?|heads?|runners?|throws?)\b/gi, /\bflower\s*beds?\b/gi],
    subOfPiece: (p) => (sub(p) === 'double-bed' ? 'double' : sub(p) === 'single-bed' ? 'single' : Math.min(p.widthM || 0, p.depthM || 0) >= 1.3 ? 'double' : 'single'),
    subOfLine: (text, dims) => (/\b(double|queen|king)\b/i.test(text) ? 'double' : /\b(single|twin)\b/i.test(text) ? 'single' : dims ? (Math.min(dims[0], dims[1]) >= 1300 ? 'double' : 'single') : null),
    subLabels: { double: 'Double Bed', single: 'Single Bed' },
  },
  {
    key: 'bedside-table', label: 'Bedside Table', category: 'Storage', size: 'replace',
    sizeRange: [[0.3, 0.8], [0.3, 0.7]],
    piece: (p) => sub(p) === 'bedside-table',
    words: /\b(bed[-\s]*side\s*(tables?|cabinets?|units?|lockers?)?|night\s*[-\s]*(stands?|tables?))\b/gi,
    not: [/\bbed[-\s]*side\s*lamps?\b/gi, /\bbed[-\s]*side\s*(rugs?|mats?)\b/gi],
  },
  {
    key: 'wardrobe', label: 'Wardrobe', category: 'Storage', size: 'replace',
    sizeRange: [[0.4, 3.6], [0.45, 0.8]],
    piece: (p) => sub(p) === 'wardrobe',
    words: /\b(wardrobes?|closets?|armoires?)\b/gi,
    not: [/\bwardrobe\s*(handles?|rails?|lights?|doors?\s*only|hangers?)\b/gi, /\bwater\s*closets?\b/gi],
  },
  {
    key: 'sofa', label: 'Sofa', category: 'Office Seating', size: 'replace',
    sizeRange: [[1.0, 3.6], [0.6, 1.2]],
    piece: (p) => ['sofa', 'l-sofa', 'curved-sofa'].includes(sub(p)) || (kind(p) === 'sofa' && !['armchair', 'bench', 'banquette', 'booth'].includes(sub(p))),
    words: /\b(sofas?|settees?|couch(es)?|love\s*seats?|(2|3|4|two|three|four)\s*[-\s]*seat(er)?s?)\b/gi,
    not: [/\bsofa[-\s]*beds?\b/gi],
  },
  {
    key: 'armchair', label: 'Armchair', category: 'Office Seating', size: 'replace',
    sizeRange: [[0.5, 1.2], [0.5, 1.1]],
    piece: (p) => sub(p) === 'armchair',
    words: /\b(arm\s*[-\s]*chairs?|lounge\s*chairs?|easy\s*chairs?|accent\s*chairs?|club\s*chairs?|tub\s*chairs?|wing\s*chairs?|(1|one|single)\s*[-\s]*seat(er)?\s*(sofas?|lounge)?)\b/gi,
    not: [],
  },
  {
    key: 'stool', label: 'Stool', category: 'Office Seating', size: 'fill',
    sizeRange: [[0.25, 0.6], [0.25, 0.6]],
    piece: (p) => sub(p) === 'stool',
    words: /\bstools?\b/gi,
    not: [/\bstep\s*stools?\b/gi, /\bfoot\s*stools?\b/gi],
  },
  {
    key: 'chair', label: 'Chair', category: 'Office Seating', size: 'fill',
    sizeRange: [[0.35, 0.9], [0.35, 0.9]],
    piece: (p) => ['chair', 'task-chair', 'dining-chair'].includes(sub(p)) || (kind(p) === 'seat' && !sub(p)),
    words: /\bchairs?\b/gi,
    not: [/\b(arm|lounge|easy|accent|club|tub|wing|high|wheel|baby)\s*[-\s]*chairs?\b/gi, /\bchairs?\s*(rails?|mats?|covers?|caps?)\b/gi],
    subOfPiece: (p) => (sub(p) === 'task-chair' ? 'task' : sub(p) === 'dining-chair' ? 'dining' : 'chair'),
    subOfLine: (text) => (/\b(task|swivel|operator|ergonomic|executive|office|work\s*station|workstation|desk|manager'?s?)\b/i.test(text) ? 'task' : /\b(dining|cafe|café|cafeteria|canteen|pantry|bistro|restaurant)\b/i.test(text) ? 'dining' : 'chair'),
    subLabels: { task: 'Task Chair', dining: 'Dining Chair', chair: 'Chair' },
    groups: /\b(sets?|packs?|pairs?)\s*of\s*\d+\b/i,
  },
  {
    key: 'desk', label: 'Desk', category: 'Desk & Table', size: 'fill',
    sizeRange: [[0.8, 2.4], [0.5, 1.2]],
    piece: (p) => ['desk', 'workstation'].includes(sub(p)) || (kind(p) === 'desk' && !sub(p)),
    words: /\b(desks?|work\s*[-\s]*stations?|bench\s*desks?|hot\s*desks?)\b/gi,
    not: [/\b(reception|help|information|info|security|concierge|nurse'?s?)\s*desks?\b/gi, /\bdesks?\s*(screens?|lamps?|organi[sz]ers?|tidy|tidies|mats?|lights?|dividers?|pedestals?|chairs?)\b/gi],
    subOfPiece: (p) => (sub(p) === 'workstation' ? 'workstation' : 'desk'),
    subOfLine: (text) => (/\b(work\s*[-\s]*stations?|bench\s*desks?|hot\s*desks?)\b/i.test(text) ? 'workstation' : 'desk'),
    subLabels: { workstation: 'Workstation Desk', desk: 'Desk' },
    groups: /\b(clusters?|pods?|benches|bench(?!\s*desk)|groups?|banks?)\b|\b\d+\s*[-\s]*(seat(er)?s?|pax|persons?|people|positions?|users?|desks?)\b|\b(of|x)\s*\d+\s*(desks?|workstations?)\b/i,
  },
  {
    key: 'pedestal', label: 'Mobile Pedestal', category: 'Storage', size: 'fill',
    sizeRange: [[0.3, 0.8], [0.3, 0.6]],
    piece: (p) => sub(p) === 'pedestal',
    words: /\b(pedestals?|mobile\s*drawers?|drawer\s*units?)\b/gi,
    not: [/\bpedestal\s*(basins?|fans?|sinks?|tables?)\b/gi],
  },
  {
    key: 'meeting-table', label: 'Meeting Table', category: 'Desk & Table', size: 'replace',
    sizeRange: [[0.8, 8.0], [0.6, 2.2]],
    piece: (p) => sub(p) === 'meeting-table',
    words: /\b((meeting|conference|board\s*room|boardroom|discussion|training|seminar|round)\s*tables?|conference\s*desks?)\b/gi,
    not: [],
  },
  {
    key: 'dining-table', label: 'Dining Table', category: 'Desk & Table', size: 'replace',
    sizeRange: [[0.5, 3.6], [0.5, 1.4]],
    piece: (p) => sub(p) === 'dining-table',
    words: /\b((dining|cafe|café|cafeteria|canteen|pantry|bistro|restaurant|breakout|break\s*out)\s*tables?)\b/gi,
    not: [],
  },
  {
    key: 'coffee-table', label: 'Coffee Table', category: 'Desk & Table', size: 'replace',
    sizeRange: [[0.4, 1.8], [0.4, 1.2]],
    piece: (p) => sub(p) === 'coffee-table',
    words: /\b((coffee|centre|center|cocktail|lounge|low)\s*tables?)\b/gi,
    not: [],
  },
  {
    key: 'side-table', label: 'Side Table', category: 'Desk & Table', size: 'replace',
    sizeRange: [[0.3, 0.9], [0.3, 0.9]],
    piece: (p) => sub(p) === 'side-table' || (kind(p) === 'side-table' && !sub(p)),
    words: /\b((side|end|occasional|lamp|accent)\s*tables?)\b/gi,
    not: [],
  },
  {
    key: 'cabinet', label: 'Storage Cabinet', category: 'Storage', size: 'replace',
    sizeRange: [[0.3, 3.6], [0.25, 0.8]],
    piece: (p) => ['cabinet', 'credenza', 'shelving'].includes(sub(p)) || (kind(p) === 'storage' && !sub(p)),
    words: /\b(cabinets?|credenzas?|storage\s*(units?|cabinets?)|filing\s*(cabinets?|units?)|file\s*cabinets?|book\s*[-\s]*cases?|book\s*[-\s]*shel(f|ves)|shelving(\s*units?)?|cupboards?|sideboards?)\b/gi,
    not: [/\b(kitchen|pantry|base|wall|overhead|vanity|tall|built[-\s]*in|medicine|mirror(ed)?|bathroom|sink|under[-\s]*counter|electrical|fire\s*hose|server)\s*(cabinets?|cupboards?|units?)\b/gi, /\bcabinet\s*(handles?|doors?|locks?|hinges?)\b/gi],
  },
  {
    key: 'wc', label: 'WC (Water Closet)', fitout: true, category: 'Electrical & Mechanical (MEP)', size: 'fill',
    sizeRange: [[0.45, 0.9], [0.3, 0.6]],
    piece: (p) => sub(p) === 'wc',
    words: /\b(w\.?\s?c\.?s?|water\s*closets?|toilets?(\s*(pans?|suites?|bowls?))?)\b/gi,
    not: [/\b(w\.?\s?c\.?|toilets?)\s*(partitions?|cubicles?|brush(es)?|rolls?|paper|holders?|seat\s*covers?|signs?|signage|accessor\w*|rooms?|doors?|blocks?|areas?|exhaust|fans?|flooring|walls?|ceilings?|cistern\s*only)\b/gi, /\b(accessible|disabled)\s*(w\.?\s?c\.?|toilets?)\s*(rooms?|doors?)\b/gi],
  },
  {
    key: 'basin', label: 'Wash Basin', fitout: true, category: 'Electrical & Mechanical (MEP)', size: 'fill',
    sizeRange: [[0.3, 1.2], [0.25, 0.65]],
    piece: (p) => sub(p) === 'basin',
    words: /\b(wash\s*[-\s]*(hand\s*)?basins?|hand\s*[-\s]*basins?|basins?|lavator(y|ies)|vanity\s*basins?|counter\s*[-\s]*top\s*basins?)\b/gi,
    not: [/\bbasins?\s*(mixers?|taps?|faucets?|wastes?|traps?|mirrors?|brackets?)\b/gi],
  },
  {
    key: 'shower', label: 'Shower', fitout: true, category: 'Electrical & Mechanical (MEP)', size: 'fill',
    sizeRange: [[0.7, 2.0], [0.7, 1.2]],
    piece: (p) => sub(p) === 'shower',
    words: /\bshowers?(\s*(trays?|enclosures?|units?|cubicles?))?\b/gi,
    not: [/\bshowers?\s*(screens?|mixers?|heads?|valves?|curtains?|rails?|drains?|channels?|rooms?|areas?|walls?|floors?|niches?|doors?)\b/gi],
  },
  {
    key: 'bathtub', label: 'Bathtub', fitout: true, category: 'Electrical & Mechanical (MEP)', size: 'fill',
    sizeRange: [[1.2, 2.0], [0.6, 1.0]],
    piece: (p) => sub(p) === 'bathtub',
    words: /\b(bath\s*[-\s]*tubs?|baths?)\b/gi,
    not: [/\bbaths?\s*(rooms?|mats?|towels?|screens?|mixers?|panels?|accessor\w*)\b/gi],
  },
  {
    key: 'urinal', label: 'Urinal', fitout: true, category: 'Electrical & Mechanical (MEP)', size: 'fill',
    sizeRange: [[0.25, 0.6], [0.2, 0.5]],
    piece: (p) => sub(p) === 'urinal',
    words: /\burinals?\b/gi,
    not: [/\burinals?\s*(partitions?|screens?|sensors?|flush\w*)\b/gi],
  },
];

const FAMILY_BY_KEY = new Map(PIECE_FAMILIES.map((f) => [f.key, f]));
export const familyByKey = (key) => FAMILY_BY_KEY.get(key) || null;

/** The family of a piece Design & Build read, or null (unknown kinds, joinery, plants, ...). */
export function pieceFamily(piece) {
  if (!piece) return null;
  for (const f of PIECE_FAMILIES) if (f.piece(piece)) return f.key;
  return null;
}

/** Units that count pieces. A line in m, m² or LM measures a run of joinery, not pieces. */
export const isCountUnit = (unit) => !String(unit ?? '').trim() || /^(nos?\.?|numbers?|nr|each|ea|pcs?\.?|pieces?|units?|sets?|items?)$/i.test(String(unit).trim());

/** Width and depth (mm) written in a line or its dimensions ("1600 x 800 x 750 mm"), or null. */
export function parseDimsMm(text) {
  const m = String(text || '').match(/(\d{3,4}(?:\.\d+)?)\s*(?:mm)?\s*[x×*]\s*(\d{3,4}(?:\.\d+)?)(?:\s*(?:mm)?\s*[x×*]\s*(\d{2,4}(?:\.\d+)?))?/i);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), m[3] ? Number(m[3]) : null];
}

/**
 * The family a BOQ line names, with its subtype: the family whose words come earliest in
 * the text (the title first: "Workstation with mobile pedestal" is a desk), matches inside
 * a `not` phrase skipped. Null when it names none.
 */
export function lineFamily(text, dimsMm = null) {
  const t = String(text || '');
  let best = null;
  for (const f of PIECE_FAMILIES) {
    const blocked = [];
    for (const re of f.not) for (const m of t.matchAll(re)) blocked.push([m.index, m.index + m[0].length]);
    for (const m of t.matchAll(f.words)) {
      const at = m.index;
      const end = at + m[0].length;
      if (blocked.some(([a, b]) => at >= a && end <= b)) continue;
      if (!best || at < best.at || (at === best.at && m[0].length > best.len)) best = { family: f.key, at, len: m[0].length };
      break;
    }
  }
  if (!best) return null;
  const fam = FAMILY_BY_KEY.get(best.family);
  return { family: best.family, sub: fam.subOfLine ? fam.subOfLine(t, dimsMm || parseDimsMm(t)) : null };
}

const round50 = (mm) => (mm >= 400 ? Math.round(mm / 50) * 50 : Math.round(mm / 10) * 10);

/**
 * Counts of the pieces by family and subtype, with their sizes (mm, long side first) and
 * rooms. A piece may stand for several (`count`: a takeoff's furniture group).
 */
export function countPieces(pieces = []) {
  const out = new Map();
  for (const p of pieces || []) {
    const key = pieceFamily(p);
    if (!key) continue;
    const fam = FAMILY_BY_KEY.get(key);
    const n = Math.max(1, Math.round(Number(p.count) || 1));
    const s = fam.subOfPiece ? fam.subOfPiece(p) : '';
    const entry = out.get(key) || { count: 0, subs: new Map(), sizes: [], rooms: new Map() };
    entry.count += n;
    const se = entry.subs.get(s) || { count: 0, sizes: [], rooms: new Map() };
    se.count += n;
    const w = Number(p.widthM) || 0;
    const d = Number(p.depthM) || 0;
    if (w > 0 && d > 0) {
      const size = [Math.max(w, d) * 1000, Math.min(w, d) * 1000];
      for (let i = 0; i < n; i++) { entry.sizes.push(size); se.sizes.push(size); }
    }
    if (p.room) {
      entry.rooms.set(p.room, (entry.rooms.get(p.room) || 0) + n);
      se.rooms.set(p.room, (se.rooms.get(p.room) || 0) + n);
    }
    entry.subs.set(s, se);
    out.set(key, entry);
  }
  return out;
}

/** A size (mm, long side first) a piece of the family can have; one outside it is no single piece. */
export const plausibleSize = (fam, size) => !fam?.sizeRange || !size || (
  size[0] >= fam.sizeRange[0][0] * 1000 && size[0] <= fam.sizeRange[0][1] * 1000
  && size[1] >= fam.sizeRange[1][0] * 1000 && size[1] <= fam.sizeRange[1][1] * 1000);

/**
 * The size most pieces share (mm, long side first, rounded to 50 mm), or null when they vary:
 * at least three in four within 10% of the median on both sides.
 */
export function commonSize(sizes = []) {
  if (!sizes.length) return null;
  const med = (i) => {
    const v = sizes.map((s) => s[i]).sort((a, b) => a - b);
    return v[Math.floor(v.length / 2)];
  };
  const L = med(0);
  const S = med(1);
  const near = sizes.filter((s) => Math.abs(s[0] - L) <= 0.1 * L && Math.abs(s[1] - S) <= 0.1 * S).length;
  if (near < 0.75 * sizes.length) return null;
  return [round50(L), round50(S)];
}

/** Rooms of a family's pieces as a BOQ location: the commonest three, or "As per drawing". */
export function roomsLabel(rooms) {
  const top = [...(rooms || new Map()).entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([r]) => ROOM_NAMES[r] || r.replace(/(^|-)\w/g, (c) => c.replace('-', ' ').toUpperCase()));
  return top.length ? top.join(', ') : 'As per drawing';
}

/** A size as BOQ text ("1600 x 800 mm"), beds width first, with a height when one is given. */
export function sizeText(size, { shortFirst = false, heightMm = null } = {}) {
  if (!size) return '';
  const [a, b] = shortFirst ? [size[1], size[0]] : size;
  return `${a} x ${b}${heightMm ? ` x ${heightMm}` : ''} mm`;
}

const differs = (a, b) => {
  const [aL, aS] = [Math.max(a[0], a[1]), Math.min(a[0], a[1])];
  const [bL, bS] = [Math.max(b[0], b[1]), Math.min(b[0], b[1])];
  return Math.abs(aL - bL) > 0.15 * bL || Math.abs(aS - bS) > 0.15 * bS;
};

/**
 * Reconciles BOQ lines with the counts of the drawing (countPieces).
 *
 * lines: [{ id, text, qty, unit, dims?: [w, d, h|null] }] (dims in mm, from the line).
 * Returns:
 *  - changes: [{ id, family, from, to }] — new quantities, the family's difference put on the
 *    line whose subtype is short of the drawing, else on its largest line (a line never
 *    drops below one);
 *  - sizes: [{ id, family, size, text, had }] — where the counts agree or were taken, a size
 *    from the drawing for a line without one, or (families whose pieces are single items) in
 *    place of one that differs by over 15%;
 *  - additions: [{ family, sub, label, qty, size, sizeText, location, fitout, category }] —
 *    families the drawing shows and no line names, one per subtype;
 *  - families: { key: { geometry, ai, action, lines } } — what was found per family, the
 *    action one of 'confirmed', 'geometry', 'kept-ai' (counts too far apart), 'added', or
 *    'measured' (named only by lines in metres or m²: left alone); and for families the
 *    lines name but the drawing does not show, 'not-in-drawing'.
 */
export function reconcilePlanCounts(lines = [], counts = new Map(), { includeFitout = true, minShare = 0.6, maxRatio = 4 } = {}) {
  const byFamily = new Map();
  // Families any line names, whatever its unit: a wardrobe run measured in metres is still
  // the drawing's wardrobes, so they are not added again as pieces.
  const named = new Set();
  for (const line of lines) {
    const hit = lineFamily(line.text, line.dims);
    if (!hit) continue;
    const fam = FAMILY_BY_KEY.get(hit.family);
    if (fam.fitout && !includeFitout) continue;
    named.add(hit.family);
    if (!isCountUnit(line.unit)) continue;
    const list = byFamily.get(hit.family) || [];
    list.push({ ...line, qty: Number(line.qty) || 0, sub: hit.sub });
    byFamily.set(hit.family, list);
  }

  const changes = [];
  const sizes = [];
  const additions = [];
  const families = {};

  for (const [key, entry] of counts) {
    const fam = FAMILY_BY_KEY.get(key);
    if (!fam || (fam.fitout && !includeFitout) || !(entry.count > 0)) continue;
    const famLines = byFamily.get(key) || [];
    const G = entry.count;
    const A = famLines.reduce((s, l) => s + l.qty, 0);

    if (!famLines.length && named.has(key)) {
      families[key] = { geometry: G, ai: 0, action: 'measured', lines: [] };
      continue;
    }
    if (!famLines.length) {
      const subs = entry.subs.size ? [...entry.subs.entries()] : [['', entry]];
      for (const [s, se] of subs) {
        const found = commonSize(se.sizes);
        const size = plausibleSize(fam, found) ? found : null;
        additions.push({
          family: key,
          sub: s || null,
          label: (s && fam.subLabels?.[s]) || fam.label,
          qty: se.count,
          size,
          sizeText: sizeText(size, { shortFirst: fam.shortFirst }),
          location: roomsLabel(se.rooms),
          fitout: !!fam.fitout,
          category: fam.category,
        });
      }
      families[key] = { geometry: G, ai: 0, action: 'added', lines: [] };
      continue;
    }

    const ids = famLines.map((l) => l.id);
    const countsGroups = fam.groups && famLines.some((l) => fam.groups.test(l.text));
    if (Math.round(A) === G) {
      families[key] = { geometry: G, ai: A, action: 'confirmed', lines: ids };
    } else if (countsGroups || G < minShare * A || (A >= 3 && G > maxRatio * A)) {
      families[key] = { geometry: G, ai: A, action: 'kept-ai', lines: ids };
      continue;
    } else {
      // Put the difference where the drawing says it is, then on the largest lines.
      const qty = new Map(famLines.map((l) => [l.id, l.qty]));
      let D = G - A;
      const bySize = [...famLines].sort((a, b) => b.qty - a.qty);
      const give = (line, want) => {
        const now = qty.get(line.id);
        const next = Math.max(1, now + want);
        qty.set(line.id, next);
        return next - now;
      };
      if (fam.subOfPiece) {
        const subDelta = [...entry.subs.entries()].map(([s, se]) => {
          const have = famLines.filter((l) => l.sub === s).reduce((t, l) => t + l.qty, 0);
          return { s, d: se.count - have, have };
        }).filter((x) => x.have > 0 && x.d !== 0 && Math.sign(x.d) === Math.sign(D))
          .sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
        for (const { s, d } of subDelta) {
          if (!D) break;
          const take = Math.sign(D) * Math.min(Math.abs(D), Math.abs(d));
          let left = take;
          for (const line of bySize.filter((l) => l.sub === s)) {
            if (!left) break;
            left -= give(line, left);
          }
          D -= take - left;
        }
      }
      for (const line of bySize) {
        if (!D) break;
        D -= give(line, D);
      }
      for (const line of famLines) {
        const to = qty.get(line.id);
        if (to !== line.qty) changes.push({ id: line.id, family: key, from: line.qty, to });
      }
      families[key] = { geometry: G, ai: A, action: 'geometry', lines: ids };
    }

    // Sizes, where the counts agree or were taken: per subtype where the line names one.
    for (const line of famLines) {
      const se = (line.sub && entry.subs.get(line.sub)) || null;
      const size = commonSize(se ? se.sizes : entry.sizes);
      // A size no single piece of the family has is a group read as one (a sofa with its
      // armchairs): it says nothing of the line's size.
      if (!size || !plausibleSize(fam, size)) continue;
      const has = line.dims && line.dims[0] && line.dims[1] ? line.dims : null;
      if (!has || (fam.size === 'replace' && differs(has, size))) {
        sizes.push({ id: line.id, family: key, size, text: sizeText(size, { shortFirst: fam.shortFirst, heightMm: has?.[2] || null }), had: has });
      }
    }
  }

  for (const [key, famLines] of byFamily) {
    if (!families[key]) families[key] = { geometry: 0, ai: famLines.reduce((s, l) => s + l.qty, 0), action: 'not-in-drawing', lines: famLines.map((l) => l.id) };
  }
  return { changes, sizes, additions, families };
}

/**
 * How a line's quantity stands against the drawing (its `countCheck`), for a small mark in a
 * table: { mark, title, tone } with tone 'ok' (agrees), 'set' (taken from the drawing or
 * added from it) or 'warn' (worth a check). Null for no check, for a family a sparsely read
 * drawing did not show, or when the quantity shown is no longer the one checked (edited since).
 */
export function describeCountCheck(check, shownQty = check?.qty) {
  if (!check || (check.qty !== undefined && Number(shownQty) !== Number(check.qty))) return null;
  const what = check.label ? ` (${check.label})` : '';
  switch (check.action) {
    case 'confirmed': return { mark: 'dwg ✓', title: `Drawing count${what}: ${check.drawing}, as the AI read`, tone: 'ok' };
    case 'geometry': return { mark: 'dwg', title: `Drawing count${what}: ${check.drawing} · the AI read ${check.ai}`, tone: 'set' };
    case 'added': return { mark: 'dwg +', title: `Found on the drawing${what}: ${check.drawing} · the AI did not list it`, tone: 'set' };
    case 'kept-ai': return { mark: 'dwg ?', title: `Drawing count${what}: ${check.drawing} · the AI read ${check.ai}, kept: worth a check`, tone: 'warn' };
    // A family the reader found none of is most often drawn in a way it does not know, unless
    // it read the drawing well (twenty pieces or more): then its absence is worth a check.
    case 'not-in-drawing': return check.read >= 20 ? { mark: 'dwg ?', title: `None found among the ${check.read} pieces read on the drawing${what}: worth a check`, tone: 'warn' } : null;
    default: return null;
  }
}
