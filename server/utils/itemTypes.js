/**
 * Item types shared by BOQ Flow's catalogue and Design & Build's plan lines.
 * The keys are Design & Build's furniture subtypes, so a line and a product
 * can be compared directly: a task chair line only takes task chairs.
 *
 * classifyProductItem(product) reads the product's own words (the catalogue
 * category label at the start of its description, its model name, its
 * sub-category, the words of its official page address, then the first
 * sentence of its description). classifyLineItem(text) reads a BOQ line.
 */

export const ITEM_TYPES = {
  // seating
  'task-chair': { label: 'Task chair', family: 'chair' },
  chair: { label: 'Chair', family: 'chair', generic: true },
  'dining-chair': { label: 'Dining chair', family: 'chair' },
  stool: { label: 'Stool', family: 'stool' },
  bench: { label: 'Bench', family: 'bench' },
  'auditorium-seat': { label: 'Auditorium seat', family: 'auditorium-seat' },
  armchair: { label: 'Armchair', family: 'soft' },
  sofa: { label: 'Sofa', family: 'soft' },
  'l-sofa': { label: 'Corner sofa', family: 'soft' },
  pouf: { label: 'Pouf', family: 'soft' },
  lounger: { label: 'Sun lounger', family: 'lounger' },
  booth: { label: 'Acoustic booth', family: 'booth' },
  // tables and desks
  table: { label: 'Table', family: 'table', generic: true },
  desk: { label: 'Desk', family: 'table' },
  'l-desk': { label: 'L-shaped desk', family: 'table' },
  'desk-return': { label: 'Desk return', family: 'table' },
  workstation: { label: 'Workstation', family: 'table' },
  'meeting-table': { label: 'Meeting table', family: 'table' },
  'dining-table': { label: 'Dining table', family: 'table' },
  'coffee-table': { label: 'Coffee table', family: 'table' },
  'side-table': { label: 'Side table', family: 'table' },
  'bar-table': { label: 'High table', family: 'table' },
  'console-table': { label: 'Console table', family: 'table' },
  'reception-desk': { label: 'Reception desk', family: 'table' },
  'bedside-table': { label: 'Bedside table', family: 'table' },
  // storage
  storage: { label: 'Storage', family: 'storage', generic: true },
  cabinet: { label: 'Cabinet', family: 'storage' },
  pedestal: { label: 'Pedestal', family: 'storage' },
  filing: { label: 'Filing cabinet', family: 'storage' },
  credenza: { label: 'Credenza', family: 'storage' },
  shelving: { label: 'Shelving', family: 'storage' },
  locker: { label: 'Locker', family: 'storage' },
  wardrobe: { label: 'Wardrobe', family: 'storage' },
  dresser: { label: 'Chest of drawers', family: 'storage' },
  'tv-unit': { label: 'TV unit', family: 'storage' },
  // beds
  bed: { label: 'Bed', family: 'bed', generic: true },
  'single-bed': { label: 'Single bed', family: 'bed' },
  'double-bed': { label: 'Double bed', family: 'bed' },
  'bunk-bed': { label: 'Bunk bed', family: 'bed' },
  mattress: { label: 'Mattress', family: 'mattress' },
  // around the furniture
  screen: { label: 'Screen', family: 'screen' },
  'acoustic-panel': { label: 'Acoustic panel', family: 'acoustic-panel' },
  partition: { label: 'Partition', family: 'partition' },
  'power-unit': { label: 'Power unit', family: 'power' },
  'cable-management': { label: 'Cable management', family: 'power' },
  'monitor-arm': { label: 'Monitor arm', family: 'accessory' },
  accessory: { label: 'Accessory', family: 'accessory' },
  'coat-stand': { label: 'Coat stand', family: 'coat-stand' },
  whiteboard: { label: 'Whiteboard', family: 'whiteboard' },
  lamp: { label: 'Lamp', family: 'lamp' },
  rug: { label: 'Rug', family: 'rug' },
  mirror: { label: 'Mirror', family: 'mirror' },
  plant: { label: 'Plant', family: 'plant' },
  umbrella: { label: 'Umbrella', family: 'umbrella' },
  kitchen: { label: 'Kitchen', family: 'kitchen' },
  flooring: { label: 'Flooring', family: 'flooring' },
  av: { label: 'Screen or display (AV)', family: 'av' },
  'washroom-accessory': { label: 'Washroom accessory', family: 'washroom-accessory' },
  appliance: { label: 'Appliance', family: 'appliance' },
};

