// Which sheets of a plan PDF the AI reads and which ones Design & Build measures
// (server/utils/planSheets.js). Pure: sheets are written out as the survey returns them.
import assert from 'node:assert/strict';
import {
  lineRole,
  sheetTitles,
  sheetRole,
  sheetLevels,
  commonLines,
  chooseAiSheets,
  chooseGeometrySheets,
} from '../server/utils/planSheets.js';

let passed = 0;
const check = (name, fn) => {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
};

check('a title line names its kind of drawing', () => {
  const cases = {
    'GROUND FLOOR PLAN': 'plan',
    '12TH FLOOR - PG OFFICE PLAN- FURNITURE LAYOUT': 'furniture-plan',
    'FIRST FLOOR REFLECTED CEILING PLAN': 'rcp',
    'LEVEL 03 FLOOR PLAN AND RCP': 'plan',
    'LEVEL 03 DEMOLITION PLAN AND RCP': 'existing',
    'DOOR & WINDOW SCHEDULE': 'schedule',
    'ELEVATION 01': 'detail',
    'FIRST FLOOR PLAN RESTROOM LAYOUT': 'detail',
    'LEVEL 3 FINISH PLAN, SCHEDULE & LEGEND': 'finishes',
    'GENERAL NOTES': 'cover',
    'KEY PLAN': 'cover',
    'DRAWING LIST - COMBINED': 'cover',
    'ROOF PLAN': 'site',
    'Second Floor Life Safety Plan': 'services',
    'RECEPTION COUNTER ELEVATIONS': 'joinery',
  };
  for (const [t, role] of Object.entries(cases)) assert.equal(lineRole(t), role, t);
  assert.equal(lineRole('AQUATIC INVESTMENTS EXCELLENCE LLC'), null);
});

check('titles: the largest naming lines, view labels under a bigger box heading included', () => {
  const lines = [
    { text: 'NEW WORK LEGEND:', size: 24 },
    { text: 'FIRST FLOOR PLAN', size: 20 },
    { text: 'ROOM FINISH SCHEDULE', size: 11 },
    { text: 'Refer to the reflected ceiling plan for lighting.', size: 11 },
  ];
  assert.deepEqual(sheetTitles(lines), ['NEW WORK LEGEND:', 'FIRST FLOOR PLAN']);
  assert.equal(sheetRole(sheetTitles(lines)).role, 'plan', 'a plan sheet with a legend is a plan');
});

check('a sentence of notes is no title, whatever words it holds', () => {
  const lines = [
    { text: 'General Notes', size: 12 },
    { text: 'Application of wall finishes and paint.', size: 12 },
    { text: 'Preparation of the floor finish to the setting out plan.', size: 12 },
  ];
  assert.deepEqual(sheetTitles(lines), ['General Notes']);
  assert.equal(sheetRole(sheetTitles(lines)).role, 'cover');
});

check('the title block names no sheet; a floor shown on several sheets still does', () => {
  const sheet = (own) => [{ text: 'ACCOMMODATION LAYOUT FOR AQUINEX', size: 18 }, { text: 'FIRST FLOOR PLAN', size: 20 }, ...own];
  const set = [sheet([]), sheet([]), sheet([{ text: 'ELEVATION 01', size: 20 }]), [{ text: 'ACCOMMODATION LAYOUT FOR AQUINEX', size: 18 }, { text: 'SECTION 01', size: 20 }]];
  const common = commonLines(set);
  assert.ok(common.all.has('accommodation layout for aquinex'));
  assert.ok(!common.all.has('first floor plan'), 'on three sheets of four: not a title block');
  assert.deepEqual(sheetTitles(set[3], common), ['SECTION 01']);
  assert.deepEqual(sheetTitles(set[0], common), ['FIRST FLOOR PLAN']);
});

check('a bare PLAN beside elevations is the plan view of a detail; an item sheet is joinery', () => {
  assert.equal(sheetRole(['PLAN', 'ELEVATION A', 'ELEVATION B']).role, 'detail');
  assert.equal(sheetRole(['PLAN', 'ELEVATION A'], 'CABINET LOCATION "WALK WAY CORRIDOR" QTY:11').role, 'joinery');
  assert.equal(sheetRole(['ENLARGED', 'PLANS']).role, 'detail');
  assert.equal(sheetRole(['GROUND FLOOR PLAN', 'TOILET SECTION 01']).detailViews, true);
});

