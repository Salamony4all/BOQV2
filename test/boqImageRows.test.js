// Pairing a BOQ PDF's pictures with its rows (server/utils/boqImageRows.js): a row keeps all
// its pictures, and a row with two never pushes the later rows' pictures down.
import assert from 'node:assert/strict';
import { imagesBySerialRow, imageRowGroups, pairRowImages, imageCell } from '../server/utils/boqImageRows.js';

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

console.log(`boq image rows: ${passed} checks passed`);
