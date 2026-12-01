/**
 * Hotel FF&E: construction & price-range filtering for 1-Click Auto Detect.
 *
 * Multi-range local bedroom makers (Danube Home, Raha, Cloud Nine by Raha, Home Centre)
 * sell budget, mid, and high beds/mattresses/casegoods. Rather than banning Danube Home or
 * misclassifying residential bedrooms as hotel-only, we:
 *   1. Require genuine hospitality/hotel project signals to enter hotel mode.
 *   2. Exclude institutional steel/camp brands (HADID) from upholstered hotel guest-room lines,
 *      while keeping HADID when the spec itself asks for steel/bunk/camp beds.
 *   3. Evaluate budget tier by product price tier first (when available), then brand tier.
 */

/** Words that make a line (or a whole BOQ) hotel FF&E. */
const HOSPITALITY_RE = /\b(hotel|resort|guest\s*rooms?|guestrooms?|guest\s*suites?|\d+\s*keys\b|keys\s*hotel|serviced\s*apartments?|aparthotel|hospitality|somni\s*bed\s*base|bed\s*runner|luggage\s*rack|mini\s*-?\s*bar|minibar|room\s*type|junior\s*suite|presidential\s*suite)\b|(?:twin|king|queen)\s*bed\s*[-–:]\s*(?:bed\s*base|headboard|luggage\s*rack|working\s*chair|side\s*lamp|rug)\b|headboard\b.*\borigin\s*:/i;

/** Lines that are staff / institutional accommodation, never hotel rooms. */
const NON_HOTEL_RE = /\b(bunk|double[\s-]*deck|hostel|dormitor(?:y|ies)|labou?r\s*(?:camp|accommodation)|staff\s*accommodation|worker|camp\s*bed|steel\s*bed|metal\s*bed|hospital\s*bed|patient|military|barracks?|prison)\b/i;

/** Institutional camp/steel makers and retail marketplaces kept out of upholstered hotel room lines. */
export const HOSPITALITY_EXCLUDED_BRANDS = new Set([
    'hadid', 'workspace.ae', 'xinda clover',
    'sew ready', 'studio designs', 'ikea', 'amazon', 'noon',
].map((n) => n.toLowerCase()));

/** Multi-range bedroom & hospitality makers welcome in hotels (evaluated at product tier). */
export const HOSPITALITY_ALLOWED_BRANDS = new Set(['raha', 'cloud nine by raha', 'home centre', 'danube home', 'west elm']);

/** Is this maker/item kept out of hotel matching? Evaluates product tier first, then brand tier. */
export function isBudgetBrand(name = '', brandOrProduct = null) {
    const cleanName = String(name || brandOrProduct?.name || brandOrProduct?.brand || '').toLowerCase().trim();
    const productTier = String(brandOrProduct?.productTier || brandOrProduct?.product_tier || '').toLowerCase().trim();
    if (productTier === 'mid' || productTier === 'high') return false;
    if (productTier === 'budgetary' || productTier === 'budget' || productTier === 'low') return true;
    if (HOSPITALITY_ALLOWED_BRANDS.has(cleanName)) return false;
    const tier = String(brandOrProduct?.budgetTier || brandOrProduct?.budget_tier || '').toLowerCase();
    if (tier === 'budgetary' || tier === 'budget' || tier === 'low') return true;
    return HOSPITALITY_EXCLUDED_BRANDS.has(cleanName);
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
    // Multi-range bedroom partners alongside Raha & Home Centre
    bedsAndAccommodation: ['Raha', 'Cloud Nine by Raha', 'Home Centre', 'Danube Home', 'West Elm'],
    storage: ['Home Centre', 'Danube Home', 'West Elm', 'NARBUTAS', 'Nurus', 'M&W', 'LAS', 'FREZZA'],
    steelStorage: ['Home Centre', 'Danube Home', 'West Elm', 'NARBUTAS', 'Nurus', 'M&W', 'LAS'],
    softSeating: ['B&T Design', 'Arper', 'Pedrali', 'FREZZA', 'Teknion ME', 'Dauphin', 'Raha', 'Nurus', 'NARBUTAS'],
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
        .filter((name) => !HOSPITALITY_EXCLUDED_BRANDS.has(String(name).toLowerCase().trim()))
        .filter((name) => !isBudgetBrand(name))
        .filter((name) => {
            const k = String(name).toLowerCase();
            if (seen.has(k)) return false;
            seen.add(k);
            return true;
        });
}

/** The note given to the AI matcher for hotel lines. */
export const HOSPITALITY_PROMPT_NOTE = 'HOTEL / HOSPITALITY FF&E: this line belongs to a hotel project. Match MID-TO-HIGH RANGE hospitality-grade upholstered or timber/veneered products from preferred makers (including Raha, Cloud Nine by Raha, Home Centre, and mid/high lines of Danube Home for bedroom furniture, or established contract makers). NEVER choose institutional steel/strip hostel beds, labour-camp bunk beds (e.g. HADID steel beds), IKEA, or Amazon unless explicitly requested. Name only a real product you know that maker sells; never make up a model name.';