check('levels: each floor a title names', () => {
  assert.deepEqual(sheetLevels(['GROUND FLOOR PLAN']), ['g']);
  assert.deepEqual(sheetLevels(['FIRST FLOOR PLAN', 'SECOND FLOOR PLAN', 'BASEMENT PLAN']), ['1', '2', 'b']);
  assert.deepEqual(sheetLevels(['12TH FLOOR - PG OFFICE PLAN']), ['12']);
  assert.deepEqual(sheetLevels(['LEVEL 03 FLOOR PLAN AND RCP']), ['3']);
  assert.deepEqual(sheetLevels(['PROPOSED INTERIOR LAYOUT']), []);
});

const S = (index, role, extra = {}) => ({ index, role, titles: extra.titles || [], roomWords: extra.roomWords || 0, levels: extra.levels || [], detailViews: !!extra.detailViews, strokes: null });

check('the AI reads plans first, then what the scope wants, at most six sheets', () => {
  const set = [S(0, 'cover'), S(1, 'plan', { levels: ['g'] }), S(2, 'plan', { levels: ['1'] }), S(3, 'site'), S(4, 'detail'), S(5, 'detail'), S(6, 'rcp'), S(7, 'schedule', { titles: ['DOOR & WINDOW SCHEDULE'] }), S(8, 'schedule', { titles: ['LOOSE FURNITURE SCHEDULE'] })];
  assert.deepEqual(chooseAiSheets([set], { includeFitout: false }).map((s) => s.index), [1, 2, 8]);
  const fit = chooseAiSheets([set], { includeFitout: true }).map((s) => s.index);
  assert.equal(fit.length, 6);
  assert.ok(fit.includes(1) && fit.includes(2) && fit.includes(6) && fit.includes(7) && fit.includes(8));
  assert.ok(!fit.includes(0) && !fit.includes(3), 'no cover, no roof plan');
});

check('a set with nothing the scope wants falls back to the sheets most like drawings', () => {
  const set = [S(0, 'other'), S(1, 'cover'), S(2, 'rcp'), S(3, 'cover'), S(4, 'existing', { detailViews: true }), S(5, 'detail')];
  const picked = chooseAiSheets([set], { includeFitout: false }).map((s) => s.index);
  assert.ok(picked.includes(4) && picked.includes(5) && picked.includes(2), JSON.stringify(picked));
});

check('every file keeps a sheet', () => {
  const a = [S(0, 'plan'), S(1, 'plan'), S(2, 'plan'), S(3, 'plan'), S(4, 'plan'), S(5, 'plan'), S(6, 'plan')];
  const b = [S(0, 'schedule', { titles: ['FF&E SCHEDULE'] })];
  const picked = chooseAiSheets([a, b], { includeFitout: false, max: 6 });
  assert.equal(picked.length, 6);
  assert.ok(picked.some((s) => s.file === 1));
});

check('Design & Build measures furniture plans, else floor plans, one per floor', () => {
  assert.deepEqual(chooseGeometrySheets([[S(0, 'plan', { levels: ['12'] }), S(1, 'furniture-plan', { levels: ['12'] }), S(2, 'rcp')]]).sheets, [{ file: 0, index: 1 }]);
  assert.deepEqual(chooseGeometrySheets([[S(0, 'plan', { levels: ['g'] }), S(1, 'plan', { levels: ['1'] })]]).sheets.map((s) => s.index), [0, 1]);
  const same = chooseGeometrySheets([[S(0, 'plan', { levels: ['1'] }), S(1, 'plan', { levels: ['1', '2'] })]]);
  assert.deepEqual(same.sheets, []);
  assert.match(same.reason, /same floor/);
  assert.deepEqual(chooseGeometrySheets([[S(0, 'plan'), S(1, 'plan')]]).sheets, [], 'untitled floors may be one floor');
  assert.deepEqual(chooseGeometrySheets([[S(0, 'plan', { detailViews: true })]]).sheets, [], 'a plan sheet with enlarged plans would count pieces twice');
  assert.deepEqual(chooseGeometrySheets([[S(0, 'plan')], [S(0, 'plan')]]).sheets.length, 2, 'two files are two areas');
  assert.deepEqual(chooseGeometrySheets([[S(0, 'plan', { levels: ['g'] }), S(1, 'plan', { levels: ['1'] }), S(2, 'plan', { levels: ['2'] }), S(3, 'plan', { levels: ['3'] })]]).sheets, [], 'more floors than are measured');
  const crop = chooseGeometrySheets([[{ ...S(0, 'plan'), cropped: true }]]);
  assert.deepEqual(crop.sheets, []);
  assert.equal(crop.reason, 'a plan sheet shows part of a larger drawing');
  const one = chooseGeometrySheets([[S(0, 'plan', { levels: ['g'] }), S(1, 'plan', { levels: ['1'] })]], { max: 1 });
  assert.deepEqual(one.sheets, []);
  assert.equal(one.reason, 'the plan is on 2 sheets; the drawing check reads one');
});

console.log(`\nplanSheets: ${passed} checks passed`);