// What a line of one item type may take: `exact` items are the same thing under
// another name (a side chair is a dining chair); `near` items are the closest
// alternative when the catalogue has none of the exact item, and are labelled so.
const SEARCH = {
  'task-chair': { exact: ['task-chair'], near: ['chair'] },
  chair: { exact: ['chair', 'dining-chair'], near: ['task-chair'] },
  'dining-chair': { exact: ['dining-chair', 'chair'], near: [] },
  stool: { exact: ['stool'], near: [] },
  bench: { exact: ['bench'], near: [] },
  armchair: { exact: ['armchair'], near: [] },
  sofa: { exact: ['sofa'], near: ['l-sofa'] },
  'l-sofa': { exact: ['l-sofa'], near: ['sofa'] },
  pouf: { exact: ['pouf'], near: [] },
  desk: { exact: ['desk'], near: ['l-desk', 'workstation'] },
  'l-desk': { exact: ['l-desk'], near: ['desk'] },
  workstation: { exact: ['workstation'], near: ['desk'] },
  table: { exact: ['table', 'meeting-table', 'dining-table'], near: [] },
  'meeting-table': { exact: ['meeting-table'], near: ['table', 'dining-table'] },
  'dining-table': { exact: ['dining-table'], near: ['table', 'meeting-table'] },
  'coffee-table': { exact: ['coffee-table'], near: ['side-table'] },
  'side-table': { exact: ['side-table'], near: ['coffee-table'] },
  'console-table': { exact: ['console-table'], near: ['side-table'] },
  'bedside-table': { exact: ['bedside-table'], near: ['side-table'] },
  'reception-desk': { exact: ['reception-desk'], near: [] },
  cabinet: { exact: ['cabinet', 'storage'], near: ['credenza', 'filing'] },
  storage: { exact: ['storage', 'cabinet', 'credenza'], near: ['shelving'] },
  credenza: { exact: ['credenza'], near: ['cabinet'] },
  filing: { exact: ['filing'], near: ['cabinet'] },
  shelving: { exact: ['shelving'], near: ['storage'] },
  locker: { exact: ['locker'], near: [] },
  wardrobe: { exact: ['wardrobe', 'cabinet'], near: ['storage'] },
  'tv-unit': { exact: ['tv-unit'], near: ['credenza', 'cabinet'] },
  bed: { exact: ['bed', 'double-bed', 'single-bed'], near: [] },
  'single-bed': { exact: ['single-bed'], near: ['bed'] },
  'double-bed': { exact: ['double-bed'], near: ['bed'] },
  screen: { exact: ['screen'], near: ['acoustic-panel'] },
  'acoustic-panel': { exact: ['acoustic-panel'], near: ['screen'] },
  'power-unit': { exact: ['power-unit'], near: ['cable-management'] },
  'cable-management': { exact: ['cable-management'], near: ['power-unit'] },
  plant: { exact: ['plant'], near: [] },
};

/** The catalogue item types a line of this type may be matched to. */
export function itemTypeSearch(type) {
  if (!isItemType(type)) return { exact: [], near: [] };
  return SEARCH[type] || { exact: [type], near: [] };
}

// Lines that are not loose furniture: no furniture product should be offered for them.
export const NOT_FURNITURE = new Set(['av', 'partition', 'flooring', 'kitchen', 'appliance', 'washroom-accessory']);

export const ITEM_TAGGER_VERSION = 1;

const NUM = '(?:one|two|three|four|five|six|seven|eight|ten|twelve|\\d{1,2})';

