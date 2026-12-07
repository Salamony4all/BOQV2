/**
 * ┌─────────────────────────────────────────────────────────────────────────┐
 * │  Value Engineered Offer — Verified Live Product Image & Media Engine    │
 * └─────────────────────────────────────────────────────────────────────────┘
 * Discovers and verifies real high-resolution product photos directly from
 * manufacturer websites, IKEA Oman live API, OpenGraph tags, Architonic CDN,
 * and relevance-filtered product image indices.
 */

import axios from 'axios';
import * as cheerio from 'cheerio';
import { searchWebHtml } from './webSearchUtils.js';

const VERIFY_IMAGE_CACHE = new Map(); // url -> { ok, ts }
const VERIFY_CACHE_TTL_MS = 15 * 60 * 1000;

/**
 * Shared blocklist rejecting logos, stock clipart, news/editorial banners,
 * event posters, medical/NSFW sites, deprecated Architonic 502 CDN, and
 * generic brand/IKEA homepage promo banners.
 */
export const BAD_IMAGE_URL_RE = new RegExp([
    '\\.svg(\\?|$)',
    '\\/logo\\/',
    '\\/header\\/',
    'logo_|logo\\.',
    'favicon',
    'pixel',
    'avatar',
    'placehold\\.co',
    'img\\.architonic\\.com',
    'range-categorisation',
    'ph209667',
    '5da6eddb62fb86ab',
    'web_1200x630',
    '1200x630',
    'delivering[\\s_-]?what[\\s_-]?matters',
    'web[\\s_-]?cover',
    'social[\\s_-]?share',
    'default[\\s_-]?og',
    'og[\\s_-]?image',
    'home[\\s_-]?banner',
    'site[\\s_-]?banner',
    'brand[\\s_-]?cover',
    'heropage_homepage',
    'industry-tiles',
    'top-strip-banner',
    'free-gifts',
    'images\\/custom\\/homepage',
    'names\\.co',
    'cdn\\.strapline\\.io',
    'bizclikmedia',
    'vecteezy\\.com',
    'shutterstock\\.com',
    'istockphoto\\.com',
    'gettyimages\\.com',
    'dreamstime\\.com',
    '123rf\\.com',
    'freepik\\.com',
    'depositphotos\\.com',
    'alamy\\.com',
    'pngtree\\.com',
    'clipart',
    'allevents\\.in',
    'eventbrite\\.',
    'meetup\\.com',
    'breastcare',
    'before-and-after',
    'praying-hands',
].join('|'), 'i');

export function isBadOrOffDomainImageUrl(url) {
    if (!url || typeof url !== 'string' || !url.startsWith('http')) return true;
    return BAD_IMAGE_URL_RE.test(url);
}

function hasImageMagicBytes(buf) {
    if (!buf || buf.length < 12) return false;
    const isJpeg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    const isGif = buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38;
    const isWebp = buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46
        && buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50;
    const isIsoBmff = buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70;
    return isJpeg || isPng || isGif || isWebp || isIsoBmff;
}

/**
 * Validates if an image URL returns HTTP 200 with real raster image bytes (> 1.5KB)
 * and rejects HTML soft-404s, SVGs, logos, stock clipart, generic banners, and dead links.
 */
export async function verifyImageUrl(url, referer = '') {
    if (isBadOrOffDomainImageUrl(url)) return false;

    const cached = VERIFY_IMAGE_CACHE.get(url);
    if (cached && (Date.now() - cached.ts) < VERIFY_CACHE_TTL_MS) {
        return cached.ok;
    }

    const storeCache = (ok) => {
        if (VERIFY_IMAGE_CACHE.size >= 1200) {
            VERIFY_IMAGE_CACHE.delete(VERIFY_IMAGE_CACHE.keys().next().value);
        }
        VERIFY_IMAGE_CACHE.set(url, { ok, ts: Date.now() });
        return ok;
    };

    let refOrigin = '';
    try { refOrigin = new URL(referer || url).origin + '/'; } catch {}
    try {
        const res = await axios.get(url, {
            timeout: 5000,
            responseType: 'arraybuffer',
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
                ...(refOrigin ? { 'Referer': refOrigin } : {})
            }
        });
        const contentType = String(res.headers['content-type'] || '').toLowerCase();
        if (/(text\/html|application\/json|text\/plain|application\/xml|image\/svg)/i.test(contentType)) {
            return storeCache(false);
        }
        const buf = Buffer.isBuffer(res.data) ? res.data : Buffer.from(res.data || '');
        const len = buf.length;
        const looksLikeImage = contentType.startsWith('image/') || hasImageMagicBytes(buf);
        const ok = (res.status >= 200 && res.status < 400 && looksLikeImage && !contentType.includes('svg') && len > 1500 && (hasImageMagicBytes(buf) || contentType.startsWith('image/')));
        return storeCache(ok);
    } catch (e) {
        return storeCache(false);
    }
}

