/**
 * Canonical FF&E Brand Catalog Category Tree Normalizer & Deduplicator.
 *
 * Ensures every product across all brand catalogs sits in a clean, consistent
 * Main Category > Sub-Category hierarchy and prevents duplicate Architonic/hyphen
 * variants (e.g. "Q Active Sit Stand Desk #20772953" vs "Q-ACTIVE sit-stand desk").
 */

export const CANONICAL_TREE = {
  'Desk & Table': [
    'Executive & Manager Desks',
    'Height Adjustable Desks',
    'Workstations & Benching',
    'Single Desks',
    'Conference & Meeting Tables',
    'Coffee & Side Tables',
    'Dining & Café Tables',
    'High & Bar Tables',
    'Reception Desks',
    'Training & Folding Tables',
  ],
  'Office Seating': [
    'Executive Chairs',
    'Task Chairs',
    'Meeting & Visitor Chairs',
    'Dining & Café Chairs',
    'Bar & High Stools',
    'Training & Stackable Chairs',
    'Auditorium & Public Seating',
  ],
  'Soft Seating': [
    'Sofas & Modular Seating',
    'Lounge Chairs & Armchairs',
    'Ottomans & Poufs',
    'Benches & Banquettes',
  ],
  'Storage': [
    'Lockers',
    'Cabinets & Cupboards',
    'Pedestals & Drawers',
    'Credenzas & Sideboards',
    'Shelving & Bookcases',
    'Wardrobes & Racks',
  ],
  'Bedroom & Hospitality': [
    'Beds & Bed Frames',
    'Mattresses & Bedding',
    'Bedside Tables & Dressers',
  ],
  'Acoustic Solutions': [
    'Acoustic Pods & Booths',
    'Acoustic Panels & Screens',
  ],
  'Accessories & Lighting': [
    'Lighting',
    'Power & Cable Management',
    'Washroom & Sanitary',
    'Pantry & Appliances',
    'General Accessories',
  ],
};

/**
 * Deterministically maps any product object (model, mainCategory, subCategory, family, description)
 * into a clean canonical { mainCategory, subCategory } pair.
 */