// [type, pattern, bare]. A "bare" word ("chair", "table", "desk", "bed", "cabinet")
// names the kind of thing but not which one; another field may say more.
const RULES = [
  // things that only look like furniture
  ['av', /\b(?:(?:led |lcd |oled |qled |touch |4k |uhd |hd )+(?:(?:hd |uhd |4k |smart )*(?:display|tv|television) screens?|(?:hd |uhd |4k |smart )*(?:displays?|tvs?|screens?))|interactive (?:displays?|panels?|screens?|whiteboards?)|tvs?|televisions?|digital signage|projectors?|projection screens?|video walls?)\b/],
  ['lamp', /\b(?:(?:table|floor|desk|pendant|wall|reading|task|standing|bedside) (?:lamps?|lights?)|lights? for (?:side |bedside )?tables?|led (?:under[- ]cabinet|lights?|strips?|lamps?)|lamps?|lighting|luminaires?|lampada)\b/],
  ['umbrella', /\b(?:umbrellas?|parasols?)\b/],
  ['lounger', /\b(?:sun ?loungers?|loungers?|sun ?beds?|chaise longue|daybeds?|day beds?)\b/],
  ['flooring', /\b(?:carpet tiles?|floor(?:ing)? tiles?|vinyl flooring|flooring)\b/],
  ['kitchen', /\b(?:kitchenettes?|pantry units?|modular kitchens?|kitchen units?)\b/],
  ['washroom-accessory', /\b(?:(?:liquid |foam |auto(?:matic)? |counter[- ]mounted |wall[- ]mounted |surface[- ]mounted )?soap dispensers?|hand saniti[sz]er dispensers?|(?:paper |folded |roll |hand )?towel dispensers?(?: (?:and|&) waste (?:receptacles?|bins?))?|hand dryers?|jet dryers?|airblades?|toilet (?:tissue|paper|roll) (?:dispensers?|holders?)|jumbo roll dispensers?|sanitary (?:napkin |waste )?(?:disposal (?:bins?|receptacles?|units?)|disposals?|bins?|receptacles?)|napkin disposals?(?: bins?)?|(?:handicap |disabled |accessible |stainless )?grab (?:bars?|rails?)|hinged support rails?|robe hooks?|seat[- ]?cover dispensers?|(?:baby|diaper|nappy) changing stations?)\b/],
  ['appliance', /\b(?:refrigerators?|fridges?|freezers?|chillers?|beverage coolers?|(?:filtered |drip |capsule |bean[- ]to[- ]cup |commercial )?coffee (?:machines?|makers?|brewers?)|espresso machines?|cappuccino machines?|nespresso(?: machines?)?|aguila \d+|microwaves?(?: ovens?)?|dishwashers?|glasswashers?|water (?:dispensers?|coolers?|boilers?|purifiers?)|drinking fountains?|(?:electric )?kettles?|hot water urns?|ice ?makers?|toasters?|blenders?|(?:paper |document )?shredders?|air purifiers?|vacuum cleaners?)\b/],
  ['partition', /\b(?:partition walls?|wall partition(?: systems?)?|partitioning|partition systems?|glass partitions?|demountable walls?|sound insulating partition(?: systems?)?|media walls?|mediawall|conference walls?|focus walls?)\b/],
  ['booth', /\b(?:(?:phone|telephone|work|focus|meeting|acoustic|office) (?:booths?|pods?)|booths?(?! seating)|room[- ]in[- ]room(?: systems?)?|soundproofing room[- ]in[- ]room systems?|pods?(?! of))\b/],
  ['acoustic-panel', /\b(?:acoustic (?:wall )?panels?|acoustic columns?|wall panels?|sound absorbing (?:objects?|wall systems?|panels?|ceiling)|acoustic baffles?|baffles?|acoustic tiles?)\b/],
  ['screen', /\b(?:(?:desk|desktop|privacy|acoustic|glass|fabric|freestanding|free standing|mobile|partition|table) screens?|screens?|(?:room )?dividers?|sound absorbing table systems?|sound absorbing room dividers?|modesty panels?|panel systems?|desk panels?)\b/],
  ['monitor-arm', /\b(?:monitor arms?|screen arms?|monitor (?:mounts?|stands?)|laptop stands?)\b/],
  ['cable-management', /\b(?:cable (?:trays?|baskets?|management|spines?|risers?|ducts?|channels?|chains?|troughs?)|wire (?:management|managerment|trays?|baskets?)|wires managerment|vertebra|grommets?)\b/],
  ['power-unit', /\b(?:power (?:modules?|units?|boxes?|sockets?|outlets?|strips?|access|data|& data|and data|& electrification|hubs?)|electrical accessories|accesorios el[eé]ctricos|electrification|(?:data|wire box|floor|desk) sockets?|sockets?|usb chargers?|wireless chargers?|power data socked)\b/],
  ['coat-stand', /\b(?:coat (?:stands?|racks?|hangers?|trees?)|clothes racks?|hat stands?|valet stands?)\b/],
  ['whiteboard', /\b(?:white ?boards?|white magnetic boards?|magnetic (?:white ?)?boards?|writing boards?|flip ?charts?|pin ?boards?|notice boards?|glass boards?|marker boards?)\b/],
  ['plant', /\b(?:planters?|plant pots?|plants?|moss walls?|greenery)\b/],
  ['mirror', /\bmirrors?\b/],
  ['rug', /\b(?:rugs?|area carpets?)\b/],
  ['accessory', /\b(?:accessor(?:y|ies)|cpu (?:holders?|stands?)|keyboard trays?|foot ?rests?|pen trays?|paper trays?|desk organi[sz]ers?|table accessories|trolleys?|cushions?|seat cushions?|cam locks?|locks?|handles?|waste bins?|bins?|trays?|hooks?|headboards?|pillows?|bedding|profiles?|brackets?|connectors?|clips?|carts?|table tennis|ping pong|foosball)\b/],

  // beds
  ['mattress', /\b(?:mattress(?:es)?|pillow ?top)\b/],
  ['bunk-bed', /\b(?:bunk ?beds?|double[- ]deck(?: beds?)?)\b/],
  ['single-bed', /\b(?:single (?:beds?|size)|twin (?:beds?|size))\b/],
  ['double-bed', /\b(?:double (?:beds?|size)|queen (?:beds?|size)|king (?:beds?|size)|super king)\b/],
  ['bed', /\b(?:beds?|bed frames?|bed bases?|divan beds?)\b/, true],

  // soft seating
  ['l-sofa', /\b(?:l[- ]?shaped? sofas?|corner sofas?|sectional(?: sofas?)?|chaise sofas?|corner (?:units?|modules?) sofas?|corner (?:seating )?systems?)\b/],
  ['sofa', new RegExp(`\\b(?:sofa beds?|${NUM}(?:\\.5)?[- ]?(?:seater|seat) (?:sofas?|lounges?|settees?)|(?:una|dos|tres|doble|triple) plazas?|high[- ]back sofas?|lounge sofas?|modular sofas?|love ?seats?)\\b`)],
  ['sofa', /\b(?:sofas?|settees?|couch(?:es)?|divani?|canap[eé]s?|kanepe|sof[aá]s?)\b/, true],
  ['pouf', /\b(?:poufs?|pouffes?|puffs?|ottomans?|foot ?stools?|bean ?bags?|custom fabric seats?)\b/],
  ['armchair', new RegExp(`\\b(?:arm ?chairs?|lounge (?:chairs?|seats?|armchairs?)|easy chairs?|club chairs?|tub chairs?|wing ?(?:back )?chairs?|accent chairs?|bergere|berjer|fauteuils?|poltron(?:a|e|cina|cine)|sill[oó]n(?:es)?|butacas?|(?:1|one|single)[- ]?seater|single sofas?)\\b`)],
  ['armchair', /\b(?:lounges?(?! (?:tables?|sofas?|areas?|benches?|seating|furniture|systems?|stools?|spaces?|chairs?|seats?|armchairs?)))\b/, true],

  // chairs, stools, benches
  ['auditorium-seat', /\b(?:auditorium(?: seats?| seating| chairs?)?|theat(?:er|re) (?:seats?|seating|chairs?)|cinema seats?|tip[- ]up seats?|lecture hall seating)\b/],
  ['stool', /\b(?:(?:bar|counter|high|kitchen|swivel|perch|low|work|draughtsman|drafting) stools?|stools?|barstools?|taburetes?|sgabell[io]|tabure|high chairs?)\b/],
  ['bench', /\b(?:benches|bench(?! (?:desks?|workstations?|systems?|desking))|banquettes?|booth seating|beam seating|public seating|airport seating|waiting seating|bancos?)\b/],
  ['task-chair', /\b(?:(?:task|office|swivel|operator|operative|ergonomic|mesh|executive|manager(?:ial)?|secretary|staff|supervisor|work|desk|computer|gaming|drafting) (?:(?:high|mid|medium|low)[- ]?back )?chairs?|office swivel|swivel office|executive\/managerial chairs?|sillas? de oficina|sillas? operativas?)\b/],
  ['dining-chair', /\b(?:(?:dinn?ing|dinn?ing room|caf[eé]|restaurant|bistro|kitchen) (?:chairs?|armchairs?))\b/],
  ['chair', /\b(?:multi[- ]?purpose chairs?|visitor chairs?|guest chairs?|side chairs?|conference chairs?|meeting chairs?|stack(?:ing|able) (?:chairs?|armchairs?)|cantilever chairs?|training chairs?|lecture chairs?|school chairs?|student chairs?|classroom chairs?|folding chairs?|waiting chairs?|reception chairs?|polypropylene chairs?|plastic chairs?|outdoor chairs?|visitors?)\b/],
  ['chair', /\b(?:chairs?|sillas?|sedi[ae]|siege|si[eè]ges?|sandalye|office seating)\b/, true],

  // desks and tables
  ['bedside-table', /\b(?:bedside (?:tables?|cabinets?|units?|lockers?)|bed side (?:tables?|cabinets?|units?)|side tables? for beds?|night ?stands?|night (?:tables?|cabinets?))\b/],
  ['l-desk', /\b(?:l[- ]?shaped?(?: (?!reception)[a-z]+){0,2} (?:desks?|workstations?|tables?)|l ?shaped? (?:single|1) (?:person|pax|user)|corner desks?|desks? with (?:a )?(?:side |service )?return|(?:executive )?desks? (?:and|\+|&) (?:side )?returns?|mesas? con ala|ala auxiliar)\b/],
  ['desk-return', /\b(?:(?:side|desk|executive) returns?(?!\s*(?:storage\s*)?(?:credenzas?|cabinets?|sideboards?))|returns?(?= (?:units?|tables?|desks?))|return tables?|desk extensions?|extension (?:tables?|units?))\b/],
  ['reception-desk', /\b(?:reception (?:desks?|counters?|units?)|counters?(?! (?:stools?|tables?|chairs?|tops?))|front desks?|information desks?)\b/],
  ['workstation', new RegExp(`\\b(?:workstations?|work stations?|bench (?:desks?|workstations?|systems?|desking)|benching|desking systems?|desk systems?|clusters?(?: of ${NUM})?|cubicles?|call cent(?:er|re)(?: workstations?)?|face to face|back to back|pods? of ${NUM}|mesas? bench|${NUM}[- ](?:person|people|pax|user|way) (?:desks?|workstations?|clusters?|bench(?:es)?|face to face))\\b`)],
  ['meeting-table', /\b(?:(?:meeting|conference|boardroom|board room|training|seminar|classroom|learning|folding|collaborative|huddle|team) tables?|conference furniture|boardroom|mesas? (?:de )?juntas|juntas)\b/],
  ['dining-table', /\b(?:(?:dinn?ing|caf[eé]|bistro|restaurant|canteen|cafeteria|picnic|kitchen) tables?)\b/],
  ['coffee-table', /\b(?:(?:coffee|center|centre|cocktail|low|lounge|tea) tables?|sehpa)\b/],
  ['side-table', /\b(?:(?:side|end|occasional|lamp|accent|nesting|casual) tables?|mesas? auxiliar(?:es)?)\b/],
  ['bar-table', /\b(?:(?:bar|high|standing|poseur|counter|bar[- ]height|stand[- ]up) tables?|high desks?)\b/],
  ['console-table', /\b(?:console(?: tables?)?)\b/],
  ['desk', /\b(?:(?:workstation|writing|study|computer|office|executive|manager|student|school|height[- ]adjustable|sit[- ]stand|single|work|secretary|presentation|training) desks?|study tables?|writing tables?|work tables?|student tables?|manager tables?|computer tables?|executive tables?|height[- ]adjustable tables?)\b/],
  ['desk', /\b(?:desks?|escritorios?|scrivanie?)\b/, true],
  ['table', /\b(?:tables?|mesas?|masa(?:lar)?|tavol[io]|table-seat combinations?|surfaces)\b/, true],

  // storage
  ['pedestal', /\b(?:(?:mobile|under[- ]?desk|desk|fixed|movable) (?:pedestals?|pedastals?|(?:[234][- ]?)?drawers?)|pedastals?|pedestals?(?! (?:bases?|tables?|legs?|foot|feet))|caddy|caddies|cajoneras?|drawer units?|mobile drawers?)\b/],
  ['filing', /\b(?:(?:lateral )?fil(?:ing|ling)(?: cabinets?)?|file cabinets?|lateral files?|systemfile|files? drawers?)\b/],
  ['locker', /\b(?:lockers?|taquillas?)\b/],
  ['wardrobe', /\b(?:wardrobes?|armoires?|closets?|cloakrooms?|armarios? ropero|cupboards? with mirrors?|personal cupboards?)\b/],
  ['dresser', /\b(?:chests? of drawers|dressers?|drawer chests?|commodes?|dressing (?:tables?|units?))\b/],
  ['tv-unit', /\b(?:tv (?:units?|stands?|tables?|cabinets?|consoles?)|media (?:units?|stands?|tables?|consoles?|cabinets?))\b/],
  ['credenza', /\b(?:credenzas?|sideboards?|buffets?|side units?)\b/],
  ['shelving', /\b(?:shelving|shelves|shelf(?: units?)?|book ?cases?|book ?shelf|book ?shelves|bookcase|estanter[ií]as?|display units?|open storage|racks?)\b/],
  ['cabinet', /\b(?:(?:storage|tall|low|high|metal|steel|wooden|filing|office) (?:cabinets?|cupboards?|units?)|storage walls?|tall units?|low units?)\b/],
  ['cabinet', /\b(?:cabinets?|cupboards?|cupords?|armarios?|dolap)\b/, true],
  ['storage', /\b(?:storage|almacenaje|casegoods)\b/, true],
];

