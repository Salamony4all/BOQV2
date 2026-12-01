/**
 * Pairing a BOQ PDF's pictures with its rows (the hosted AI table reader).
 *
 * A row may carry several pictures (a dining table and its chair, a sofa from two
 * angles). Before, each S.N kept only its last picture and the fallback handed one
 * picture to each row in turn, so a row with two pictures pushed every later row's
 * picture down by one (the 3-seater's picture on the high-back chair, the chair's on
 * the stool). Now every picture goes to the row it sits in, and a row keeps them all.
 *
 * A picture is { top, bottom, x, url } in page points (y down); an S.N anchor is
 * { sn, y } (the middle of the serial number's line).
 */

/** Most pictures kept for one row. */
export const MAX_ROW_IMAGES = 6;

/**
 * The page's pictures grouped by the S.N row they sit in. A row runs from halfway to
 * the previous serial number to halfway to the next (the last row a typical row
 * height further), so a tall picture or two side by side stay with their row.
 * Returns Map<sn, picture[]>, each list top to bottom, then left to right.
 */
export function imagesBySerialRow(images = [], anchors = []) {
    const out = new Map();
    if (!images.length || !anchors.length) return out;
    const rows = [...anchors].sort((a, b) => a.y - b.y);
    const gaps = rows.slice(1).map((a, i) => a.y - rows[i].y).filter((g) => g > 0).sort((a, b) => a - b);
    const typical = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 150;
    for (const img of images) {
        const cy = (img.top + img.bottom) / 2;
        for (let i = 0; i < rows.length; i++) {
            const lo = i === 0 ? -Infinity : (rows[i - 1].y + rows[i].y) / 2;
            const hi = i === rows.length - 1 ? rows[i].y + Math.max(typical, 150) : (rows[i].y + rows[i + 1].y) / 2;
            if (cy >= lo && cy < hi) {
                const sn = rows[i].sn;
                if (!out.has(sn)) out.set(sn, []);
                out.get(sn).push(img);
                break;
            }
        }
    }
    for (const list of out.values()) list.sort((a, b) => (a.top - b.top) || (a.x - b.x));
    return out;
}

/**
 * Pictures grouped by the row band they share (vertical overlap of at least half the
 * smaller picture): the fallback when the page has no serial numbers to anchor to.
 * Each group is one row's pictures, left to right; groups top to bottom.
 */
export function imageRowGroups(images = []) {
    const groups = [];
    for (const img of [...images].sort((a, b) => a.top - b.top)) {
        const g = groups[groups.length - 1];
        const overlap = g ? Math.min(g.bottom, img.bottom) - Math.max(g.top, img.top) : -1;
        if (g && overlap > 0.5 * Math.min(img.bottom - img.top, g.bottom - g.top)) {
            g.items.push(img);
            g.bottom = Math.max(g.bottom, img.bottom);
        } else {
            groups.push({ top: img.top, bottom: img.bottom, items: [img] });
        }
    }
    return groups.map((g) => g.items.sort((a, b) => a.x - b.x));
}

/**
 * Each item's pictures (urls): by its S.N on the pages (a serial number used on two
 * pages is taken page by page), else, for an item the model says has a picture, the
 * next unused row group. `pages` is [{ bySerial: Map<sn, picture[]>, groups: picture[][] }].
 */
export function pairRowImages(items = [], pages = []) {
    const usedSerial = new Set();
    const usedUrls = new Set();
    // Pictures sitting in a serial number's row belong to that row only: the fallback never takes them.
    const anchored = new Set(pages.flatMap((p) => [...(p.bySerial?.values() || [])].flat().map((img) => img.url)));
    // Groups of pictures with no serial number of their own, not yet given out, in page order.
    const pending = () => pages.flatMap((p) => p.groups || [])
        .map((g) => g.filter((img) => !anchored.has(img.url)))
        .filter((g) => g.length && g.every((img) => !usedUrls.has(img.url)));
    return items.map((item) => {
        const sn = item?.sn != null && String(item.sn).trim() !== '' ? String(item.sn).trim().replace(/\.$/, '') : null;
        let found = null;
        if (sn) {
            for (let p = 0; p < pages.length && !found; p++) {
                const key = `${p}_${sn}`;
                if (!usedSerial.has(key) && pages[p].bySerial?.has(sn)) {
                    usedSerial.add(key);
                    found = pages[p].bySerial.get(sn);
                }
            }
        }
        if (!found && item?.hasImage) {
            const next = pending()[0];
            if (next) found = next;
        }
        const urls = [...new Set((found || []).map((img) => img.url))].slice(0, MAX_ROW_IMAGES);
        urls.forEach((u) => usedUrls.add(u));
        return urls;
    });
}

const norm = (s) => String(s || '').replace(/[^a-z0-9]/gi, '').toLowerCase();

/**
 * The built-in extractor's pairing, for the AI table: find each row on the page by its
 * serial number (a word on the left, x < 150) or, failing that, its description's first
 * two significant words; fill gaps between found rows; then give each picture to the row
 * whose band holds its middle (a band starts just above its row's anchor and ends just
 * above the next one), so a row keeps every picture beside it.
 * `pages` is [{ words: [{ str, x, y }] (reading order), images: [{ top, bottom, x, url }], headerY }].
 * Returns null when no row could be found on any page (the caller falls back).
 */