/**
 * Queries IKEA Oman's live catalog search API to retrieve a genuine, currently-sold
 * IKEA Oman product with its official studio photo, pipUrl, and real OMR price.
 */
export async function searchIkeaOmanProduct(query = '') {
    const cleanQ = String(query || '')
        .replace(/^IKEA\s+/i, '')
        .replace(/\|.*$/g, '')
        .replace(/\b(?:qty|unit|size|approx|each|nos|pcs)\b[:\s]*[\d.,x×*\-\s]*(?:cm|mm|m)?/gi, ' ')
        .replace(/[^a-zA-Z0-9À-ž\s-]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 72);
    if (!cleanQ || cleanQ.length < 2) return null;

    const tryQuery = async (q) => {
        const res = await axios.get(
            `https://sik.search.blue.cdtapps.com/om/en/search-result-page?q=${encodeURIComponent(q)}&types=PRODUCT&size=4&c=sr&v=20240110`,
            {
                timeout: 5500,
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                    'Accept': 'application/json',
                },
            }
        );
        const items = res.data?.searchResultPage?.products?.main?.items || [];
        return items.map(it => it?.product).filter(p => p && p.name && p.mainImageUrl && !isBadOrOffDomainImageUrl(p.mainImageUrl));
    };

    try {
        let products = await tryQuery(cleanQ);
        if (!products.length) {
            const shortQ = cleanQ.split(/\s+/).slice(0, 3).join(' ');
            if (shortQ && shortQ !== cleanQ) products = await tryQuery(shortQ);
        }
        if (!products.length) return null;

        // Score candidates against query tokens so "pendant lamp" prefers a pendant lamp over a floor lamp
        const qToks = cleanQ.toLowerCase().split(/\s+/).filter(w => w.length >= 3);
        let best = products[0];
        let bestScore = -1;
        for (const p of products) {
            const hay = `${p.name || ''} ${p.typeName || ''} ${p.itemMeasureReferenceText || ''}`.toLowerCase();
            let score = 0;
            for (const t of qToks) {
                if (hay.includes(t)) score += 3;
            }
            if (/images\/products\//i.test(p.mainImageUrl || '')) score += 2;
            if (score > bestScore) {
                bestScore = score;
                best = p;
            }
        }
        if (!best) return null;

        const fullModel = [best.name, best.typeName].filter(Boolean).join(' — ');
        const measure = best.itemMeasureReferenceText ? ` (${best.itemMeasureReferenceText})` : '';
        return {
            brand: 'IKEA',
            code: best.itemNoGlobal || best.id || 'IKEA-OM',
            model: `${fullModel}${measure}`.trim(),
            price: parseFloat(best.salesPrice?.numeral) || 0,
            currency: best.salesPrice?.currencyCode || 'OMR',
            imageUrl: best.mainImageUrl,
            websiteUrl: best.pipUrl || `https://www.ikea.com/om/en/search/?q=${encodeURIComponent(best.name)}`,
            description: `IKEA ${best.name} ${best.typeName || ''}${measure} — Official IKEA Oman catalog item${best.salesPrice?.numeral ? ` (${best.salesPrice.numeral} ${best.salesPrice.currencyCode || 'OMR'})` : ''}.`.replace(/\s+/g, ' ').trim(),
        };
    } catch {
        return null;
    }
}

const TRUSTED_PRODUCT_IMAGE_HOSTS_RE = /(?:ikea\.com\/.*\/images\/products\/|media\.architonic\.com|archiproducts\.com|archello\.com|narbutas\.com\/wp-content\/uploads|rahaoman\.com\/wp-content\/uploads|hadid\.com\/assets\/img\/products|media\.homecentre\.com|assets\.danubehome\.com|lg\.com\/content\/dam|media\.us\.lg\.com|prod-cdn\.omc\.osim\.com|akinoncloudcdn\.com|samsung\.com|bosch-home\.|bobrick\.com|nespresso\.com|supabase\.co\/storage|m\.media-amazon\.com|f\.nooncdn\.com)/i;

