/**
 * ┌─────────────────────────────────────────────────────────────────────────┐
 * │  Furnishing Material Category & Brand Sequence Priority Strategy         │
 * └─────────────────────────────────────────────────────────────────────────┘
 * Provides intelligent categorization and prioritized partner matching when
 * no explicit contract manufacturer is specified in the schedule.
 */

import { findSemanticMatches } from '../embeddingService.js';
import { isBedSpecHeadline, isBedroomFurnitureHeadline, isSteelStorageSpec } from './specArchetypes.js';

export const VE_CATEGORY_CONFIG = {
    auditoriumAndTheater: {
        id: 'auditoriumAndTheater',
        label: 'Auditorium & Theater Seating',
        priorityBrands: ['TMA', 'LEADCOM', 'Figueras', 'Ferco Seating', 'Quinette Gallay', 'Ezcaray Seating', 'Ares Line', 'Cinearredo', 'Lamm', 'Destro'],
        keywords: [
            'theatre seats', 'theater seats', 'theatre chair', 'theater chair', 'theatre', 'theater',
            'auditorium chair', 'auditorium seating', 'auditorium', 'cinema chair', 'cinema seating', 'cinema',
            'tip-up', 'tip up', 'tip-up seat', 'foldable auditorium', 'lecture hall chair', 'acoustic auditorium',
            'gravity', 'row numbering', 'wooden armrest', 'wooden panel', 'acoustic seat', 'stadium seat',
            'grandstand', 'spectator seating'
        ]
    },
    classroomAndStackable: {
        id: 'classroomAndStackable',
        label: 'Classroom & Multi-Purpose Stackable Seating',
        priorityBrands: ['Sedus Stoll', 'Pedrali', 'Arper', 'NARBUTAS', 'Nurus', 'Andreu World', 'Sokoa', 'Magis', 'Plank', 'Actiu', 'B&T Design'],
        keywords: [
            'student chair', 'classroom chair', 'stackable chair', 'stackable', 'multi-purpose chair',
            'multipurpose chair', 'polypropylene chair', 'polypropylene seat', 'polished chrome metal frame',
            'floor glides', 'light weight and stackable', 'training chair', 'school chair', 'nesting chair'
        ]
    },
    foldingAndPortableSeating: {
        id: 'foldingAndPortableSeating',
        label: 'Folding & Portable Chairs / Stools',
        priorityBrands: ['Ottimo Furniture', 'Pedrali', 'Sokoa', 'Amara', 'B&T Design'],
        keywords: [
            'folding chair', 'foldable chair', 'round chair ( foldable)', 'round foldable chair',
            'folding stool', 'foldable stool', 'x-shape legs', 'x-shape', 'x shape', 'handle to carry',
            'portable chair', 'portable stool', 'folding seat', 'compact stool', 'telescopic stool',
            'fahmy furniture', 'kr furniture', 'al jassar'
        ]
    },
    desking: {
        id: 'desking',
        label: 'Desking & Tables',
        priorityBrands: ['Narbutas', 'Ottimo', 'Ismobil', 'LAS Mobili', 'M&W', 'Actiu', 'Fantoni', 'Nurus', 'FREZZA', 'Ofifran'],
        keywords: [
            'desk', 'workstation', 'table', 'meeting', 'conference', 'reception', 'counter',
            'executive desk', 'folding desk', 'bench table', 'managerial desk', 'l-shape', 'l shape',
            'work top', 'training table', 'flip top', 'height adjustable'
        ]
    },
    taskSeating: {
        id: 'taskSeating',
        label: 'Task & Office Seating',
        priorityBrands: ['Narbutas', 'Sedus', 'Sokoa', 'RIM', 'Interstuhl', 'Dauphin', 'SitLand', 'Nurus', 'Ottimo Furniture'],
        keywords: [
            'task chair', 'operator chair', 'executive chair', 'mesh chair', 'visitor chair',
            'cantilever', 'medium back', 'high back', 'low back', 'conference chair', 'swivel chair',
            'drafting chair', 'ergonomic chair', 'office chair', 'staff chair', 'racer'
        ]
    },
    softSeating: {
        id: 'softSeating',
        label: 'Soft & Lounge Seating',
        priorityBrands: ['B&T Design', 'Pedrali', 'Marelli', 'Tacchini', 'Arper', 'Sancal', 'Kastel', 'True Design', 'AMARA', 'Divani', 'FREZZA', 'NARBUTAS'],
        keywords: [
            'sofa', 'single seater', 'two seater', 'three seater', 'lounge', 'armchair',
            'ottoman', 'pouf', 'pouffe', 'puff', 'modular sofa', 'booth', 'acoustic sofa', 'couch',
            'breakout', 'reception sofa', 'roma', 'terminal'
        ]
    },
    outdoorSeating: {
        id: 'outdoorSeating',
        label: 'Outdoor & Landscape Seating',
        priorityBrands: ['Pedrali', 'B&T Design', 'Emu', 'Vondom', 'Kettal', 'Scab Design', 'Dedon', 'Slide Design', 'Escofet'],
        keywords: [
            'outdoor chair', 'outdoor table', 'patio chair', 'terrace seating', 'garden chair',
            'polyethylene outdoor', 'weather resistant', 'outdoor bench', 'exterior seating'
        ]
    },
    // Alias reference kept so existing callers referencing auditoriumAndTheatre resolve identically
    benchesAndPublicSeating: {
        id: 'benchesAndPublicSeating',
        label: 'Benches & Public Seating',
        priorityBrands: ['Sellex', 'Kastel', 'Arconas', 'Segis', 'Profim', 'Diemme', 'Pedrali', 'Vondom', 'Slide Design', 'Arper', 'B&T Design', 'NARBUTAS', 'Nurus', 'Sedus Stoll', 'AMARA', 'Divani', 'Ottimo Furniture'],
        keywords: [
            'bench', 'benches', 'modular bench', 'indoor bench', 'polyethylene bench',
            'public seating', 'beam seating', 'banquette', 'lobby bench', 'waiting bench'
        ]
    },
    customLandscapeAndTerrazzo: {
        id: 'customLandscapeAndTerrazzo',
        label: 'Custom Landscape, Terrazzo & Precast Seating',
        priorityBrands: ['ATTF (Automatic Terrazzo Tiles Factory)', 'Assarain Concrete Products', 'Escofet', 'Vondom', 'FitOut V2 (Custom Joinery)'],
        keywords: [
            'terrazzo', 'terazzo', 'precast concrete', 'cast concrete', 'concrete outdoor bench',
            'capsule shapes seating', 'capsule shape seat', 'monolithic bench', 'landscape seating',
            'outdoor terrazzo', 'arcade bench', 'street furniture', 'concrete frame & legs',
            'automatic terrazzo tiles factory', 'attf', 'assarain'
        ]
    },
    tables: {
        id: 'tables',
        label: 'Meeting & Coffee Tables',
        priorityBrands: ['B&T Design', 'Pedrali', 'Ottimo Furniture', 'NARBUTAS', 'Nurus', 'Arper', 'FREZZA', 'Sedus Stoll', 'LAS'],
        keywords: [
            'coffee table', 'side table', 'center table', 'meeting table', 'conference table', 'boardroom table', 'low table'
        ]
    },
    storage: {
        id: 'storage',
        label: 'Storage & Cabinetry',
        priorityBrands: ['NARBUTAS', 'HADID', 'Danube Home', 'Home Centre', 'Nurus', 'Ottimo Furniture', 'M&W', 'LAS', 'Ofifran', 'FREZZA'],
        keywords: [
            'high cabinet', 'low cabinet', 'credenza', 'pedestal', 'storage', 'filing',
            'bookcase', 'wardrobe', 'sideboard', 'cupboard', 'drawers', 'tambour'
        ]
    },
    heavyDutyAndMobileFiling: {
        id: 'heavyDutyAndMobileFiling',
        label: 'Steel & Mobile Filing Systems',
        priorityBrands: ['M&W', 'Ottimo Furniture', 'NARBUTAS', 'FREZZA', 'Nurus', 'LAS', 'Ofifran'],
        keywords: [
            'mobile filing', 'mechanical mobile filing', 'mobile shelving', 'compactor',
            'high density filing', 'high-density shelving', 'filing racks', 'filing rack',
            'archive shelving', 'steel shelving', 'steel filing', 'box file', 'arch file'
        ]
    },
    fitoutArchitectural: {
        id: 'fitoutArchitectural',
        label: 'Architectural Fitout',
        priorityBrands: ['FitOut V2'],
        keywords: [
            'carpet tile', 'carpet flooring', 'porcelain tile', 'ceramic tile', 'tile flooring',
            'vinyl flooring', 'marble flooring', 'gypsum ceiling', 'false ceiling', 'mineral fiber ceiling',
            'acoustic ceiling', 'partition wall', 'drywall partition', 'glass partition', 'wall cladding',
            'skirting', 'swing door', 'sliding door', 'pantry cabinet', 'pantry sink',
            'electric curtain', 'motorized curtain', 'window curtain', 'roller blind', 'blackout blind',
            'sunscreen blind', 'venetian blind', 'vertical blind', 'window blind', 'drapery'
        ]
    },
    commercialAccessories: {
        id: 'commercialAccessories',
        label: 'Commercial Contract Accessories',
        priorityBrands: ['IKEA', 'Home Centre', 'B&T Design', 'NARBUTAS', 'Ottimo Furniture', 'M&W'],
        keywords: [
            'planter', 'acoustic pod', 'architectural screen', 'partition', 'lighting',
            'coat stand', 'waste bin', 'contract accessories', 'coffee table', 'side table',
            'center table', 'power rail', 'modesty panel', 'round center table'
        ]
    },
    cinemaSeating: {
        id: 'cinemaSeating',
        label: 'Cinema Seating',
        priorityBrands: ['Ferco Seating', 'LEADCOM', 'Camatic', 'Figueras', 'Skeie'],
        keywords: [
            'cinema chair', 'cinema seating', 'cinema seat', 'cinema seats',
            'movie theater', 'multiplex seating'
        ]
    },
    diningSeating: {
        id: 'diningSeating',
        label: 'Dining & Restaurant Seating',
        priorityBrands: ['NARBUTAS', 'B&T Design', 'Pedrali', 'Andreu World', 'TON', 'Billiani', 'Et al. (Metalmobil)', 'Very Wood', 'Gaber'],
        keywords: [
            'dining chair', 'dining seating', 'restaurant chair', 'restaurant seating',
            'bistro chair', 'bistro seating', 'cafe chair', 'banquette seating', 'bar stool', 'pantry stool'
        ]
    },
    urbanOutdoor: {
        id: 'urbanOutdoor',
        label: 'Urban Outdoor & Public Realm',
        priorityBrands: ['mmcité', 'Escofet', 'Santa & Cole', 'Metalco', 'Benito Urban', 'Vondom', 'Pedrali'],
        keywords: [
            'urban furniture', 'park bench', 'street bench', 'urban bench',
            'bollard', 'litter bin', 'bus shelter', 'public realm'
        ]
    },
    steelStorage: {
        id: 'steelStorage',
        label: 'Steel Lockers, Cupboards & Filing',
        priorityBrands: ['HADID', 'Danube Home', 'Home Centre', 'NARBUTAS', 'Ottimo Furniture', 'Nurus', 'LAS', 'Ofifran', 'FREZZA'],
        keywords: [
            'locker', 'steel locker', 'metal locker', 'tier locker', 'staff locker', 'steel cupboard',
            'metal cupboard', 'steel cabinet', 'metal cabinet', 'steel filing cabinet', 'metal filing cabinet',
            'steel wardrobe', 'almirah', 'steel shelving', 'slotted angle rack', 'cold rolled steel', 'powder coated steel'
        ]
    },
    bedsAndAccommodation: {
        id: 'bedsAndAccommodation',
        label: 'Beds, Mattresses & Bedroom Furniture',
        // Raha Oman (and Cloud Nine by Raha) first for mattresses, beds & bedding;
        // HADID Oman for steel / staff-accommodation / bunk beds; Danube Home & Home Centre Oman for bedroom casegoods
        priorityBrands: ['HADID', 'Danube Home', 'Raha', 'Home Centre', 'Cloud Nine by Raha'],
        keywords: [
            'bunk bed', 'double deck bed', 'single bed', 'steel bed', 'metal bed', 'hostel bed',
            'dormitory bed', 'labour camp bed', 'staff accommodation bed', 'bed frame', 'hospital bed',
            'double bed', 'queen bed', 'king bed', 'twin bed', 'mattress', 'bedside table', 'night stand',
            'nightstand', 'dresser', 'dressing table', 'chest of drawers', 'bedding', 'pillow', 'comforter', 'bed linen'
        ]
    },
    washroomAccessories: {
        id: 'washroomAccessories',
        label: 'Washroom & Sanitary Accessories',
        priorityBrands: ['Bobrick', 'Mediclinics', 'Franke', 'Dolphin Solutions', 'Dyson', 'Bradley'],
        keywords: [
            'soap dispenser', 'liquid soap dispenser', 'foam soap dispenser', 'hand sanitizer dispenser',
            'paper towel dispenser', 'towel dispenser', 'hand dryer', 'jet dryer', 'airblade',
            'toilet tissue dispenser', 'toilet roll holder', 'toilet paper dispenser', 'jumbo roll dispenser',
            'sanitary napkin disposal', 'sanitary bin', 'grab bar', 'handicap grab rail', 'robe hook',
            'seat cover dispenser', 'baby changing station', 'bobrick', 'bubrick', 'mediclinics'
        ]
    },
    commercialAppliances: {
        id: 'commercialAppliances',
        label: 'Pantry & Commercial Appliances',
        priorityBrands: ['Bosch', 'LG', 'Nespresso', 'Bunn', 'Breville', 'Franke', 'Samsung', 'Fellowes', 'Amazon'],
        keywords: [
            'refrigerator', 'fridge', 'freezer', 'chiller', 'coffee machine', 'coffee maker',
            'filtered coffee', 'drip coffee', 'espresso machine', 'nespresso', 'aguila',
            'microwave', 'microwave oven', 'dishwasher', 'water dispenser', 'water cooler',
            'electric kettle', 'kettle', 'water boiler', 'ice maker', 'toaster', 'blender',
            'paper shredder', 'shredder', 'air purifier', 'vacuum cleaner'
        ]
    },
    genericAccessories: {
        id: 'genericAccessories',
        label: 'Generic & Retail Accessories',
        priorityBrands: ['IKEA', 'Home Centre', 'Danube Home', 'Amazon', 'Noon'],
        keywords: [
            'cable grommet', 'power strip', 'monitor arm', 'pencil drawer', 'extension cord',
            'craft cart', 'sewing', 'consumer accessory', 'generic cable', 'power box',
            'mobile cart', 'vendor cart', 'retail cart', 'awning', 'food cart', 'utility cart',
            'trolley', 'whiteboard', 'notice board', 'waste bin', 'trash can', 'pedal bin',
            'recycling bin', 'desk lamp', 'floor lamp', 'table lamp', 'pendant light', 'spot light',
            'clock', 'decoration', 'decor', 'vase', 'mirror', 'artwork', 'cushion', 'pillow',
            'desk organizer', 'chair mat', 'door mat', 'coat hanger', 'safe box', 'first aid kit'
        ]
    }
};

