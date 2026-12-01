// Pairing a BOQ PDF's pictures with its rows (server/utils/boqImageRows.js): a row keeps all
// its pictures, and a row with two never pushes the later rows' pictures down.
import assert from 'node:assert/strict';
import { imagesBySerialRow, imageRowGroups, pairRowImages, pairRowsByAnchors, imageCell } from '../server/utils/boqImageRows.js';

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log(`  ok ${name}`); };

const pic = (url, top, x = 100, h = 80) => ({ url, top, bottom: top + h, x });
// The live BOQ: 1 rubber flooring, 2 dining table (table + chair pictures side by side),
// 3 three-seater, 4 high-back chair, 5 stool; serial numbers mid-row, rows 120 pt apart.
const anchors = [1, 2, 3, 4, 5].map((n) => ({ sn: String(n), y: 100 + (n - 1) * 120 + 40 }));
const pictures = [
    pic('rubber', 100),
    pic('table', 220, 100), pic('chair', 220, 190),
    pic('three-seater', 340),
    pic('high-back', 460),
    pic('stool', 580),
];
const items = [1, 2, 3, 4, 5].map((n) => ({ sn: String(n), hasImage: true }));

check('every picture goes to its S.N row, and a row keeps both of its pictures', () => {
    const rows = imagesBySerialRow(pictures, anchors);
    assert.deepEqual(rows.get('2').map((p) => p.url), ['table', 'chair']);
    assert.deepEqual(rows.get('3').map((p) => p.url), ['three-seater']);
    assert.deepEqual(rows.get('5').map((p) => p.url), ['stool']);
});

check('rows after a two-picture row keep their own pictures', () => {
    const page = { bySerial: imagesBySerialRow(pictures, anchors), groups: imageRowGroups(pictures) };
    assert.deepEqual(pairRowImages(items, [page]), [['rubber'], ['table', 'chair'], ['three-seater'], ['high-back'], ['stool']]);
});

check('without serial numbers, pictures sharing a row band still go together', () => {
    const page = { bySerial: new Map(), groups: imageRowGroups(pictures) };
    assert.deepEqual(pairRowImages(items, [page]), [['rubber'], ['table', 'chair'], ['three-seater'], ['high-back'], ['stool']]);
});

check('a row the model says has no picture takes none, and the next row is not shifted', () => {
    const page = { bySerial: new Map(), groups: imageRowGroups(pictures.filter((p) => p.url !== 'rubber')) };
    const its = [{ sn: '1', hasImage: false }, ...items.slice(1)];
    assert.deepEqual(pairRowImages(its, [page]), [[], ['table', 'chair'], ['three-seater'], ['high-back'], ['stool']]);
});

check('a serial number on two pages is taken page by page', () => {
    const p1 = { bySerial: new Map([['1', [pic('a', 0)]]]), groups: [] };
    const p2 = { bySerial: new Map([['1', [pic('b', 0)]]]), groups: [] };
    assert.deepEqual(pairRowImages([{ sn: '1' }, { sn: '1' }], [p1, p2]), [['a'], ['b']]);
});

check('the image cell carries all pictures, the first as the main one', () => {
    assert.deepEqual(imageCell(['x', 'y']), { value: '', image: { url: 'x' }, images: [{ url: 'x' }, { url: 'y' }] });
    assert.deepEqual(imageCell([]), { value: '', image: null });
});

// The built-in extractor's way, on the live PDF's layout (AL MAZYOUNAH page 1): S.N words on
// the left, the dining table's two pictures (top 277 and 322) both in row 2's band.
const w = (str, x, y) => ({ str, x, y });
const page1 = {
    headerY: 161,
    words: [w('S.N', 40, 165), w('Description', 200, 165),
        w('1', 50, 232), w('Rubber', 200, 232), w('flooring', 240, 232),
        w('2', 50, 316), w('Dining', 200, 316), w('table', 240, 316),
        w('3', 50, 400), w('Three', 200, 400), w('seater', 240, 400),
        w('4.', 50, 479), w('High', 200, 479), w('back', 240, 479)],
    images: [pic('rubber', 210, 100, 50), pic('table', 277, 100, 30), pic('chair', 322, 100, 30), pic('three-seater', 376, 100, 50), pic('high-back', 448, 100, 60)],
};
const aiItems = [
    { sn: '1', description: 'Rubber flooring' },
    { sn: '2', description: 'Dining table with chairs' },
    { sn: '3', description: 'Three seater sofa' },
    { sn: '4', description: 'High back chair' },
];

check('rows found by S.N words keep every picture in their band (built-in pairing)', () => {
    assert.deepEqual(pairRowsByAnchors(aiItems, [page1]), [['rubber'], ['table', 'chair'], ['three-seater'], ['high-back']]);
});

check('a row with no S.N on the page is found by its description words', () => {
    // As on the live page, a description starts at its row's top line (S.N is mid-row).
    const rowTop = { 232: 222, 316: 297, 400: 380, 479: 454 };
    const noSn = { ...page1, words: page1.words.filter((x) => !/^\d/.test(x.str)).map((x) => ({ ...x, y: rowTop[x.y] ?? x.y })) };
    assert.deepEqual(pairRowsByAnchors(aiItems, [noSn]), [['rubber'], ['table', 'chair'], ['three-seater'], ['high-back']]);
});

check('two rows with the same wording each keep their own picture (rows 6 and 7 of the live PDF)', () => {
    // Reading order as mupdf gives it: each row's S.N block, then its origin line ABOVE the S.N.
    const page = {
        headerY: 161,
        words: [w('5', 68, 555), w('FAR', 89, 526), w('EAST', 105, 526), w('STOOL', 200, 540),
            w('6', 68, 625), w('LOCAL', 89, 593), w('UAE', 116, 593), w('OPEN', 200, 610), w('STORAGE', 223, 610),
            w('7', 68, 695), w('LOCAL', 89, 666), w('UAE', 116, 666), w('OPEN', 200, 676), w('STORAGE', 223, 676)],
        images: [pic('stool', 532, 100, 50), pic('shelves-6', 603, 100, 50), pic('shelves-7', 673, 100, 50)],
    };
    const rows = [
        { sn: '5', description: 'FAR EAST - STOOL (N)' },
        { sn: '6', description: 'LOCAL UAE - OPEN STORAGE SHELVES' },
        { sn: '7', description: 'LOCAL UAE - OPEN STORAGE SHELVES' },
    ];
    assert.deepEqual(pairRowsByAnchors(rows, [page]), [['stool'], ['shelves-6'], ['shelves-7']]);
    // Same without serial numbers: the second "LOCAL UAE" row is found below the first.
    assert.deepEqual(pairRowsByAnchors(rows.map((r) => ({ ...r, sn: '' })), [page]), [['stool'], ['shelves-6'], ['shelves-7']]);
});

check('no row found anywhere hands back null (caller falls back)', () => {
    assert.equal(pairRowsByAnchors([{ sn: '99', description: 'zzzz' }], [{ ...page1, words: [] }]), null);
});

console.log(`boq image rows: ${passed} checks passed`);
