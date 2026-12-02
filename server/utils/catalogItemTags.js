/**
 * Item tags in matching: what a BOQ line is (from Design & Build's drawing, or its
 * words) and what a catalogue product is, so every matcher offers a task chair for
 * a task chair line, and says so plainly when the catalogue has none.
 */
import { classifyLineItem, classifyProductItem, isItemType, itemTypeLabel, itemTypeSearch, NOT_FURNITURE } from './itemTypes.js';

/** A line's item. Design & Build sends the item it drew; otherwise the line's words decide. */
export function lineItemOf(row = {}, text = '') {
  const read = classifyLineItem(text || row.description || '');
  const sent = isItemType(row.itemType) ? row.itemType : null;
  const seats = Number(row.itemSeats ?? row.seats);
  return {
    itemType: sent || read.itemType,
    shape: (typeof row.itemShape === 'string' && row.itemShape) || read.shape || null,
    seats: Number.isFinite(seats) && seats > 0 ? seats : read.seats,
    sent: Boolean(sent),
    notFurniture: NOT_FURNITURE.has(sent || read.itemType),
  };
}

const tagCache = new WeakMap();

/** A brand-file product's item tag: its stored tag when it has one, else the rules. */
export function productItemOf(p) {
  if (!p || typeof p !== 'object') return { itemType: null, shape: null, seats: null };
  if (p.itemTagSource && p.itemTagSource !== 'rules') {
    return { itemType: isItemType(p.itemType) ? p.itemType : null, shape: p.itemShape || null, seats: p.itemSeats ?? null };
  }
  let tag = tagCache.get(p);
  if (!tag) {
    tag = classifyProductItem(p);
    tagCache.set(p, tag);
  }
  return tag;
}

/** The products of the line's item: the exact kind, else the closest kind, else none. */
export function productsForItem(products = [], itemType = null) {
  const list = Array.isArray(products) ? products : [];
  if (!itemType) return { products: list, fit: null };
  const { exact, near } = itemTypeSearch(itemType);
  if (!exact.length) return { products: list, fit: null };
  const ofKind = (kinds) => list.filter((p) => kinds.includes(productItemOf(p).itemType));
  const exactHits = ofKind(exact);
  if (exactHits.length) return { products: exactHits, fit: 'exact' };
  const nearHits = near.length ? ofKind(near) : [];
  if (nearHits.length) return { products: nearHits, fit: 'near' };
  return { products: [], fit: 'none' };
}

/**
 * Runs a catalogue search for the exact kinds of item, then the closest kinds.
 * runSearch(kinds) returns rows; kinds is null when the line's item is unknown.
 */
export async function searchByItem(itemType, runSearch) {
  const { exact, near } = itemTypeSearch(itemType);
  if (!exact.length) return { rows: await runSearch(null), fit: null };
  const exactRows = await runSearch(exact);
  if (exactRows.length) return { rows: exactRows, fit: 'exact' };
  if (near.length) {
    const nearRows = await runSearch(near);
    if (nearRows.length) return { rows: nearRows, fit: 'near' };
  }
  return { rows: [], fit: 'none' };
}

const OUTDOOR_PRODUCT = /\b(?:outdoors?|garden|outside|terrace|patio|pool ?side|exterior)\b/i;
const OUTDOOR_LINE = /\b(?:outdoors?|garden|terrace|patio|pool|exterior|external|balcony|roof ?top|courtyard|beach)\b/i;

/** True when a line is for outside (a terrace, a garden, a pool deck). */
export const lineIsOutdoor = (text = '') => OUTDOOR_LINE.test(String(text));

/** An indoor line keeps to indoor products when the choice has any; an outdoor line takes either. */
export function keepIndoor(list = [], lineText = '', wordsOf = (p) => p) {
  if (lineIsOutdoor(lineText)) return list;
  const indoor = list.filter((p) => !OUTDOOR_PRODUCT.test(String(wordsOf(p) || '')));
  return indoor.length ? indoor : list;
}

