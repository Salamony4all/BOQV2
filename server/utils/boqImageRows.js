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

/** The image cell of a row: all its pictures, the first as the main one. */
export function imageCell(urls = []) {
    return urls.length
        ? { value: '', image: { url: urls[0] }, images: urls.map((url) => ({ url })) }
        : { value: '', image: null };
}