/**
 * Model names, origin tags, or generic specification words that must NEVER be treated as brand names.
 */
export const NON_BRAND_MODEL_WORDS = new Set([
    'roma', 'racer', 'terminal', 'app', 'wind', 'nova', 'eva', 'optima', 'choice', 'easy',
    'single seater', 'two seater', 'three seater', 'sofa', 'desk', 'chair', 'table',
    'l-shape', 'l-shaped', 'high cabinet', 'reception counter', 'workstation', 'credenza',
    'visitor chair', 'task chair', 'medium back', 'high back', 'executive', 'coffee table',
    'local', 'local-uae', 'local uae', 'far east', 'fareast', 'custom', 'unbranded', 'sample',
    'mdf', 'melamine', 'veneer', 'hpl', 'fabric', 'leather', 'mesh', 'black', 'white', 'grey'
]);

/**
 * Classifies a BOQ item into one of the furnishing material categories.
 */
export function classifyFurnishingCategory(description = '') {
    let raw = String(description || '');
    // Hotel schedules lead each line with its room: "TWIN BED - SIDE LAMP: ...", "LIVING ROOM -
    // TV STAND: ...". The item is what follows the room, so a lamp in the twin-bed room is a lamp.
    const roomLed = raw.match(/^\s*[A-Z][A-Z0-9 &\/.']{1,30}?\s+[-–]\s+([A-Z][A-Z0-9 &\/().+'-]{1,60}:[\s\S]*)$/);
    if (roomLed) raw = roomLed[1];
    const firstLine = raw.split(/[\r\n|]+/)[0].trim().toLowerCase();
    // Strip trailing room/table metadata pipes (e.g., "| Item: Theater | TOTAL: ... | Supplier: ...") so room names don't hijack item type
    const bodyText = raw.replace(/\|\s*(?:item|room|location|area|total(?:\s*qty)?|qty|unit|supplier|model)\s*:[^|]*/gi, ' ').toLowerCase();
    const text = bodyText.trim() || raw.toLowerCase();

    // 0.0 High-Signal Headline / Primary Subject Overrides (prevents footnotes like "refer to desk" or "seat cushion" or "| Item: Theater" from hijacking)
    if (/\b(podium|lectern)\b/i.test(firstLine)) {
        return 'desking';
    }
    if (/\b(electric\s*curtain|motorized\s*curtain|curtain\s*(?:blackout|sunscreen|roller|track|lift)|roller\s*blinds?|blackout\s*blinds?|sunscreen\s*blinds?|venetian\s*blinds?|vertical\s*blinds?|window\s*blinds?|window\s*curtains?|drapery|sheer\s*curtain)\b/i.test(firstLine)
        || /\b(motorized\s*curtain|motorized\s*lift\s*curtain|blackout\s*roller\s*blind|sunscreen\s*roller\s*blind|roller\s*blind|steel\s*ball\s*chain.*bracket|aluminium\s*tube.*bottom\s*bar)\b/i.test(text)
        // A plain curtain line ("CURTAIN - CURTAIN: Fabric + Chiffon with American Rail", "Drapes")
        // is window treatment, not a desk
        || /^(?:[a-z\s]+-\s*)?(?:curtains?|drapes?|draperies|sheers?)\b/i.test(firstLine)
        || /\b(curtains?|drapes?)\b.*\b(rail|track|chiffon|sheer|blackout|fabric|pleat)/i.test(firstLine)) {
        return 'fitoutArchitectural';
    }
    if (/\b(prayer\s*room\s*carpet|wall[\s-]?to[\s-]?wall\s*carpet|carpet\s*for\b|carpet\s*tile|tile\s*carpet|rolling\s*carpet|carpet\s*flooring|broadloom\s*carpet|modular\s*carpet)\b/i.test(firstLine)
        || /\b(prayer\s*room\s*carpet|carpet\s*with\s*underlay|tile\s*carpet|carpet\s*tile|rolling\s*carpet)\b/i.test(text)) {
        return 'fitoutArchitectural';
    }
    if (/\b(bean\s*bags?|plastic\s*sheet|chair\s*mat|floor\s*protector|door\s*mat|entrance\s*mat|first\s*aid\s*(?:kit|box)|key\s*cabinet|digital\s*safe|security\s*safe|safe\s*box)\b/i.test(firstLine)) {
        return 'genericAccessories';
    }
    // Washroom & sanitary equipment (Bobrick / Mediclinics / Franke / Dyson)
    if (/\b(soap\s*dispensers?|saniti[sz]er\s*dispensers?|paper\s*towel\s*dispensers?|towel\s*dispensers?|hand\s*dryers?|jet\s*dryers?|airblades?|toilet\s*(?:tissue|paper|roll)\s*(?:dispensers?|holders?)|jumbo\s*roll\s*dispensers?|sanitary\s*(?:napkin|bin|disposal|receptacle)|napkin\s*disposals?|grab\s*(?:bars?|rails?)|handicap\s*(?:grab|support)|hinged\s*support\s*rails?|robe\s*hooks?|seat[\s-]?cover\s*dispensers?|(?:baby|diaper|nappy)\s*changing\s*stations?|bobrick|bubrick|mediclinics)\b/i.test(firstLine)) {
        return 'washroomAccessories';
    }
    // Pantry, kitchen & office commercial appliances (refrigerators, coffee machines, Nespresso, microwaves, dishwashers, water coolers, kettles, shredders, branded smart TVs)
    if (/\b(refrigerators?|fridges?|freezers?|chillers?|beverage\s*coolers?|(?:filtered\s*|drip\s*|capsule\s*|bean[\s-]?to[\s-]?cup\s*|commercial\s*)?coffee\s*(?:machines?|makers?|brewers?)|espresso\s*machines?|cappuccino\s*machines?|nespresso|aguila\s*\d+|microwaves?(?:\s*ovens?)?|dishwashers?|glasswashers?|water\s*(?:dispensers?|coolers?|boilers?|purifiers?)|drinking\s*fountains?|electric\s*kettles?|kettles?|hot\s*water\s*urns?|ice\s*makers?|icemakers?|toasters?|panini|blenders?|juicers?|induction\s*hobs?|cooktops?|cooking\s*ranges?|built[\s-]?in\s*ovens?|electric\s*ovens?|extractor\s*hoods?|range\s*hoods?|(?:paper\s*|document\s*)?shredders?|air\s*purifiers?|vacuum\s*cleaners?|steam\s*irons?|hair\s*dryers?|massage\s*chairs?)\b/i.test(firstLine)
        && !/\b(coffee\s*tables?|side\s*tables?|pantry\s*(?:cabinet|counter|sink|chair|table|stool))\b/i.test(firstLine)) {
        return 'commercialAppliances';
    }
    if (/\b(lg|samsung|sony|tcl|hisense)\b/i.test(text) && /\b(\d{2}\s*(?:inch|["”'])\b.*tv|smart\s*tv|4k.*tv|uhd.*tv)\b/i.test(text) && !/\btv\s*(?:table|stand|unit|console|cabinet)\b/i.test(firstLine)) {
        return 'commercialAppliances';
    }
    // The item's own name (before its first ":" or "."): hotel room pieces that would otherwise
    // fall to the desk default
    const itemHead = firstLine.split(/[:.;]/)[0];
    if (/\b(headboards?|luggage\s*racks?|bed\s*runners?|mini\s*-?\s*bar|minibar)\b/i.test(itemHead)) {
        return 'bedsAndAccommodation';
    }
    if (/\b(tv\s*(?:stand|unit|table|console|cabinet)|media\s*(?:console|unit|table|cabinet)|sideboard)\b/i.test(itemHead)) {
        return 'storage';
    }
    if (/\bbar\s*chairs?\b/i.test(itemHead)) {
        return 'diningSeating';
    }
    if (/\b(lamps?|reading\s*lights?|light\s*for\s*side\s*table|standing\s*lights?|table\s*lights?|floor\s*lights?|sconces?|pendant\s*lights?|chandeliers?|mirrors?|rugs?|art\s*works?|artworks?|paintings?|wall\s*art|vases?|cushions?|throws?)\b/i.test(itemHead)
        && !/\b(wardrobes?|cabinets?|desks?|tables?|beds?|chairs?|sofas?|dressers?|vanity|consoles?|shelv(?:es|ing)|cupboards?|recessed\s*spot|spot\s*light|profile\s*light)\b/i.test(itemHead.replace(/\b(?:desk|table|side\s*table)\s*lamps?\b|\blights?\s*for\s*side\s*tables?\b/g, ''))) {
        return 'genericAccessories';
    }
    if (/\b(mechanical\s*mobile\s*filing|mobile\s*filing\s*system|mobile\s*shelving|compactor\s*(?:filing|shelving)|high[\s-]?density\s*(?:filing|shelving)|filing\s*racks?)\b/i.test(text)) {
        return 'heavyDutyAndMobileFiling';
    }
    // Beds (bunk / single / hostel / staff-camp beds) have their own partner lane
    if (isBedSpecHeadline(firstLine)) {
        return 'bedsAndAccommodation';
    }
    // ...and so do mattresses, bedside tables, dressers and chests of drawers (bedroom furniture houses)
    if (isBedroomFurnitureHeadline(firstLine) || /\b(?:bedside\s*tables?|bed\s+side\s*tables?|side\s*tables?\s*for\s*beds?|night\s*stands?|nightstands?|mattress\s*protect(?:or|ion))\b/i.test(text.slice(0, 220)) || /^matters\s*$/i.test(firstLine)) {
        return 'bedsAndAccommodation';
    }
    // Personal cupboards / wardrobes with mirrors (HADID personal steel mirrored cupboard -> Danube Home / Home Centre wardrobes)
    if (/\b(cupboards?|wardrobes?|almirahs?)\b/i.test(firstLine) && /\bmirrors?\b/i.test(firstLine + ' ' + text.slice(0, 180))) {
        return 'steelStorage';
    }
    // Steel lockers, cupboards, filing & shelving (steel furniture lane, ahead of office cabinetry)
    if (isSteelStorageSpec(firstLine, text)) {
        return 'steelStorage';
    }
    if (/\b(shoe\s*rack|luggage\s*(?:&|and)?\s*shoes?\s*rack|coat\s*rack|storage\s*rack|shelving\s*rack|wardrobe|cupboard|cupord|credenza|bookcase|fil(?:ing|ling)\s*cabinet|high\s*cabinet|low\s*cabinet|under[\s-]?desk\s*(?:pedestal|\d*\s*drawers?)|mobile\s*pedestal|storage\s*(?:small|medium|large|tall|low|high|unit|cabinet|cupboard|system))\b/i.test(firstLine)
        || /^(?:cabinet|storage)\b/i.test(firstLine)) {
        return 'storage';
    }
    if (/\b(outdoor\s+dining|outdoor\s+sofa|outdoor\s+chair|outdoor\s+furniture|terrace|patio)\b/i.test(firstLine) && !/\b(terrazzo|precast\s*concrete)\b/i.test(text)) {
        return 'outdoorSeating';
    }
    if (/\b(vip\s*chair|vvip\s*chair|executive\s*chair|task\s*chair|visitor\s*chair|meeting\s*chair|office\s*chair|swivel\s*chair|staff\s*chair)\b/i.test(firstLine) && !/\bmassage\b/i.test(firstLine)) {
        return 'taskSeating';
    }
    if (/\b(desk|workstation|meeting\s*(?:room\s*)?table|conference\s*table|boardroom\s*table|movable\s*meeting\s*table|folding\s*(?:meeting\s*|conference\s*|training\s*)?table|flip[\s-]?top\s*table|reception\s*(desk|counter))\b/i.test(firstLine) && !/\b(desk\s*lamp|desk\s*organi[sz]er|desk\s*pad|under[\s-]?desk|cable|grommet|power\s*box)\b/i.test(firstLine)) {
        return 'desking';
    }
    if (/\b(vip\s*lounge|lounge|waiting\s*area|courtyard)\b/i.test(firstLine) && /\b(furniture\s*set|sofa|seating|armchair)\b/i.test(firstLine)) {
        return 'softSeating';
    }
    if (/\b(sofa|couch|arm\s*chairs?|armchairs?|lounge\s*chair|lounge\s*seating|soft\s*seating|club\s*chair|wingback|accent\s*chair|ottoman|poufs?|pouffes?|puffs?(?:\s*seat(?:ing|s)?)?|custom\s*fabric\s*seats?|breakout\s*seating|banquette|modular\s*sofa|[123][-\s]?seater)\b/i.test(firstLine) && !/\b(outdoor|patio|terrace|garden)\b/i.test(firstLine)) {
        return 'softSeating';
    }
    if (/\b(dining\s*tables?|caf[eé]\s*tables?|bistro\s*tables?|coffee\s*table|low\s*table|side\s*table|end\s*table|center\s*table|centre\s*table|occasional\s*table|lounge\s*table)\b/i.test(firstLine) && !/\b(outdoor|patio|terrace|light|lamp)\b/i.test(firstLine)) {
        return 'tables';
    }
    if (/\b(dining\s*chair|cafe\s*chair|café\s*chair|bistro\s*chair|restaurant\s*chair|pantry\s*chair|chair\s*[-–]\s*pantry|pantry\s*stool|stool\s*[-–]\s*pantry|bar\s*stool|counter\s*stool|high\s*stool)\b/i.test(firstLine) || (/^stool\b/i.test(firstLine) && !/\boutdoor\b/i.test(firstLine))) {
        return 'diningSeating';
    }
    if (/\b(cafeteria|canteen|dining\s*area)\b/i.test(firstLine) && !/\boutdoor\b/i.test(firstLine)) {
        return 'diningSeating';
    }

    // 0. Auditorium & Theater Seating (tip-up, gravity, row numbering, auditorium, theater seating)
    if (/\b(theatre\s*seats?|theater\s*seats?|auditorium\s*seat|auditorium\s*chair|cinema\s*seat|cinema\s*chair|tip-up|tip\s*up|gravity\s*set|row\s*numbering|stadium\s*seating)\b/i.test(text)
        || (/\b(theatre|theater|auditorium|cinema)\b/i.test(firstLine) && !/\b(podium|lectern|table|desk|screen|carpet)\b/i.test(firstLine))) {
        return 'auditoriumAndTheater';
    }

    // 0.1 Custom Landscape, Terrazzo & Precast Concrete Seating (ATTF, Assarain, 5000mm outdoor terrazzo bench, monolithic benches)
    if (/\b(terrazzo|terazzo|precast\s*concrete|cast\s*concrete|concrete\s*outdoor|concrete\s*bench|monolithic\s*bench|landscape\s*bench|capsule\s*shapes?\s*seating|capsule\s*shape\s*seat|outdoor\s*terrazzo|arcade\s*bench|street\s*furniture|automatic\s*terrazzo|attf|assarain)\b/i.test(text)) {
        return 'customLandscapeAndTerrazzo';
    }

    // 0.2 Architectural Fitout Elements (Flooring, Ceilings, Partitions, Doors, Cladding, Architectural Lighting, Paint, Signage, Fixed Pantry Joinery/Sinks)
    const isClearFurnitureOverride = /\b(mobile\s*(cart|divider|partition|whiteboard)|freestanding\s*partition|acoustic\s*pod|phone\s*booth|desk\s*screen|privacy\s*screen|conference\s*table|meeting\s*table|task\s*chair|office\s*chair|workstation|sofa|lounge\s*chair)\b/i.test(text);
    const isCabinetDoorFurniture = /\b(swing\s*door|sliding\s*door|glass\s*door)\b/i.test(text) && /\b(cabinet|credenza|cupboard|bookcase|wardrobe|locker|tambour|pedestal|storage)\b/i.test(text);
    if (!isClearFurnitureOverride && !isCabinetDoorFurniture && (
        /\b(carpet\s*tile|carpet\s*flooring|tufted\s*nylon\s*carpet|prayer\s*room\s*carpet|carpet\s*with\s*underlay|porcelain\s*(floor\s*)?tile|ceramic\s*(floor\s*)?tile|tile\s*flooring|vinyl\s*flooring|spc\s*flooring|wooden\s*(?:spc\s*)?flooring|wood\s*flooring|laminate\s*flooring|lvt\s*flooring|parquet\s*flooring|marble\s*flooring|stone\s*flooring|floor\s*finish|self\s*leveling)\b/i.test(text)
        || /\b(gypsum\s*(board\s*)?(false\s*|suspended\s*|acoustic\s*)?ceiling|plasterboard\s*(?:suspended\s*)?ceiling|suspended\s*(?:gypsum|acoustic|mineral\s*fiber|baffle|metal)?\s*ceiling|false\s*ceiling|mineral\s*fiber\s*(suspended\s*)?ceiling|acoustic\s*(?:perforated|baffle|grid|tile|mineral)?\s*(?:gypsum\s*(?:board\s*)?)?(?:suspended\s*)?ceiling|ceiling\s*finish)\b/i.test(text)
        || /\b(partition\s*wall|drywall\s*partition|gypsum\s*partition|cement\s*board\s*partition|board\s*partition|glass\s*partition|glazed\s*partition|acoustic\s*partition|wall\s*cladding|wooden\s*cladding|wood\s*cladding|wall\s*panel(?:ing|ling)|wall\s*finish|mdf\s*fence|cnc\s*laser[\s-]?cut\s*mdf|mdf\s*board\s*steps|skirting)\b/i.test(text)
        || /\b(single\s*leaf\s*swing\s*door|double\s*leaf\s*swing\s*door|swing\s*door|sliding\s*door|flush\s*timber\s*door|wooden\s*door|frameless\s*glazed\s*door|frosted\s*glass\s*door|glass\s*door|glazed\s*door|pocket\s*sliding\s*door)\b/i.test(text)
        || /\b(pantry\s*cabinet|built-in\s*pantry|pantry\s*counter|pantry\s*sink|undermount\s*sink|vanity\s*counter)\b/i.test(text)
        || /\b(wc\s*toilet|toilet\s*suite|water\s*closet|wash\s*basin|hand\s*wash\s*basin|shower\s*head|shower\s*mixer|urinal|bidet)\b/i.test(text)
        || /\b(recessed\s*led|recessed\s*spot\s*lights?|spot\s*lights?|mini\s*spot\s*lights?|downlights?|linear\s*flush|led\s*linear|linear\s*led|linear\s*profile\s*lights?|liner\s*profile\s*lights?|profile\s*lights?|hanging\s*(?:linear|liner)\s*profile|led\s*strip\s*light|cove\s*light|track\s*light|panel\s*light)\b/i.test(text)
        || /\b(floor\s*box|emulsion\s*paint|wall\s*paint|oil\s*paint|enamel\s*paint|acrylic\s*paint|jotun|fenomastic|jotashield|wallpaper|wallcovering|acrylic\s*(?:led\s*)?letters?|led\s*letters?|reception\s*signage)\b/i.test(text)
    )) {
        return 'fitoutArchitectural';
    }

    // 1. Classroom & Multi-Purpose Stackable Chairs
    if (/\b(student\s*chair|classroom\s*chair|stackable\s*chair|multi\s*purpose\s*chair|multipurpose\s*chair|polypropylene\s*seat|floor\s*glides|light\s*weight\s*and\s*stackable|training\s*chair|school\s*chair)\b/i.test(text) && !/\b(sofa|couch|lounge|armchair|executive\s*desk|folding|foldable)\b/i.test(text)) {
        return 'classroomAndStackable';
    }

    // 1.1 Folding & Portable Chairs / Stools (X-shape legs, handle to carry, portable folding stools)
    if (/\b(foldable\s*chair|folding\s*chair|round\s*chair\s*\(\s*foldable\s*\)|round\s*foldable\s*chair|foldable\s*stool|folding\s*stool|x-shape\s*legs|x-shape|x\s*shape|handle\s*to\s*carry|portable\s*chair|portable\s*stool|collapsible\s*chair|collapsible\s*stool)\b/i.test(text)) {
        return 'foldingAndPortableSeating';
    }

    // 2.0 Washroom & Sanitary Accessories (Bobrick, Mediclinics, Franke, Dyson)
    if (/\b(soap\s*dispensers?|saniti[sz]er\s*dispensers?|paper\s*towel\s*dispensers?|towel\s*dispensers?|hand\s*dryers?|jet\s*dryers?|airblades?|toilet\s*(?:tissue|paper|roll)\s*(?:dispensers?|holders?)|jumbo\s*roll\s*dispensers?|sanitary\s*(?:napkin|bin|disposal|receptacle)|napkin\s*disposals?|grab\s*(?:bars?|rails?)|robe\s*hooks?|seat[\s-]?cover\s*dispensers?|(?:baby|diaper|nappy)\s*changing\s*stations?|bobrick|bubrick|mediclinics)\b/i.test(text)
        && !/\b(vanity\s*counter|pantry\s*cabinet|wc\s*toilet|toilet\s*suite|water\s*closet|wash\s*basin)\b/i.test(firstLine)) {
        return 'washroomAccessories';
    }

    // 2.05 Pantry & Commercial Appliances (refrigerators, coffee machines, Nespresso, microwaves, dishwashers, water coolers, kettles, shredders, massage chairs)
    if (/\b(refrigerators?|fridges?|freezers?|chillers?|beverage\s*coolers?|coffee\s*(?:machines?|makers?|brewers?)|filtered\s*coffee|drip\s*coffee|espresso\s*machines?|cappuccino\s*machines?|nespresso|aguila\s*\d+|microwaves?(?:\s*ovens?)?|dishwashers?|glasswashers?|water\s*(?:dispensers?|coolers?|boilers?|purifiers?)|drinking\s*fountains?|electric\s*kettles?|kettles?|hot\s*water\s*urns?|ice\s*makers?|icemakers?|toasters?|blenders?|juicers?|induction\s*hobs?|cooktops?|cooking\s*ranges?|built[\s-]?in\s*ovens?|electric\s*ovens?|extractor\s*hoods?|range\s*hoods?|(?:paper\s*|document\s*)?shredders?|air\s*purifiers?|vacuum\s*cleaners?|massage\s*chairs?)\b/i.test(text)
        && !/\b(coffee\s*tables?|side\s*tables?|center\s*tables?|pantry\s*(?:cabinet|counter|sink|chair|table)|workstation|desk|sofa)\b/i.test(firstLine)
        && (!/\bchair\b/i.test(firstLine) || /\bmassage\s*chairs?\b/i.test(firstLine))) {
        return 'commercialAppliances';
    }

    // 2. Generic / Retail Minor Accessories, AV/TV Displays & Marketplace items (avoid matching "seat cushion" inside chairs/sofas)
    const isSeatingSpec = /\b(chair|sofa|armchair|lounge|stool|bench|couch|ottoman|poufs?|pouffes?|puffs?)\b/i.test(firstLine);
    const matchesLooseAccessory = /\b(mobile cart|vendor cart|retail cart|food cart|utility cart|service cart|trolley|craft|sewing|hobby|cable grommet|power strip|surge protector|power box|monitor arm|laptop stand|keyboard tray|cpu holder|foot\s*rest|pencil drawer|extension cord|white\s*board|magnetic\s*board|notice board|pin board|flip\s*chart|waste bin|trash can|pedal bin|recycling bin|wastepaper basket|litter bin|ash bin|ashtray|umbrella stand|stanchion|queue barrier|retractable belt|desk organizer|desk organiser|desk pad|desk blotter|in\s*\/\s*out\s*trays?|letter tray|file tray|coat hanger|ironing board|weighing scale|tissue box|toilet brush|desk lamp|floor lamp|table lamp|clock|artwork|art\s*work|painting|sculpture|statue|framed\s*photo|photo\s*frame|portrait|amir\s*photo|emir\s*photo|wall\s*art|decorative\s*object|vase|mirror|led\s*tv|oled\s*tv|qled\s*tv|smart\s*tv|television|\d{2,3}[\s"-]*(?:inch\s*)?(?:led|oled|qled|smart|4k|uhd|hd)[\s-]*(?:hd\s*|uhd\s*|4k\s*)?(?:tv|screen|display)|led\s*(?:hd\s*|uhd\s*|4k\s*)?screen|tv\s*bracket|tv\s*mount|interactive\s*flat\s*panel|projector|display\s*screen)\b/i.test(text)
        || (!isSeatingSpec && /\b(throw\s*pillow|decorative\s*cushion|pillow|cushion)\b/i.test(firstLine));
    if (matchesLooseAccessory || /https?:\/\/(www\.)?(amazon|noon|homedepot|gear4music|ikea)\./i.test(text)) {
        return 'genericAccessories';
    }

    // 3. Coffee, Side, Low & Center Tables (B&T Design -> Pedrali -> Ottimo Furniture)
    if (/\b(coffee\s*table|low\s*table|side\s*table|end\s*table|center\s*table|centre\s*table|round\s*center\s*table|occasional\s*table|lounge\s*table)\b/i.test(text) && !/\b(outdoor|light|lamp)\b/i.test(firstLine)) {
        return 'tables';
    }

    // 3.1 Commercial Accessories (pods, planters, acoustic booths, coat stands)
    if (/\b(planter|acoustic pod|phone booth|coat stand)\b/i.test(text)) {
        return 'commercialAccessories';
    }

    // 3.2 Soft Seating & Lounge (check BEFORE desking/storage so "Lounge Sofa with side table" or "Executive Lounge Armchair" or "Round/Square Puff" routes to B&T Design)
    if (/\b(sofa|couch|three\s*seater|two\s*seater|single\s*seater|[123][-\s]?seater|lounge\s*chair|lounge\s*seating|soft\s*seating|armchair|club\s*chair|accent\s*chair|ottoman|poufs?|pouffes?|puffs?|custom\s*fabric\s*seats?|modular\s*sofa|acoustic\s*sofa|breakout\s*seating|banquette|roma|terminal|beam\s*seating)\b/i.test(text) && !/\b(task\s*chair|mesh\s*chair|operator\s*chair|visitor\s*chair|folding\s*chair|stacking\s*chair|outdoor|patio|terrace)\b/i.test(text)) {
        return 'softSeating';
    }

    // 3.3 Dining, Café & Bar Seating (Pedrali -> Andreu World -> TON)
    if (/\b(dining\s*chair|cafe\s*chair|café\s*chair|bistro\s*chair|restaurant\s*chair|pantry\s*chair|bar\s*stool|counter\s*stool|high\s*stool)\b/i.test(text) && !/\boutdoor\b/i.test(text)) {
        return 'diningSeating';
    }

    // 4. Desking & Workstations (desks, workstations, meeting/conference tables, reception desks)
    if (/\b(desk|workstation|l-shape|l shape|l-shaped|executive desk|managerial desk|office desk|meeting table|conference table|reception desk|reception counter|folding desk|bench desk|sit-stand|height adjustable)\b/i.test(text)) {
        return 'desking';
    }

    // 5. Storage & Cabinetry (high/low cabinets, credenzas, bookcases, wardrobes, shoe racks, standalone pedestals)
    if (/\b(high cabinet|low cabinet|cabinet|credenza|pedestal|filing|bookcase|wardrobe|sideboard|cupboard|cupord|drawers|tambour|storage\s*(?:unit|small|medium|large|tall|low|high|cabinet|cupboard|system)|shoe\s*rack)\b/i.test(text) || /^storage\b/i.test(firstLine)) {
        return 'storage';
    }

    // 6. Auditorium & Theatre Seating
    if (/\b(auditorium|theatre|theater|cinema|tip-up|lecture hall|stadium seat|grandstand)\b/i.test(text)) {
        return 'auditoriumAndTheater';
    }

    // 7. Outdoor & Landscape Seating
    if (/\b(outdoor chair|outdoor table|patio|terrace seating|garden chair|polyethylene outdoor|weather resistant|arcade bench|exterior seating)\b/i.test(text) && !/\b(terrazzo|precast concrete)\b/i.test(text)) {
        return 'outdoorSeating';
    }

    // 8. Soft Seating & Lounge fallback
    if (/\b(lounge|booth)\b/i.test(text) && !/\b(task|mesh|operator|visitor|folding|stacking)\b/i.test(text)) {
        return 'softSeating';
    }

    // 9. Task Seating & Office Chairs (task chairs, mesh chairs, visitor chairs, executive chairs, stools, folding chairs)
    if (/\b(task chair|mesh chair|operator chair|executive chair|visitor chair|cantilever|medium back|high back|low back|swivel chair|office chair|racer|wind|drafting chair|staff chair|foldable chair|folding chair|stacking chair)\b/i.test(text)) {
        return 'taskSeating';
    }

    // Default fallbacks: route genuine furniture words to their furniture lane; never force non-furniture items onto a desk
    if (/\b(sofa|couch|armchair|poufs?|pouffes?|puffs?|ottoman|bench|banquette|divan)\b/i.test(text)) return 'softSeating';
    if (/\b(chair|chairs|stool|stools|seat|seating)\b/i.test(text)) return 'taskSeating';
    if (/\b(table|tables|desk|desks|workstation|workstations|counter|podium|lectern)\b/i.test(text)) return 'desking';
    if (/\b(cabinet|credenza|pedestal|bookcase|wardrobe|cupboard|cupord|locker|shelving|shelf|sideboard|storage)\b/i.test(text)) return 'storage';
    if (/\b(bed|mattress)\b/i.test(text)) return 'bedsAndAccommodation';
    return 'genericAccessories';
}

/**
 * Known established contract manufacturer brands (both local catalog and international specifications).
 */
export const KNOWN_CONTRACT_BRANDS = new Set([
    'hadid', 'narbutas', 'nurus', 'ottimo', 'ottimo furniture', 'b&t design', 'bt design', 'b&t', 'pedrali',
    'sedus', 'sedus stoll', 'sokoa', 'las', 'ofifran', 'rim', 'm&w', 'mw structure test', 'mw',
    'ismobil', 'arper', 'frezza', 'teknion', 'teknion me', 'dauphin', 'dauphin products, collections and more',
    'vitra', 'herman miller', 'steelcase', 'haworth', 'knoll', 'amara', 'andreu world', 'true design',
    'freifrau', 'dedon', 'emu', 'magis', 'figueras', 'tma', 'leadcom', 'ferco', 'wiesner hager', 'wiesner-hager', 'please wait to be seated',
    'encore seating', 'ton', 'milimetry', 'ciment studio', 'sui generis', 'infabbrica', 'studiodesk',
    'kirkhouse', 'planurban', "bree's new world", 'brees new world', 'scandinavian designs', 'west elm',
    'meeden', 'sprout kids', 'sprout-kids', 'workspace.ae', 'workspace', 'modul', 'moonako',
    'interstuhl', 'wilkhahn', 'boss design', 'bene', 'walter knoll', 'cassina', 'poltrona frau',
    'viccarbe', 'moroso', 'hay', 'muuto', 'kinnarps', 'flokk', 'framery', 'buzzispace', 'buzzi space',
    'amazon', 'ikea', 'home centre', 'homecenter',
    'danube home', 'raha', 'cloud nine by raha',
    // Commercial washroom & sanitary equipment manufacturers
    'bobrick', 'bubrick', 'mediclinics', 'franke', 'dolphin solutions', 'bradley', 'dyson', 'tork', 'koala kare', 'geberit', 'grohe', 'duravit',
    // Commercial pantry, beverage & office equipment manufacturers
    'nespresso', 'bosch', 'siemens', 'lg', 'samsung', 'miele', 'teka', 'smeg', 'breville', "de'longhi", 'delonghi',
    'bunn', 'bravilor bonamat', 'bravilor', 'jura', 'la marzocco', 'whirlpool', 'electrolux', 'frigidaire',
    'midea', 'hisense', 'panasonic', 'philips', 'fellowes', 'scotsman', 'hoshizaki', 'super general', 'sony', 'tcl', 'sharp', 'jotun'
]);

/**
 * Brand aliases mapping dictionary
 */
export const BRAND_ALIASES = {
    'm&w': 'M&W',
    'mw': 'M&W',
    'mw structure': 'M&W',
    'mw structure test': 'M&W',
    'ottimo': 'Ottimo Furniture',
    'ottimo furniture': 'Ottimo Furniture',
    'sedus': 'Sedus Stoll',
    'sedus stoll': 'Sedus Stoll',
    'narbutas': 'NARBUTAS',
    'nrbutas': 'NARBUTAS',
    'b&t': 'B&T Design',
    'bt': 'B&T Design',
    'bt design': 'B&T Design',
    'b&t design': 'B&T Design',
    'true design': 'True Design',
    'tma': 'TMA',
    'leadcom': 'Leadcom',
    'ikea': 'IKEA',
    'home centre': 'Home Centre',
    'homecenter': 'Home Centre',
    'homecentre': 'Home Centre',
    'home center': 'Home Centre',
    'danube': 'Danube Home',
    'danube home': 'Danube Home',
    'raha': 'Raha',
    'raha oman': 'Raha',
    'cloud nine': 'Cloud Nine by Raha',
    'cloudnine': 'Cloud Nine by Raha',
    'cloud nine by raha': 'Cloud Nine by Raha',
    'dauphin': 'Dauphin',
    'dauphin products': 'Dauphin',
    'dauphin products, collections and more': 'Dauphin',
    'workspace': 'Workspace.ae',
    'workspace.ae': 'Workspace.ae',
    'timeout space': 'TON',
    'timeoutspace': 'TON',
    'moonako arabesque collection': 'Moonako',
    'moodie': 'Moonako',
    'al khoudh': 'HADID',
    'al-khoudh': 'HADID',
    'alkhoudh': 'HADID',
    'al khoudh steel': 'HADID',
    'al khoudh steel furniture': 'HADID',
    'aksf': 'HADID',
    'bobrick': 'Bobrick',
    'bubrick': 'Bobrick',
    'bobrik': 'Bobrick',
    'bobrick washroom': 'Bobrick',
    'bobrick washroom equipment': 'Bobrick',
    'mediclinics': 'Mediclinics',
    'franke': 'Franke',
    'dolphin solutions': 'Dolphin Solutions',
    'bradley': 'Bradley',
    'dyson': 'Dyson',
    'tork': 'Tork',
    'koala kare': 'Koala Kare',
    'nespresso': 'Nespresso',
    'nespresso professional': 'Nespresso',
    'bosch': 'Bosch',
    'siemens': 'Siemens',
    'lg': 'LG',
    'lg electronics': 'LG',
    'samsung': 'Samsung',
    'miele': 'Miele',
    'teka': 'Teka',
    'smeg': 'Smeg',
    'breville': 'Breville',
    'delonghi': "De'Longhi",
    "de'longhi": "De'Longhi",
    'de longhi': "De'Longhi",
    'bunn': 'Bunn',
    'bravilor': 'Bravilor Bonamat',
    'bravilor bonamat': 'Bravilor Bonamat',
    'jura': 'Jura',
    'la marzocco': 'La Marzocco',
    'whirlpool': 'Whirlpool',
    'electrolux': 'Electrolux',
    'midea': 'Midea',
    'panasonic': 'Panasonic',
    'philips': 'Philips',
    'fellowes': 'Fellowes'
};

/**
 * Checks if a string is a recognized genuine contract manufacturer brand name.
 */
export function isGenuineContractBrand(brandName, allBrands = []) {
    if (!brandName || typeof brandName !== 'string') return false;
    const nameLower = brandName.toLowerCase().trim();

    // Reject known model names, origin tags & generic terms
    if (NON_BRAND_MODEL_WORDS.has(nameLower)) return false;
    if (/^(supplier|dealer|generic|unknown|amazon|noon|ikea|home depot|attf|assarain|acp|kr furniture|fahmy|local|far east)/i.test(nameLower)) return false;

    // Check alias mapping
    if (BRAND_ALIASES[nameLower]) return true;

    // Check if brand exists in allBrands catalog
    const hit = allBrands.find(b => b && b.name && (b.name.toLowerCase().trim() === nameLower || BRAND_ALIASES[b.name.toLowerCase().trim()] === BRAND_ALIASES[nameLower]));
    if (hit) return true;

    if (KNOWN_CONTRACT_BRANDS.has(nameLower)) return true;

    // If it's a valid non-empty manufacturer/maker name (>= 3 chars) not in generic blacklist, accept as genuine
    if (nameLower.length >= 3 && !/^(item|spec|table|chair|sofa|desk|cabinet|booth|cart|unit|finish|code|type|sample|custom)/i.test(nameLower)) {
        return true;
    }

    return false;
}

function normalizeBrandRoot(raw = '') {
    return String(raw || '')
        .toLowerCase()
        // Strip origin/location tags commonly appended in BOQ schedules (e.g. "Brand - UAE", "Brand (Italy)")
        .replace(/\s*[\(\[]\s*[^)\]]+\s*[\)\]]\s*$/g, '')
        .replace(/\s*[-–|\/]\s*(uae|u\.a\.e\.?|italy|it|uk|usa|us|germany|de|france|fr|spain|es|turkey|tr|china|cn|dubai|abu dhabi|oman|saudi|ksa|qatar|europe|eu|local)\b.*$/i, '')
        // Strip domain TLDs so "workspace.ae" and "workspace" share a root token
        .replace(/\.(co\.uk|com|ae|it|de|fr|nl|dk|es|eu|net|org|space|design)\b/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function scoreCatalogCandidate(b, { target, targetRoot, canonicalTarget, canonicalRoot, modelHintNorm }) {
    const bLower = String(b?.name || '').toLowerCase().trim();
    const bRoot = normalizeBrandRoot(b?.name);
    const bCanonical = (BRAND_ALIASES[bLower] || BRAND_ALIASES[bRoot] || bLower).toLowerCase();
    const prods = Array.isArray(b?.products) ? b.products : [];

    let score = 0;
    if (bLower === target) score += 100;
    else if (bLower === canonicalTarget || bCanonical === canonicalTarget) score += 90;
    else if (targetRoot.length >= 3 && (bRoot === targetRoot || bRoot === canonicalRoot)) score += 70;
    else if (bLower.includes(target) || target.includes(bLower) || bLower.includes(canonicalTarget) || canonicalTarget.includes(bLower)) score += 40;
    else if (targetRoot.length >= 4 && bRoot.length >= 4 && (bRoot.includes(targetRoot) || targetRoot.includes(bRoot))) score += 30;
    else return -1;

    if (modelHintNorm && prods.some(p => {
        const pm = String(p?.model || '').toLowerCase().trim();
        return pm && (pm === modelHintNorm || pm.includes(modelHintNorm) || modelHintNorm.includes(pm));
    })) {
        score += 500;
    }

    const imagedVerified = prods.filter(p => p?.imageUrl && p?.verified !== false).length;
    const priced = prods.filter(p => parseFloat(p?.price) > 0).length;
    score += Math.min(imagedVerified * 2 + priced * 2 + Math.min(prods.length, 50) * 0.2, 80);
    return score;
}

/**
 * Resolves a brand from a catalog by exact, alias, root-normalized, or fuzzy name,
 * preferring verified/model-matching catalogs when duplicate entries share a root.
 */
export function findBrandInCatalog(brandName, allBrands = [], modelHint = '') {
    if (!brandName || !allBrands || allBrands.length === 0) return null;
    const target = brandName.toLowerCase().trim();
    const targetRoot = normalizeBrandRoot(brandName);
    const canonicalTarget = (BRAND_ALIASES[target] || BRAND_ALIASES[targetRoot] || target).toLowerCase();
    const canonicalRoot = normalizeBrandRoot(canonicalTarget);
    const modelHintNorm = String(modelHint || '').toLowerCase().trim();

    let bestBrand = null;
    let bestScore = -1;
    for (const b of allBrands) {
        if (!b || !b.name) continue;
        const sc = scoreCatalogCandidate(b, { target, targetRoot, canonicalTarget, canonicalRoot, modelHintNorm });
        if (sc > bestScore) {
            bestScore = sc;
            bestBrand = b;
        }
    }
    return bestBrand;
}