const READY_SET = /^\s*ready set:/i;
const SET_PARTS = /\b(?:pedestals?|drawer units?|power|electrification|sockets?|cable|screens?|dividers?|modesty)\b/i;

/** True when a line lists the parts a ready set carries (pedestals, screens, power). */
export const lineListsSetParts = (text = '') => SET_PARTS.test(String(text));

/**
 * Ready sets (a desk with its pedestal and power, a bench with its screens) for a line that
 * lists those parts, the single piece for one that does not: a drawing that counts its
 * pedestals on lines of their own must not pay for them twice. A set for another head count
 * than the line's is not forced on it.
 */
export function setsForLine(list = [], lineText = '', { seats = null, descriptionOf = (p) => p.description, seatsOf = (p) => p.item_seats ?? p.itemSeats } = {}) {
  const isSet = (p) => READY_SET.test(String(descriptionOf(p) || ''));
  const sets = list.filter(isSet);
  if (!sets.length) return list;
  if (SET_PARTS.test(String(lineText))) {
    const fitting = sets.filter((s) => !seats || seatsOf(s) == null || Number(seatsOf(s)) === Number(seats));
    return fitting.length ? fitting : list;
  }
  const singles = list.filter((p) => !isSet(p));
  return singles.length ? singles : list;
}

const label = (itemType) => (itemTypeLabel(itemType) || 'item').toLowerCase();

export const closestNote = (itemType, tier = '') => `Closest alternative: no ${tier ? `${tier} ` : ''}${label(itemType)} in the catalogue`;
export const missingNote = (itemType, tier = '') => `No ${tier ? `${tier} ` : ''}${label(itemType)} in the catalogue`;

// Raised when the catalogue gains products of an item, so answers cached before for that item
// (a "none in the catalogue" among them) are not reused. 1: the local bedroom brands.
const ITEM_CATALOG_REVISION = {
  mattress: 1, bed: 1, 'single-bed': 1, 'double-bed': 1, 'bunk-bed': 1, 'bedside-table': 1, wardrobe: 1, dresser: 1,
  appliance: 1, 'washroom-accessory': 1, accessory: 1, 'power-unit': 1, 'cable-management': 1, 'monitor-arm': 1, whiteboard: 1,
};

/** The item part of a match cache key: the item, and its catalogue revision when it has one. */
export const itemCacheTag = (itemType) => {
  const type = itemType || '';
  const rev = ITEM_CATALOG_REVISION[type];
  return rev ? `${type}@${rev}` : type;
};

const TAG_COLUMNS = 'id, model, family, main_category, sub_category, description, official_url, item_type, item_shape, item_seats, item_tag_source';

/**
 * Re-tags the catalogue products the rules own: never one checked against its picture
 * or set by hand. Returns how many tags changed.
 */
export async function retagCatalogProducts(client, { brandId = null } = {}) {
  if (!client) return 0;
  const rows = [];
  for (let from = 0; ; from += 1000) {
    let q = client
      .from('catalog_products')
      .select(TAG_COLUMNS)
      .or('item_tag_source.is.null,item_tag_source.eq.rules,item_tag_source.eq.not-found')
      .order('id')
      .range(from, from + 999);
    if (brandId) q = q.eq('brand_id', brandId);
    const { data, error } = await q;
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  let changed = 0;
  for (const row of rows) {
    const r = classifyProductItem(row);
    const source = r.field === 'not-found' ? 'not-found' : 'rules';
    const next = { item_type: r.itemType, item_shape: r.shape, item_seats: r.seats, item_tag_source: source };
    const seatsOf = (v) => (v == null ? null : Number(v));
    if (row.item_type === next.item_type && row.item_shape === next.item_shape
      && seatsOf(row.item_seats) === seatsOf(next.item_seats) && row.item_tag_source === source) continue;
    const { error } = await client.from('catalog_products').update(next).eq('id', row.id);
    if (!error) changed++;
  }
  return changed;
}