function scoreImageCandidate(url, cleanBrand, cleanModel) {
    if (isBadOrOffDomainImageUrl(url)) return -999;
    const low = url.toLowerCase();
    let score = 0;

    if (TRUSTED_PRODUCT_IMAGE_HOSTS_RE.test(low)) score += 12;

    const brandSlug = cleanBrand.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (brandSlug.length >= 3 && low.includes(brandSlug)) score += 10;

    const stopWords = new Set(['the', 'and', 'for', 'with', 'product', 'official', 'photo', 'chair', 'table', 'desk', 'sofa', 'lamp', 'light', 'white', 'black', 'grey', 'gray', 'wood', 'metal', 'steel', 'fabric', 'size', 'series', 'collection', 'furniture']);
    const modelTokens = cleanModel.toLowerCase().split(/[^a-z0-9]+/).filter(t => t.length >= 3 && !stopWords.has(t));
    let tokenHits = 0;
    for (const tok of modelTokens) {
        if (low.includes(tok)) {
            score += 6;
            tokenHits++;
        }
    }

    // Penalize generic blog/news/forum paths
    if (/\/(news|blog|article|press|event|events|clinic|medical|scar|health|forum|wiki)\//i.test(low)) {
        score -= 20;
    }

    return { score, tokenHits, isTrustedHost: TRUSTED_PRODUCT_IMAGE_HOSTS_RE.test(low), hasBrandSlug: brandSlug.length >= 3 && low.includes(brandSlug) };
}

/**
 * Searches and verifies genuine high-resolution product photos.
 */
