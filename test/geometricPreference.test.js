// When the layout reading and a text-pattern reading agree on every line amount, the layout
// reading's descriptions win: a pattern parser splits the text at the figures, so a
// description that wraps around its figures leaks into the neighbouring rows (RCA.pdf).
import assert from 'node:assert/strict';
import { shouldPreferGeometric } from '../server/universalPatternParsersVercel.js';

const cell = (value) => ({ value });
const table = (rows, extra = {}) => ({ rows: rows.map(r => ({ cells: r.map(cell) })), confidence: 0.98, engineUsed: 'pattern-serial-financial', ...extra });

const pattern = table([
  ['1', 'Date: Thursday Ref: QTN Project: Supply Conference Table', 'No', '1', '567.00', '567.00'],
  ['2', 'cable duct L = 790 mm Conference Chair Swivel', 'Nos', '8', '340.00', '2,720.00'],
  ['3', 'Lumbar support Cabinet with shelves', 'Nos', '1', '525.00', '525.00'],
]);
const geometric = table([
  ['1', 'Conference Table Meeting table (8 seats), cable duct L = 790 mm', '1', 'No', '567.00', '567.00'],
  ['OPT', 'Conference Table with wood insert', '', 'No', '824.00', 'RATE ONLY'],
  ['2', 'Conference Chair Swivel chair, Lumbar support', '8', 'Nos', '340.00', '2,720.00'],
  ['3', 'Cabinet with shelves', '1', 'Nos', '525.00', '525.00'],
], { confidence: 0.985, reconciliation: { status: 'PASS' }, engineUsed: 'geometric-v2' });

let n = 0;
const check = (name, fn) => { fn(); n++; console.log(`  ✓ ${name}`); };

check('same line amounts and a balanced total: the layout reading wins', () => {
  assert.equal(shouldPreferGeometric(geometric, pattern), true);
});
check('a layout reading that does not balance is not preferred on this rule', () => {
  assert.equal(shouldPreferGeometric({ ...geometric, reconciliation: { status: 'FAIL' } }, pattern), false);
});
check('different line amounts: the pattern result stays', () => {
  const long = 'a description as long as the layout reading keeps for this row, word for word';
  const other = table([['1', long, 'No', '1', '1.00', '1.00'], ['2', long, 'No', '1', '2.00', '2.00'], ['3', long, 'No', '1', '3.00', '3.00']]);
  assert.equal(shouldPreferGeometric(geometric, other), false);
});
check('fewer than three amounts is not enough to call it the same table', () => {
  const g = { ...geometric, rows: geometric.rows.slice(0, 2) };
  const p = table([['1', 'Conference Table Meeting table (8 seats), cable duct L = 790 mm, rectangular grommet, as written in the source document', 'No', '1', '567.00', '567.00']]);
  assert.equal(shouldPreferGeometric(g, p), false);
});
check('a merged BOQ + specification result is never replaced', () => {
  assert.equal(shouldPreferGeometric(geometric, { ...pattern, engineUsed: 'x-boq-spec-merge' }), false);
});
console.log(`✅ ${n}/${n} geometric preference checks passed`);