export function normalizeCatalogCategory(product = {}) {
  const model = String(product.model || product.name || '').trim();
  const main = String(product.mainCategory || product.category || '').trim();
  const sub = String(product.subCategory || '').trim();
  const family = String(product.family || '').trim();
  const desc = String(product.description || '').slice(0, 240);

  // Primary signal: model name first (prevents stale subCategory like "Conference & Meeting Tables"
  // or "Beds & Bed Frames" from hijacking obvious models like "SURF task chairs" or "LG 65\" Smart TV")
  const modelLow = model.toLowerCase();
  const head = `${model} ${sub} ${family}`.toLowerCase();
  const full = `${model} ${sub} ${main} ${family} ${desc}`.toLowerCase();

  // Keep Fitout / Custom Fabrication untouched
  if (/^(fitout|custom fabrication|flooring|ceiling|partition|joinery|mep|wall finishes|doors & windows)/i.test(main)) {
    return { mainCategory: main, subCategory: sub || 'General' };
  }

  // 0. Unambiguous model-name fast overrides (NEVER let stale DB subCategory override an explicit model name!)
  if (/\b(smart\s*tv|led\s*tv|oled\s*tv|qled\s*tv|uhd\s*tv|television|fridge|refrigerator|freezer|microwave|dishwasher|espresso|coffee\s*machine|water\s*dispenser|kettle|shredder|massage\s*chair)\b/i.test(modelLow)
      || /\b(65|55|50|43|75|85)\s*["”']?\s*(?:4k|uhd|hdr|smart|led|oled|qled)\b/i.test(modelLow)) {
    return { mainCategory: 'Accessories & Lighting', subCategory: 'Pantry & Appliances' };
  }
  if (/\b(task\s*chairs?|office\s*chairs?|swivel\s*chairs?|ergonomic\s*chairs?|mesh\s*chairs?|staff\s*chairs?|operator\s*chairs?)\b/i.test(modelLow)) {
    return { mainCategory: 'Office Seating', subCategory: 'Task Chairs' };
  }
  if (/\b(executive\s*chairs?|manager(?:ial)?\s*chairs?|director\s*chairs?|ceo\s*chairs?)\b/i.test(modelLow)) {
    return { mainCategory: 'Office Seating', subCategory: 'Executive Chairs' };
  }
  if (/\b(meeting\s*chairs?|conference\s*chairs?|visitor\s*chairs?|guest\s*chairs?|cantilever\s*chairs?)\b/i.test(modelLow)) {
    return { mainCategory: 'Office Seating', subCategory: 'Meeting & Visitor Chairs' };
  }
  if (/\b(lounge\s*chairs?|armchairs?|arm\s*chairs?)\b/i.test(modelLow) && !/\bexecutive\b/i.test(modelLow)) {
    return { mainCategory: 'Soft Seating', subCategory: 'Lounge Chairs & Armchairs' };
  }
  if (/\b(poufs?|pouffes?|ottomans?|puffs?|sorbe|flint)\b/i.test(modelLow) && !/\bdesks?\b/i.test(modelLow)) {
    return { mainCategory: 'Soft Seating', subCategory: 'Ottomans & Poufs' };
  }
  if (/\b(desking\s*system|modular\s*desking|sit[\s-]?stand\s*desks?)\b/i.test(modelLow) && !/\bexecutive\b/i.test(modelLow)) {
    return { mainCategory: 'Desk & Table', subCategory: /\bsit[\s-]?stand\b/i.test(modelLow) ? 'Height Adjustable Desks' : 'Workstations & Benching' };
  }
  if (/\bdesks?\b/i.test(modelLow) && !/\b(executive|manager|reception|meeting|conference|sit[\s-]?stand|height|bench|workstation|folding|training)\b/i.test(modelLow)) {
    return { mainCategory: 'Desk & Table', subCategory: 'Single Desks' };
  }
  if (/\bfolding\s*chairs?\b/i.test(modelLow)) {
    return { mainCategory: 'Office Seating', subCategory: 'Training & Stackable Chairs' };
  }
  if (/^\s*dining\s*tables?\./i.test(desc) && !/\bhigh\s*table\b/i.test(modelLow)) {
    return { mainCategory: 'Desk & Table', subCategory: 'Dining & Café Tables' };
  }
  if (/^\s*standing\s*tables?\./i.test(desc)) {
    return { mainCategory: 'Desk & Table', subCategory: 'High & Bar Tables' };
  }

  // 1. Acoustic Solutions (pods, booths, panels, screens, columns — MUST run before desks/seating, but NOT Parthos tables!)
  if (/\b(acoustic\s*(?:pods?|booths?|rooms?)|phone\s*booths?|meeting\s*booths?|silent\s*rooms?|sonus|framery|focus\s*pods?)\b/i.test(head)) {
    return { mainCategory: 'Acoustic Solutions', subCategory: 'Acoustic Pods & Booths' };
  }
  if ((/\b(acoustic\s*(?:panels?|screens?|sreens?|walls?|tiles?|clouds?|columns?|baffles?|furniture|solutions?|partitions?|artwork)|desk\s*screens?|privacy\s*screens?|sound\s*absorb|divider\s*screens?|modesty\s*panels?)\b/i.test(head)
      || (/\bparthos\b/i.test(head) && !/\btables?\b/i.test(head)))
      && !/\b(meeting|coffee|high|bar|conference|dining)\s*tables?\b/i.test(head)) {
    return { mainCategory: 'Acoustic Solutions', subCategory: 'Acoustic Panels & Screens' };
  }

  // 2. Bedroom & Hospitality (Check Bed Sets BEFORE bare Mattress/Bonnell so "Regular Bonnell Divan Single Bed Set" stays in Beds!)
  if (/\b(bunk\s*beds?|single\s*beds?|double\s*beds?|king\s*beds?|queen\s*beds?|twin\s*beds?|divan\s*(?:single|double|queen|king)?\s*bed|steel\s*beds?|bed\s*frames?|bed\s*sets?|hostel\s*beds?|dormitory\s*beds?)\b/i.test(head) || /\bbeds?\b/i.test(sub)) {
    return { mainCategory: 'Bedroom & Hospitality', subCategory: 'Beds & Bed Frames' };
  }
  if (/\b(mattress|pillow\s*top|bonnell|pocket\s*spring|bedding|comforter|bed\s*linen|mattress\s*protect)\b/i.test(head)) {
    return { mainCategory: 'Bedroom & Hospitality', subCategory: 'Mattresses & Bedding' };
  }
  if (/\b(bedside\s*table|bed\s+side\s*table|night\s*stand|nightstand|dresser|dressing\s*table|chest\s*of\s*\d*\s*-?\s*drawers|headboard)\b/i.test(head)) {
    return { mainCategory: 'Bedroom & Hospitality', subCategory: 'Bedside Tables & Dressers' };
  }

  // 3. Storage (Lockers, Cabinets, Pedestals, Credenzas, Shelving, Wardrobes)
  if (/\b(lockers?|tier\s*locker|staff\s*locker|personal\s*locker|metal\s*locker|steel\s*locker)\b/i.test(head) && !/\bcabinets?\b/i.test(model)) {
    return { mainCategory: 'Storage', subCategory: 'Lockers' };
  }
  if (/\b(credenzas?|sideboards?|low\s*storage|tv\s*(?:stands?|units?|tables?|consoles?)|media\s*(?:units?|consoles?))\b/i.test(head)) {
    return { mainCategory: 'Storage', subCategory: 'Credenzas & Sideboards' };
  }
  if (/\b(pedestals?|mobile\s*drawers?|under[\s-]?desk\s*drawers?|drawer\s*units?)\b/i.test(head)) {
    return { mainCategory: 'Storage', subCategory: 'Pedestals & Drawers' };
  }
  if (/\b(bookcases?|bookshel(?:f|ves)|shelving|open\s*shel(?:f|ves)|shelf\s*systems?|storage\s*racks?|filing\s*racks?|mobile\s*filing|compactors?|shoe\s*racks?|luggage\s*racks?|display\s*units?)\b/i.test(head)) {
    return { mainCategory: 'Storage', subCategory: 'Shelving & Bookcases' };
  }
  if (/\b(wardrobes?|almirahs?|coat\s*racks?|cloakrooms?)\b/i.test(head)) {
    return { mainCategory: 'Storage', subCategory: 'Wardrobes & Racks' };
  }
  if ((/\b(cabinets?|cupboards?|filing|tambour|storage)\b/i.test(head) || /\b(storage\s*cabinets?|modular\s*storage)\b/i.test(full)) && !/\b(desks?|tables?|chairs?|sofas?|stools?|executive\s*furniture)\b/i.test(model)) {
    return { mainCategory: 'Storage', subCategory: 'Cabinets & Cupboards' };
  }

  // 4. Desk & Table
  if (/\b(reception\s*(?:desks?|counters?|furniture)|front\s*desks?)\b/i.test(head)) {
    return { mainCategory: 'Desk & Table', subCategory: 'Reception Desks' };
  }
  if (/\b(executive\s+(?:[\w-]+\s+){0,2}(?:desks?|tables?|furniture)|manager(?:ial)?\s+(?:[\w-]+\s+){0,2}(?:desks?|tables?)|director\s*(?:[\w-]+\s+){0,2}desks?|ceo\s*desks?|presidential\s*desks?)\b/i.test(head)
      && !/\bchairs?\b/i.test(head)) {
    return { mainCategory: 'Desk & Table', subCategory: 'Executive & Manager Desks' };
  }
  if (/\b(sit[\s-]?stand|height[\s-]?adjust|crank[\s-]?adjust|standing\s*desks?|electric\s*desks?|q[\s-]?active|b[\s-]?active|active\s*sit|motion\s*sit|easy\s*sit)\b/i.test(head)) {
    return { mainCategory: 'Desk & Table', subCategory: 'Height Adjustable Desks' };
  }
  if (/\b(bench\s*desks?|benching|workstations?|clusters?|desk\s*systems?|multi[\s-]?person\s*desks?)\b/i.test(head) && !/\b(seating|chairs?|sofas?|screens?|panels?|trays?)\b/i.test(head)) {
    return { mainCategory: 'Desk & Table', subCategory: 'Workstations & Benching' };
  }
  if (/\b(conference\s*tables?|meeting\s*tables?|boardroom\s*tables?|collaborative\s*tables?|t[\s-]?meeting)\b/i.test(head)) {
    return { mainCategory: 'Desk & Table', subCategory: 'Conference & Meeting Tables' };
  }
  if (/\b(high\s*tables?|bar\s*tables?|standing\s*tables?|bistro\s*high\s*tables?|poseur\s*tables?)\b/i.test(head)) {
    return { mainCategory: 'Desk & Table', subCategory: 'High & Bar Tables' };
  }
  if (/\b(coffee\s*tables?|side\s*tables?|low\s*tables?|occasional\s*tables?|end\s*tables?|center\s*tables?|centre\s*tables?|lounge\s*tables?)\b/i.test(head) && !/\b(lamps?|lights?)\b/i.test(model)) {
    return { mainCategory: 'Desk & Table', subCategory: 'Coffee & Side Tables' };
  }
  if (/\b(dining\s*tables?|caf[eé]\s*tables?|bistro\s*tables?|canteen\s*tables?|restaurant\s*tables?)\b/i.test(head)) {
    return { mainCategory: 'Desk & Table', subCategory: 'Dining & Café Tables' };
  }
  if (/\b(training\s*(?:tables?|desks?)|folding\s*(?:tables?|desks?)|flip[\s-]?top|classroom\s*(?:tables?|desks?)|seminar\s*tables?)\b/i.test(head)) {
    return { mainCategory: 'Desk & Table', subCategory: 'Training & Folding Tables' };
  }
  if (/\b(desks?|single\s*desks?|office\s*desks?|study\s*tables?|computer\s*desks?|writing\s*tables?|podiums?|lecterns?)\b/i.test(head) && !/\b(chairs?|lamps?|organizers?|mats?|screens?|panels?|pads?)\b/i.test(head)) {
    return { mainCategory: 'Desk & Table', subCategory: 'Single Desks' };
  }

  // 5. Soft Seating (Sofas, Lounge Chairs, Armchairs, Ottomans, Poufs, Benches)
  if (/\b(sofas?|couch(?:es)?|modular\s*seat|modular\s*sofas?|sectionals?|loveseats?|majlis|settees?|three\s*seater|two\s*seater)\b/i.test(head) && !/\bdesks?\b/i.test(modelLow)) {
    return { mainCategory: 'Soft Seating', subCategory: 'Sofas & Modular Seating' };
  }
  if ((/\b(ottomans?|poufs?|pouffes?|puffs?|footstools?|bean\s*bags?)\b/i.test(head) || /^\s*poufs?\b/i.test(desc)) && !/\bdesks?\b/i.test(modelLow)) {
    return { mainCategory: 'Soft Seating', subCategory: 'Ottomans & Poufs' };
  }
  if (/\b(bench(?:es)?|banquettes?|waiting\s*bench|public\s*bench|beam\s*seating)\b/i.test(head) && !/\bdesks?\b/i.test(head)) {
    return { mainCategory: 'Soft Seating', subCategory: 'Benches & Banquettes' };
  }
  if ((/\b(lounge\s*chairs?|armchairs?|arm\s*chairs?|soft\s*seating|lounge\s*and\s*soft|easy\s*chairs?|club\s*chairs?|wingbacks?|accent\s*chairs?|relax\s*chairs?|poltrona)\b/i.test(head)
      || /\blounge\b/i.test(modelLow)
      || /^\s*armchairs?\b/i.test(desc))
      && !/\b(executive|tables?|desks?|sofas?)\b/i.test(modelLow)) {
    return { mainCategory: 'Soft Seating', subCategory: 'Lounge Chairs & Armchairs' };
  }

  // 6. Office Seating
  if (/\b(auditorium|theatre|theater|cinema|lecture\s*hall|stadium|tip[\s-]?up)\b/i.test(head)) {
    return { mainCategory: 'Office Seating', subCategory: 'Auditorium & Public Seating' };
  }
  if (/\b(bar\s*stools?|high\s*stools?|counter\s*stools?|high\s*chairs?|drafting\s*stools?|stools?)\b/i.test(head)) {
    return { mainCategory: 'Office Seating', subCategory: 'Bar & High Stools' };
  }
  if (/\b(executive\s*chairs?|manager(?:ial)?\s*chairs?|director\s*chairs?|ceo\s*chairs?|high[\s-]?back\s*chairs?|presidential\s*chairs?|luxury\s*office\s*chairs?|poltrona\s*direzionale)\b/i.test(head)) {
    return { mainCategory: 'Office Seating', subCategory: 'Executive Chairs' };
  }
  if (/\b(task\s*chairs?|office\s*chairs?|swivel\s*chairs?|ergonomic\s*chairs?|mesh\s*chairs?|staff\s*chairs?|operator\s*chairs?|work\s*chairs?)\b/i.test(head)) {
    return { mainCategory: 'Office Seating', subCategory: 'Task Chairs' };
  }
  if (/\b(meeting\s*chairs?|conference\s*chairs?|visitor\s*chairs?|guest\s*chairs?|cantilever\s*chairs?|waiting\s*chairs?)\b/i.test(head)) {
    return { mainCategory: 'Office Seating', subCategory: 'Meeting & Visitor Chairs' };
  }
  if (/\b(dining\s*chairs?|caf[eé]\s*chairs?|bistro\s*chairs?|restaurant\s*chairs?|pantry\s*chairs?)\b/i.test(head)) {
    return { mainCategory: 'Office Seating', subCategory: 'Dining & Café Chairs' };
  }
  if (/\b(training\s*chairs?|stackable\s*chairs?|stacking\s*chairs?|folding\s*chairs?|student\s*chairs?|classroom\s*chairs?|multipurpose\s*chairs?|plastic\s*chairs?|shell\s*chairs?)\b/i.test(head)) {
    return { mainCategory: 'Office Seating', subCategory: 'Training & Stackable Chairs' };
  }
  if (/\b(chairs?|seating)\b/i.test(head)) {
    return { mainCategory: 'Office Seating', subCategory: 'Meeting & Visitor Chairs' };
  }

  // 7. Accessories & Lighting
  if (/\b(lamp|light|lighting|pendant|sconce|chandelier|spotlight|luminaire)\b/i.test(head)) {
    return { mainCategory: 'Accessories & Lighting', subCategory: 'Lighting' };
  }
  if (/\b(power\s*(?:box|socket|strip|rail|data)|cable|wire\s*management|grommet|monitor\s*arm|cpu\s*holder|keyboard\s*tray|electrif)\b/i.test(head)) {
    return { mainCategory: 'Accessories & Lighting', subCategory: 'Power & Cable Management' };
  }
  if (/\b(soap\s*dispenser|towel\s*dispenser|hand\s*dryer|toilet\s*(?:tissue|roll|paper)|sanitary|grab\s*bar|washroom|bobrick|mediclinics)\b/i.test(full)) {
    return { mainCategory: 'Accessories & Lighting', subCategory: 'Washroom & Sanitary' };
  }
  if (/\b(fridge|refrigerator|freezer|coffee\s*machine|espresso|nespresso|microwave|dishwasher|water\s*dispenser|kettle|shredder|smart\s*tv|television|\d{2}\s*inch\s*.*tv)\b/i.test(full) && !/\b(coffee\s*table|desk|chair|sofa|bed|cabinet|wardrobe|cupboard|locker)\b/i.test(model)) {
    return { mainCategory: 'Accessories & Lighting', subCategory: 'Pantry & Appliances' };
  }

  // Secondary check on table fallback
  if (/\btable\b/i.test(head)) {
    return { mainCategory: 'Desk & Table', subCategory: 'Conference & Meeting Tables' };
  }

  return { mainCategory: 'Accessories & Lighting', subCategory: 'General Accessories' };
}

/**
 * Canonical deduplication key for a product model within a brand.
 * Collapses Architonic IDs (#20772953), punctuation/hyphens, and plural trailing 's'.
 */
export function canonicalModelDedupeKey(model = '') {
  return String(model || '')
    .toLowerCase()
    .replace(/#\d+\s*$/g, '')
    .replace(/[-_/.,()]+/g, ' ')
    .replace(/\bzoo\s+zoo\b/g, 'zoozoo')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\bdesks\b/g, 'desk')
    .replace(/\btables\b/g, 'table')
    .replace(/\bchairs\b/g, 'chair')
    .replace(/\bsofas\b/g, 'sofa')
    .replace(/\blockers\b/g, 'locker')
    .replace(/\bcabinets\b/g, 'cabinet');
}

function qualityScore(p) {
  let s = 0;
  const url = String(p.officialProductUrl || p.productUrl || p.websiteUrl || '');
  const img = String(p.imageUrl || '');
  const model = String(p.model || '');
  if (url && !/architonic\.com/i.test(url)) s += 40;
  if (img && !/architonic\.com/i.test(img)) s += 35;
  else if (img) s += 15;
  if (parseFloat(p.price) > 0) s += 20;
  if (!/#\d+\s*$/.test(model)) s += 15;
  if (p.verified) s += 10;
  if (p.officialRefreshedAt) s += 15;
  s += Math.min(20, Math.floor(String(p.description || '').length / 30));
  return s;
}

/**
 * Cleans and deduplicates an array of products for a single brand.
 */
export function cleanBrandProducts(products = []) {
  const byKey = new Map();
  let removedDuplicates = 0;

  const JUNK_MODEL_RE = /buy\s+or\s+rent.*domain|effective\s+names\s+domain|domain.*for\s+sale|parked\s+domain|^(beautiful homes|delivering what matters|home|homepage|welcome)$/i;
  for (const raw of (products || [])) {
    if (!raw || !raw.model || JUNK_MODEL_RE.test(String(raw.model).trim())) continue;
    const { mainCategory, subCategory } = normalizeCatalogCategory(raw);
    const cleaned = {
      ...raw,
      mainCategory,
      subCategory,
      category: mainCategory,
      normalization: {
        ...(raw.normalization && typeof raw.normalization === 'object' ? raw.normalization : {}),
        category: mainCategory,
        subCategory,
      },
    };

    const key = canonicalModelDedupeKey(cleaned.model);
    if (!key) continue;

    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, cleaned);
    } else {
      removedDuplicates++;
      // Keep the higher-quality entry, merging any missing image/price/url from the other
      const winner = qualityScore(cleaned) >= qualityScore(existing) ? cleaned : existing;
      const loser = winner === cleaned ? existing : cleaned;
      if (!winner.imageUrl && loser.imageUrl) winner.imageUrl = loser.imageUrl;
      if ((!winner.price || winner.price <= 0) && parseFloat(loser.price) > 0) {
        winner.price = loser.price;
        winner.currency = loser.currency || winner.currency;
      }
      if (!winner.officialProductUrl && loser.officialProductUrl) winner.officialProductUrl = loser.officialProductUrl;
      if (!winner.websiteUrl && loser.websiteUrl) winner.websiteUrl = loser.websiteUrl;
      if (String(loser.description || '').length > String(winner.description || '').length) {
        winner.description = loser.description;
      }
      byKey.set(key, winner);
    }
  }

  return {
    products: Array.from(byKey.values()),
    removedDuplicates,
  };
}
