/**
 * Hotel FF&E: mid-to-high range matching for 1-Click Auto Detect.
 *
 * A hotel BOQ ("STUDIO - 184 KEYS", "TWIN BED - HEADBOARD", luggage racks, minibars) was
 * matched like a staff-accommodation schedule: the beds lane starts with HADID (steel hostel
 * beds), Danube Home and Raha, all budget-tier. For hotel lines the budget makers are skipped
 * and mid / high range makers lead each lane.
 */

/** Words that make a line (or a whole BOQ) hotel FF&E. */
const HOSPITALITY_RE = /\b(hotel|resort|guest\s*rooms?|guestrooms?|guest\s*suites?|\d+\s*keys|keys\s*hotel|villas?|serviced\s*apartments?|hospitality|twin\s*bed|king\s*(?:size\s*)?bed|queen\s*(?:size\s*)?bed|headboards?|bed\s*base|bed\s*runner|luggage\s*rack|mini\s*-?\s*bar|minibar|night\s*stands?|nightstands?|bedside\s*(?:table|unit|cabinet)s?|vanity\s*(?:desk|stool)|room\s*type|junior\s*suite|presidential\s*suite)\b/i;

/** Lines that are staff / institutional accommodation, never hotel rooms. */
const NON_HOTEL_RE = /\b(bunk|double[\s-]*deck|hostel|dormitor(?:y|ies)|labou?r\s*(?:camp|accommodation)|staff\s*accommodation|worker|camp\s*bed|steel\s*bed|metal\s*bed|hospital\s*bed|patient|military|barracks?|prison)\b/i;

/** Budget-tier makers kept out of hotel matching (budget_tier 'budgetary' in the catalogue, plus retail marketplaces). */
export const HOSPITALITY_EXCLUDED_BRANDS = new Set([
    'hadid', 'danube home', 'amara', 'ottimo furniture', 'ottimo', 'workspace.ae', 'xinda clover',
    'sew ready', 'studio designs', 'ikea', 'amazon', 'noon',
].map((n) => n.toLowerCase()));

/** Mid-range makers welcome in hotels whatever tier the catalogue gives them (Raha beds and mattresses). */
export const HOSPITALITY_ALLOWED_BRANDS = new Set(['raha', 'cloud nine by raha', 'home centre', 'west elm']);

/** Is this maker kept out of hotel matching? Uses the catalogue's budget tier when known. */
export function isBudgetBrand(name = '', brandObj = null) {
    if (HOSPITALITY_ALLOWED_BRANDS.has(String(name || brandObj?.name || '').toLowerCase().trim())) return false;
    const tier = String(brandObj?.budgetTier || brandObj?.budget_tier || '').toLowerCase();
    if (tier === 'budgetary' || tier === 'budget' || tier === 'low') return true;
    return HOSPITALITY_EXCLUDED_BRANDS.has(String(name || '').toLowerCase().trim());
}

/** One BOQ line reads as hotel FF&E. */
export function isHospitalitySpec(text = '') {
    const t = String(text || '');
    return HOSPITALITY_RE.test(t) && !NON_HOTEL_RE.test(t);
}

/** A whole BOQ is a hotel project: 3+ hotel lines, or a fifth of its lines, and no staff-camp lines. */
export function isHospitalityProject(descriptions = []) {
    const list = descriptions.map((d) => String(d || '')).filter(Boolean);
    if (!list.length) return false;
    if (list.some((d) => NON_HOTEL_RE.test(d))) return false;
    const hits = list.filter((d) => HOSPITALITY_RE.test(d)).length;
    return hits >= 3 || hits / list.length >= 0.2;
}

/** Mid / high makers for hotel lanes (only those in the catalogue are used). */
const HOSPITALITY_PRIORITY = {
    // Bedroom houses only: office makers (Nurus, NARBUTAS, Arper) do not make hotel beds
    bedsAndAccommodation: ['Home Centre', 'Raha', 'Cloud Nine by Raha', 'West Elm'],
    storage: ['Home Centre', 'West Elm', 'NARBUTAS', 'Nurus', 'M&W', 'LAS', 'FREZZA'],
    steelStorage: ['Home Centre', 'West Elm', 'NARBUTAS', 'Nurus', 'M&W', 'LAS'],
    softSeating: ['B&T Design', 'Arper', 'Pedrali', 'FREZZA', 'Teknion ME', 'Dauphin', 'Nurus', 'NARBUTAS'],
    tables: ['B&T Design', 'Arper', 'Pedrali', 'FREZZA', 'NARBUTAS', 'Nurus'],
    diningSeating: ['Pedrali', 'Arper', 'B&T Design', 'TON', 'Andreu World', 'Magis'],
    taskSeating: ['Arper', 'Sedus Stoll', 'Dauphin', 'Rim', 'Nurus', 'NARBUTAS', 'Teknion ME'],
    desking: ['NARBUTAS', 'Nurus', 'FREZZA', 'LAS', 'Teknion ME', 'Ofifran'],
};

/** The lane's priority for a hotel line: hotel makers first, then the lane's own mid/high makers. */
export function hospitalityPriority(furnishingCat, basePriority = []) {
    const lead = HOSPITALITY_PRIORITY[furnishingCat] || [];
    const seen = new Set();
    return [...lead, ...basePriority]
        .filter((name) => !isBudgetBrand(name))
        .filter((name) => {
            const k = String(name).toLowerCase();
            if (seen.has(k)) return false;
            seen.add(k);
            return true;
        });
}

/** The note given to the AI matcher for hotel lines. */
export const HOSPITALITY_PROMPT_NOTE = 'HOTEL / HOSPITALITY FF&E: this line belongs to a hotel project. Match MID-TO-HIGH RANGE hospitality-grade products (hotel guest-room and public-area furniture from established contract or premium residential makers). NEVER choose budget, staff-accommodation, hostel, steel-strip or camp products (e.g. HADID steel beds, Danube Home, IKEA, Amazon). Name only a real product you know that maker sells; never make up a model name.';