export async function fetchLiveProductImage(brand, model, directUrl = '') {
    if (!brand && !model && !directUrl) return '';

    const cleanBrand = (brand || '').replace(/[^a-zA-Z0-9 &']/g, ' ').replace(/\s+/g, ' ').trim();
    const cleanModel = (model || '').replace(/[^a-zA-Z0-9 \-./]/g, ' ').replace(/\s+/g, ' ').trim();

    // 0. Fast-path IKEA Oman live official API so IKEA products NEVER grab promo banners or news images
    if (/^ikea$/i.test(cleanBrand) && cleanModel) {
        const ikeaHit = await searchIkeaOmanProduct(cleanModel);
        if (ikeaHit?.imageUrl && await verifyImageUrl(ikeaHit.imageUrl, ikeaHit.websiteUrl)) {
            return ikeaHit.imageUrl;
        }
    }

    // 1. If direct reference URL is supplied, scrape OpenGraph / Schema / Gallery elements
    if (directUrl && directUrl.startsWith('http')) {
        try {
            const pageRes = await axios.get(directUrl, {
                timeout: 8000,
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8'
                }
            });
            if (pageRes.status === 200 && pageRes.data) {
                const $ = cheerio.load(pageRes.data);

                const ogImg = $('meta[property="og:image:secure_url"]').attr('content') ||
                              $('meta[property="og:image:url"]').attr('content') ||
                              $('meta[property="og:image"]').attr('content') ||
                              $('meta[name="og:image"]').attr('content') ||
                              $('meta[name="twitter:image"]').attr('content') ||
                              $('meta[property="twitter:image"]').attr('content') ||
                              $('link[rel="image_src"]').attr('href');

                if (ogImg) {
                    const fullOg = ogImg.startsWith('http') ? ogImg : new URL(ogImg, directUrl).href;
                    if (!isBadOrOffDomainImageUrl(fullOg) && await verifyImageUrl(fullOg, directUrl)) {
                        return fullOg;
                    }
                }

                // Check page image gallery elements (including picture source / srcset / data-zoom-image)
                const candidateImages = [];
                $('.product-cover img, .js-qv-product-cover, img.wp-post-image, .woocommerce-product-gallery__image img, .product-images img, .product-gallery img, .gallery img, img[itemprop="image"], .main-image img, picture source[srcset], main img, img').each((_, el) => {
                    const srcset = $(el).attr('data-srcset') || $(el).attr('srcset') || '';
                    const lastSrcset = srcset ? (srcset.split(',').pop() || '').trim().split(/\s+/)[0] : '';
                    const src = $(el).attr('data-zoom-image') || $(el).attr('data-large_image') || lastSrcset || $(el).attr('data-src') || $(el).attr('data-lazy-src') || $(el).attr('src');
                    if (src) candidateImages.push(src);
                });

                const nextData = $('script#__NEXT_DATA__').html() || '';
                if (nextData) {
                    const nextImgs = nextData.match(/https?:\/\/[^"'\s\\]+\.(?:jpe?g|png|webp)(?:\?[^"'\s\\]*)?/gi) || [];
                    candidateImages.push(...nextImgs.slice(0, 8));
                }

                for (const imgSrc of candidateImages) {
                    try {
                        const fullSrc = imgSrc.startsWith('http') ? imgSrc : new URL(imgSrc, directUrl).href;
                        if (!isBadOrOffDomainImageUrl(fullSrc) && await verifyImageUrl(fullSrc, directUrl)) {
                            return fullSrc;
                        }
                    } catch { /* ignore malformed URL */ }
                }
            }
        } catch (e) {}
    }

    // 2. Relevance-scored Web Image Query via Bing Image index (Architonic / Manufacturer / Commercial Equipment CDN)
    const altBrand = (cleanBrand.toLowerCase() === 'moonako' ? 'Moodie' : (cleanBrand.toLowerCase() === 'moodie' ? 'Moonako' : ''));
    const isMarketplaceBrand = /^(amazon|noon|ikea|home\s*centre|homecenter)$/i.test(cleanBrand);
    const isCommercialEquipOrAcc = isMarketplaceBrand
        || /^(bobrick|bubrick|mediclinics|franke|dolphin\s*solutions|dolphin|bradley|dyson|tork|koala\s*kare|nespresso|bosch|siemens|lg|samsung|miele|teka|smeg|breville|de'?longhi|bunn|bravilor(?:\s*bonamat)?|jura|la\s*marzocco|whirlpool|electrolux|midea|panasonic|philips|fellowes|scotsman|osim|super\s*general)$/i.test(cleanBrand)
        || /\b(refrigerator|fridge|freezer|coffee\s*(?:machine|maker|brewer)|espresso|nespresso|aguila|microwave|dishwasher|water\s*(?:dispenser|cooler|boiler)|kettle|ice\s*maker|shredder|massage\s*chair|soap\s*dispenser|towel\s*dispenser|hand\s*dryer|toilet\s*(?:tissue|paper|roll)|grab\s*bar|sanitary\s*napkin|robe\s*hook|baby\s*changing|power\s*strip|surge\s*protector|monitor\s*arm|cable\s*grommet|whiteboard|waste\s*bin|pedal\s*bin|utility\s*cart|service\s*cart|trolley)\b/i.test(`${cleanBrand} ${cleanModel}`);

    const modelAlreadyHasBrand = cleanBrand && cleanModel.toLowerCase().startsWith(cleanBrand.toLowerCase() + ' ');
    const combinedEquipQuery = modelAlreadyHasBrand ? cleanModel : `${cleanBrand} ${cleanModel}`.trim();

    const searchQueries = /^ikea$/i.test(cleanBrand)
        ? [
            `site:ikea.com "${cleanModel.replace(/^IKEA\s+/i, '')}"`,
            `${combinedEquipQuery} product`
        ]
        : (isMarketplaceBrand
            ? [
                `${cleanModel} product`,
                cleanModel
            ]
            : (isCommercialEquipOrAcc
                ? [
                    combinedEquipQuery,
                    `${combinedEquipQuery} product`
                ]
                : [
                    `"${cleanBrand}" "${cleanModel}" furniture product site:architonic.com OR site:archiproducts.com OR site:archello.com`,
                    `${cleanBrand} ${cleanModel} official product photo`,
                    `${cleanBrand} ${cleanModel} contract furniture`,
                    ...(altBrand ? [`${altBrand} ${cleanModel} furniture`] : [])
                ]));

    for (const query of searchQueries) {
        try {
            const bingUrl = `https://www.bing.com/images/search?q=${encodeURIComponent(query)}&form=HDRSC2&first=1`;
            const res = await axios.get(bingUrl, {
                timeout: 5000,
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8'
                }
            });
            if (res.status === 200 && res.data) {
                const rawMatches = res.data.match(/murl&quot;:&quot;(https?:(?:\\\/\\\/|\/\/)[^&]+)&quot;/g) ||
                                   res.data.match(/"murl":"(https?:(?:\\\/\\\/|\/\/)[^"]+)"/g) || [];
                const ranked = rawMatches
                    .slice(0, 14)
                    .map((match) => {
                        const url = match.replace(/murl&quot;:&quot;/, '').replace(/&quot;$/, '').replace(/"murl":"/, '').replace(/"$/, '').replace(/\\\//g, '/');
                        const meta = scoreImageCandidate(url, cleanBrand, cleanModel);
                        return { url, ...(typeof meta === 'object' ? meta : { score: -999, tokenHits: 0, isTrustedHost: false, hasBrandSlug: false }) };
                    })
                    .filter((c) => {
                        if (c.score < 0) return false;
                        // Require at least one relevance signal (trusted host, brand slug, or model token)
                        // so totally unrelated off-domain pages (medical clinics, event posters, clipart) never slip through!
                        if (!isMarketplaceBrand && !c.isTrustedHost && !c.hasBrandSlug && c.tokenHits === 0) return false;
                        return true;
                    })
                    .sort((a, b) => b.score - a.score);

                for (const cand of ranked.slice(0, 6)) {
                    if (await verifyImageUrl(cand.url)) {
                        return cand.url;
                    }
                }
            }
        } catch (e) {}
    }

    // 3. Zero-LLM DuckDuckGo HTML fallback -> scrape og:image from Architonic / official product page
    if ((cleanBrand || isMarketplaceBrand) && cleanModel) {
        try {
            const ddgQuery = isMarketplaceBrand
                ? `"${cleanModel}" product`
                : (isCommercialEquipOrAcc
                    ? `"${cleanBrand}" "${cleanModel}" product`
                    : `"${cleanBrand}" "${cleanModel}" (site:architonic.com OR site:archiproducts.com OR furniture)`);
            const ddgHits = await searchWebHtml(ddgQuery, 4);
            for (const hit of ddgHits) {
                if (!hit?.url || !/^https?:\/\//i.test(hit.url) || isBadOrOffDomainImageUrl(hit.url)) continue;
                try {
                    const pageRes = await axios.get(hit.url, {
                        timeout: 5000,
                        headers: {
                            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
                        }
                    });
                    if (pageRes.status === 200 && typeof pageRes.data === 'string') {
                        const $ = cheerio.load(pageRes.data);
                        const ogImg = $('meta[property="og:image"]').attr('content') ||
                                      $('meta[name="og:image"]').attr('content') ||
                                      $('meta[name="twitter:image"]').attr('content') ||
                                      $('meta[property="twitter:image"]').attr('content');
                        if (ogImg) {
                            const fullOg = ogImg.startsWith('http') ? ogImg : new URL(ogImg, hit.url).href;
                            const meta = scoreImageCandidate(fullOg, cleanBrand, cleanModel);
                            const okRel = typeof meta === 'object' && meta.score >= 0 && (isMarketplaceBrand || meta.isTrustedHost || meta.hasBrandSlug || meta.tokenHits > 0);
                            if (okRel && await verifyImageUrl(fullOg, hit.url)) {
                                return fullOg;
                            }
                        }
                    }
                } catch { /* try next hit */ }
            }
        } catch { /* ignore */ }
    }

    return '';
}

/**
 * Sanitizes LLM descriptions to remove conversational apologies, user-prompt repetitions, or search preamble.
 */
export function cleanTechnicalDescription(desc, brand = '', model = '') {
    if (!desc || typeof desc !== 'string') {
        return `${brand} ${model} commercial contract specification. Designed for high-traffic commercial and hospitality spaces.`.trim();
    }

    let cleaned = desc
        .replace(/^(The user specified|I was unable to|I cannot fulfill|Specifications for|Due to the lack of|According to the search|As described by|The provided link|While specific dimensions).*?(\. |\n|$)/gim, '')
        .replace(/(However, |Note that |Please note that |The search results also indicate).*?(\. |\n|$)/gim, '')
        .replace(/`{1,3}[a-z]*\n?/gi, '')
        .replace(/[*_#]/g, '')
        .trim();

    if (cleaned.length < 20) {
        return `${brand} ${model} commercial contract specification. High-durability architectural construction with premium finish.`.trim();
    }

    return cleaned;
}