export function pairRowsByAnchors(items = [], pages = []) {
    const anchors = items.map(() => null); // { page, y }
    // cur: where the last row was found (page, word index, y). A row is looked for after it and,
    // on the same page, below it: two rows with the same wording (6 and 7 "LOCAL UAE - OPEN
    // STORAGE ...") must not both land on the first one's text.
    let cur = { page: 0, idx: -1, y: -Infinity };
    items.forEach((item, i) => {
        const sn = norm(item?.sn);
        const desc = String(item?.description || '').split(/\s+/).map(norm).filter((w) => w.length > 3);
        for (let p = cur.page; p < pages.length && !anchors[i]; p++) {
            const words = pages[p].words || [];
            const samePage = p === cur.page;
            const start = samePage ? cur.idx + 1 : 0;
            const minY = samePage ? cur.y + 5 : -Infinity;
            const ok = (w) => (pages[p].headerY == null || pages[p].headerY < 0 || w.y >= pages[p].headerY - 10) && w.y > minY;
            let hit = -1;
            // 1. Its serial number on the left: the surest anchor, so it is looked for first.
            if (sn) {
                for (let k = 0; k < words.length; k++) {
                    const w = words[k];
                    if (ok(w) && w.x < 150 && norm(w.str) === sn) { hit = k; break; }
                }
            }
            // 2. Else its description's first two significant words, after and below the last row.
            if (hit < 0 && desc.length) {
                for (let k = start; k < words.length && hit < 0; k++) {
                    if (!ok(words[k]) || norm(words[k].str) !== desc[0]) continue;
                    if (desc.length === 1) { hit = k; break; }
                    for (let n = k + 1; n < Math.min(words.length, k + 6); n++) {
                        if (norm(words[n].str) === desc[1]) { hit = k; break; }
                    }
                }
            }
            if (hit >= 0) {
                // A serial number sits mid-row; a description's first words sit at the row's top.
                const bySn = !!sn && norm(words[hit].str) === sn && words[hit].x < 150;
                anchors[i] = { page: p, y: words[hit].y, top: !bySn };
                cur = { page: p, idx: hit, y: words[hit].y };
            }
        }
    });
    if (!anchors.some(Boolean)) return null;

    // Rows not found: between two found rows on one page, in proportion; after the last found one, a row further on.
    for (let i = 0; i < anchors.length; i++) {
        if (anchors[i]) continue;
        let a = i - 1; while (a >= 0 && !anchors[a]) a--;
        let b = i + 1; while (b < anchors.length && !anchors[b]) b++;
        const A = a >= 0 ? anchors[a] : null;
        const B = b < anchors.length ? anchors[b] : null;
        if (A && B && A.page === B.page) anchors[i] = { page: A.page, y: A.y + (B.y - A.y) * (i - a) / (b - a), guessed: true };
        else if (A && (!B || B.page !== A.page)) anchors[i] = { page: A.page, y: A.y + (i - a) * 100, guessed: true };
        else if (B) anchors[i] = { page: B.page, y: Math.max(0, B.y - (b - i) * 100), guessed: true };
    }

    const out = items.map(() => []);
    pages.forEach((page, p) => {
        const rows = anchors.map((a, i) => (a && a.page === p ? { i, y: a.y, top: a.top } : null)).filter(Boolean).sort((x, y) => x.y - y.y);
        if (!rows.length || !(page.images || []).length) return;
        const gaps = rows.slice(1).map((r, k) => r.y - rows[k].y).filter((g) => g > 0).sort((x, y) => x - y);
        const typical = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 120;
        // How far above its anchor a row starts: a mid-row S.N about half a row (≤ 45 pt),
        // a top-of-row description line only a little.
        const lead = (r) => (r.top ? Math.min(12, typical / 4) : Math.min(45, typical / 2));
        const bands = rows.map((r, k) => ({
            i: r.i,
            y: r.y,
            lo: k === 0 ? -Infinity : r.y - lead(r),
            hi: k === rows.length - 1 ? r.y + Math.max(typical, 600) : rows[k + 1].y - lead(rows[k + 1]),
        }));
        for (const img of [...page.images].sort((x, y) => (x.top - y.top) || (x.x - y.x))) {
            const cy = (img.top + img.bottom) / 2;
            let band = bands.find((b) => cy >= b.lo && cy < b.hi);
            if (!band) band = bands.reduce((best, b) => (Math.abs(b.y - cy) < Math.abs(best.y - cy) ? b : best), bands[0]);
            if (out[band.i].length < MAX_ROW_IMAGES) out[band.i].push(img.url);
        }
    });
    return out;
}

/** The image cell of a row: all its pictures, the first as the main one. */
export function imageCell(urls = []) {
    return urls.length
        ? { value: '', image: { url: urls[0] }, images: urls.map((url) => ({ url })) }
        : { value: '', image: null };
}