// What a bare word may be refined into by another field.
const REFINES = {
  chair: ['task-chair', 'chair', 'dining-chair', 'armchair', 'stool', 'auditorium-seat'],
  table: ['desk', 'l-desk', 'desk-return', 'workstation', 'meeting-table', 'dining-table', 'coffee-table', 'side-table', 'bar-table', 'console-table', 'reception-desk', 'bedside-table'],
  desk: ['desk', 'l-desk', 'desk-return', 'workstation', 'reception-desk'],
  bed: ['single-bed', 'double-bed', 'bunk-bed'],
  sofa: ['sofa', 'l-sofa'],
  armchair: ['armchair', 'sofa', 'l-sofa'],
  cabinet: ['cabinet', 'pedestal', 'filing', 'credenza', 'shelving', 'locker', 'wardrobe', 'dresser', 'tv-unit', 'bedside-table'],
  storage: ['cabinet', 'pedestal', 'filing', 'credenza', 'shelving', 'locker', 'wardrobe', 'dresser', 'tv-unit'],
};

const ARCHITONIC_LEAD = /^([A-Z][A-Za-z&/,\- ]{2,48})\.\s/;

export function normItemText(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/&amp;/g, '&')
    .replace(/#\d+/g, ' ')
    .replace(/[_|]+/g, ' ')
    .replace(/[–—]/g, '-')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Every item mention in a piece of text, overlaps resolved in favour of the longer one. */
export function itemMentions(text) {
  const t = normItemText(text);
  if (!t) return [];
  const found = [];
  RULES.forEach(([type, re, bare], order) => {
    const g = new RegExp(re.source, 'g');
    let m;
    while ((m = g.exec(t))) {
      if (m[0].length === 0) { g.lastIndex++; continue; }
      found.push({ type, bare: Boolean(bare), at: m.index, end: m.index + m[0].length, word: m[0], order });
    }
  });
  found.sort((a, b) => a.at - b.at || (b.end - b.at) - (a.end - a.at) || a.order - b.order);
  const kept = [];
  for (const f of found) {
    const clash = kept.findIndex((k) => f.at < k.end && k.at < f.end);
    if (clash < 0) { kept.push(f); continue; }
    const k = kept[clash];
    if ((f.end - f.at) > (k.end - k.at)) kept[clash] = f;
  }
  return kept.sort((a, b) => a.at - b.at);
}

const CLAUSE = /\s(?:with|w\/|c\/w|complete with|including|incl\.?|comes with|plus|and|&|\+|for)\s|[,;(]/;

/**
 * The item a short name is about. In "Workstation Modesty Panel" or "Meeting table"
 * the last noun is the head; words after "with", "and", "&" are extras, so the first
 * stretch of text that names an item decides. A bare last word ("Wardrobe Cabinet")
 * takes the more exact word before it.
 */
export function detectItemType(text, { first = false } = {}) {
  const t = normItemText(text);
  if (!t) return null;
  const mentions = itemMentions(t);
  if (mentions.length === 0) return null;
  let pick;
  if (first) {
    pick = mentions[0];
  } else {
    const cuts = [];
    const re = new RegExp(CLAUSE.source, 'g');
    let m;
    while ((m = re.exec(t))) cuts.push(m.index);
    cuts.push(t.length);
    let from = 0;
    let segment = [];
    for (const cut of cuts) {
      segment = mentions.filter((x) => x.at >= from && x.end <= cut + 1);
      if (segment.length) break;
      from = cut;
    }
    if (!segment.length) segment = mentions;
    pick = segment[segment.length - 1];
    if (pick.bare) {
      const allowed = REFINES[pick.type] || [];
      const exact = [...segment].reverse().find((x) => !x.bare && allowed.includes(x.type));
      if (exact) pick = exact;
    }
  }
  return { type: pick.type, bare: pick.bare, at: pick.at, word: pick.word };
}

/** Words of a product page address: /en/p/arper-cila-go-stool-20002312/ → "arper cila go stool". */
export function urlWords(url) {
  let path = '';
  try { path = new URL(String(url)).pathname; } catch { return ''; }
  return decodeURIComponent(path)
    .replace(/\.(html?|php|aspx?)$/i, '')
    .split(/[/\-_.]+/)
    .filter((w) => w && !/^\d+$/.test(w) && !/^(en|es|fr|it|de|us|me|p|products?|productos|product-details|view|catalog|catalogue|shop|collections?)$/i.test(w))
    .join(' ');
}

export function descriptionLead(description) {
  const m = String(description || '').trim().match(ARCHITONIC_LEAD);
  return m ? m[1] : '';
}

function firstSentence(description, lead) {
  let s = String(description || '').trim();
  if (lead) s = s.slice(lead.length + 1).trim();
  const cut = s.search(/[.;:](\s|$)/);
  return (cut > 0 ? s.slice(0, cut) : s).slice(0, 200);
}

const NUM_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, ten: 10, twelve: 12, single: 1, double: 2, doble: 2, dos: 2, tres: 3, una: 1, triple: 3 };
const toNum = (w) => (NUM_WORDS[w] ?? Number(w));

/** How many people the item seats or serves: "2.5-seater", "for 8 persons", "cluster of 4". */
export function detectSeats(text) {
  const t = normItemText(text);
  const pats = [
    new RegExp(`\\b(${NUM}(?:\\.5)?)[- ]?seat(?:er|s)?\\b`),
    new RegExp(`\\b(${NUM})[- ]?(?:persons?|people|pax|users?|man|places?)\\b`),
    new RegExp(`\\bcluster of (${NUM})\\b`),
    new RegExp(`\\bfor (${NUM})(?: persons?| people| pax| users?)?\\b`),
    new RegExp(`\\b(${NUM})x users?\\b`),
    /\b(una|dos|tres|doble|triple) plazas?\b/,
    /\b(single|double|triple|two|three) (?:sofas?|seat(?:er)?s?)\b/,
    new RegExp(`\\b(${NUM}) ?pax\\b`),
  ];
  for (const re of pats) {
    const m = t.match(re);
    if (m) {
      const n = toNum(m[1]);
      if (Number.isFinite(n) && n > 0 && n <= 40) return n;
    }
  }
  return null;
}

/** The top's shape: round, oval, square, rectangular, boat, curved. A base's shape is not the item's. */
export function detectShape(text) {
  const t = normItemText(text);
  const notBase = '(?![- ](?:base|leg|legs|tube|tubes|column|foot|feet|pedestal|frame|stem|section|profile))';
  if (new RegExp(`\\b(?:round(?:ed)?|circular|circle|disc)\\b${notBase}`).test(t)) return 'round';
  if (/(?:\b(?:diameter|dia\.?)\s*\d+|ø\s*\d+)/i.test(t)) return 'round';
  if (new RegExp(`\\b(?:oval|elliptical|ellipse)\\b${notBase}`).test(t)) return 'oval';
  if (/\b(?:boat[- ]shaped?|barrel[- ]shaped?|boat)\b/.test(t)) return 'boat';
  if (/\b(?:curved|semi[- ]circular|crescent|arc)\b/.test(t)) return 'curved';
  if (new RegExp(`\\bsquare\\b${notBase}`).test(t)) return 'square';
  if (/\brectangular\b/.test(t)) return 'rectangular';
  if (/\bl[- ]?shaped?\b/.test(t)) return 'l';
  return null;
}

// Broad groups: a model name may correct the catalogue's category within one group.
const GROUP = {};
for (const t of ['task-chair', 'chair', 'dining-chair', 'stool', 'bench', 'armchair', 'sofa', 'l-sofa', 'pouf', 'auditorium-seat', 'lounger']) GROUP[t] = 'seating';
for (const t of REFINES.table.concat('table')) GROUP[t] = 'table';
for (const t of REFINES.storage.concat('storage', 'cabinet')) GROUP[t] = 'storage';
for (const t of ['bed', 'single-bed', 'double-bed', 'bunk-bed']) GROUP[t] = 'bed';
const groupOf = (type) => GROUP[type] || type;

const TASK_HINTS = /\b(?:synchro|tilt(?:ing)? mechanism|knee[- ]tilt|multi[- ]?position|gas lift|lumbar|headrest|neck ?rest|ergonomic(?:ally)?|mesh back(?:rest)?|operator|task)\b/;
const NOT_TASK = /\b(?:stack|stacking|stackable|conference|visitor|meeting|cantilever|sled|4[- ]legs?|four[- ]legs?|training|lecture|school|dining|lounge)\b/;
const TABLE_HINTS = [
  [/\b(?:private office|casegoods|height[- ]adjustable|sit[- ]stand|operative|operativ[ao]|executive|direccional|directional|direction|desks? and workstations)\b/, 'desk'],
  [/\b(?:classroom|training|learning|seminar|education)\b/, 'meeting-table'],
  [/\b(?:juntas|meeting|conference|boardroom)\b/, 'meeting-table'],
  [/\b(?:occasional|casual|auxiliar)\b/, 'side-table'],
  [/\b(?:caf[eé]|bistro|dining|restaurant|canteen)\b/, 'dining-table'],
];
const NOT_FOUND = /\b(?:unverified catalog(?:ue)? entry|no product details for|could not be found on (?:the )?official|no official .{0,40} product page was found)\b/i;

/**
 * A catalogue product's item type, from its own words: the category label that
 * opens its description, its model name, its sub-category, its page address,
 * then the first sentence of its description. A bare "chair" or "table" is
 * refined by a later field that says which one ("Executive Chairs" → task chair).
 */
export function classifyProductItem(p = {}) {
  const none = { itemType: null, shape: null, seats: null, field: null };
  if (NOT_FOUND.test(String(p.description || ''))) return { ...none, field: 'not-found' };
  const lead = descriptionLead(p.description);
  const body = firstSentence(p.description, lead);
  const fields = [
    ['lead', lead],
    ['model', p.model],
    ['sub', p.sub_category ?? p.subCategory],
    ['url', urlWords(p.official_url ?? p.officialProductUrl ?? p.productUrl ?? p.url)],
    ['body', body, true],
  ];
  const hits = [];
  for (const [field, text, first] of fields) {
    const hit = detectItemType(text, { first });
    if (hit) hits.push({ field, ...hit });
  }
  if (hits.length === 0) {
    const fam = detectItemType([p.family, p.main_category ?? p.mainCategory].filter(Boolean).join(' . '));
    if (fam) hits.push({ field: 'family', ...fam });
  }
  if (hits.length === 0) return none;
  let pick = hits[0];
  // the model name corrects the catalogue's category within one group ("Rego Lounge Pouf" under Armchairs)
  const model = hits.find((h) => h.field === 'model');
  if (pick.field === 'lead' && model && model.type !== pick.type && groupOf(model.type) === groupOf(pick.type)) {
    // an exact model word wins; a bare one only when it names another kind ("Noda Sofa" under Armchairs)
    if (!model.bare || !(REFINES[model.type] || []).includes(pick.type)) pick = model;
  }
  // a bare category the model name and the sub-category both contradict ("Laptop cushion" under Contract tables)
  const sub = hits.find((h) => h.field === 'sub');
  if (pick.field === 'lead' && pick.bare && model && sub && !model.bare && model.type === sub.type && groupOf(model.type) !== groupOf(pick.type)) pick = model;
  if (pick.bare) {
    let allowed = REFINES[pick.type] || [];
    // the catalogue's "Chairs" is not its "Armchairs"
    if (pick.field === 'lead' && pick.type === 'chair') allowed = allowed.filter((t) => t !== 'armchair');
    const refined = hits.find((h) => h !== pick && !h.bare && allowed.includes(h.type))
      || hits.find((h) => h !== pick && h.bare && h.type !== pick.type && allowed.includes(h.type));
    if (refined) pick = refined;
  }
  const STRONG = ['booth', 'partition', 'lamp', 'av', 'kitchen', 'whiteboard'];
  const bodyHit = hits.find((h) => h.field === 'body');
  if (pick.bare && bodyHit && !bodyHit.bare && STRONG.includes(bodyHit.type)) pick = bodyHit;
  let itemType = pick.type;
  const words = normItemText([lead, p.model, p.sub_category ?? p.subCategory, p.family, body].filter(Boolean).join(' . '));
  if (pick.bare && itemType === 'chair' && TASK_HINTS.test(words) && !NOT_TASK.test(words)) itemType = 'task-chair';
  if (itemType === 'bed') itemType = bedBySize([p.model, body].filter(Boolean).join(' ')) || itemType;
  if (pick.bare && itemType === 'table') {
    const hint = TABLE_HINTS.find(([re]) => re.test(words));
    if (hint) itemType = hint[1];
  }
  const name = normItemText(p.model);
  const seats = detectSeats([lead, p.model, p.sub_category ?? p.subCategory, body].filter(Boolean).join(' . '));
  let shape = detectShape([p.model, body].filter(Boolean).join(' . '));
  // several people at one desk is a workstation
  if (['desk', 'l-desk'].includes(itemType) && (/\b(?:clusters?|face to face|back to back)\b/.test(name) || (seats && seats >= 2 && /\b(?:pax|persons?|people|users?)\b/.test(name)))) {
    if (itemType === 'l-desk') shape = 'l';
    itemType = 'workstation';
  }
  return { itemType, shape, seats, field: pick.field };
}

const LEADING_VERBS = /^(?:(?:supply|provide|provision|furnish|deliver|install|installation|fix|fixing|assemble|of|and|&|,|\s)+)\b/;

/** A BOQ line's item type: the head of the line decides; "with ..." extras do not. */
export function classifyLineItem(text) {
  const t = normItemText(text).replace(LEADING_VERBS, '');
  if (!t) return { itemType: null, shape: null, seats: null };
  const cut = t.search(CLAUSE);
  const head = cut > 0 ? t.slice(0, cut) : t;
  let hit = detectItemType(t);
  if (hit && hit.bare) {
    const allowed = REFINES[hit.type] || [];
    // Only refine a bare head noun using words in the primary head clause (never from "with shelves" or "with mattress"!)
    const better = itemMentions(head).find((m) => !m.bare && allowed.includes(m.type));
    if (better) hit = { ...better };
  }
  if (hit && ['desk', 'table', 'workstation'].includes(hit.type) && /\b(?:side |desk |l[- ])?returns?\b(?! air)/.test(t)) {
    hit = { type: 'l-desk', bare: false };
  }
  if (hit && hit.type === 'cabinet' && /\bmirrors?\b/.test(t)) {
    hit = { type: 'wardrobe', bare: false };
  }
  let itemType = hit ? hit.type : null;
  if (itemType === 'bed') itemType = bedBySize(t) || itemType;
  return { itemType, shape: detectShape(head) || detectShape(t), seats: detectSeats(t) };
}

/** A bare "bed" with a mattress size: 90x200 is a single bed, 160x200 a double. */
function bedBySize(text) {
  const m = normItemText(text).match(/\b(\d{2,4})\s*[x×*]\s*(?:19|20)\d{1,2}\b/);
  if (!m) return null;
  const w = Number(m[1]);
  const cm = w < 300 ? w : w / 10;
  if (cm >= 75 && cm <= 125) return 'single-bed';
  if (cm >= 130 && cm <= 220) return 'double-bed';
  return null;
}

export const itemTypeLabel = (type) => ITEM_TYPES[type]?.label || '';
export function isItemType(type) { return typeof type === 'string' && Object.prototype.hasOwnProperty.call(ITEM_TYPES, type); }
