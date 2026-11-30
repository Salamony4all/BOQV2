// Every name the server code uses must exist. A name copied from another branch passes the
// build and fails only when that branch runs: VE auto-detect's catalogue hit built its finishes
// from canonicalExactBrand and exactMatchHit, defined nowhere, and the request crashed on the
// live site (29 Nov 2026). ESLint's no-undef finds such names without running the server.
import assert from 'node:assert/strict';
import { ESLint } from 'eslint';
import globals from 'globals';

let passed = 0;
const check = async (name, fn) => {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
};

// The scrapers and Lens run some callbacks inside a browser page, which has these globals.
const PAGE_GLOBALS = Object.fromEntries(
  ['document', 'window', 'location', 'navigator', 'getComputedStyle', 'HTMLElement', 'Node', 'NodeFilter', 'XPathResult']
    .map((name) => [name, 'readonly']));

await check('server code uses no undefined names', async () => {
  const eslint = new ESLint({
    overrideConfigFile: true,
    allowInlineConfig: false,
    overrideConfig: [
      // scrapingBeeScraper.js is never called (its scrapeUniversal reads brandInfo outside the
      // block that declares it); the scripts are one-off tools.
      { ignores: ['server/scrapingBeeScraper.js', 'server/scripts/**'] },
      {
        files: ['**/*.js'],
        languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: { ...globals.node, ...PAGE_GLOBALS } },
        linterOptions: { reportUnusedDisableDirectives: 'off' },
        rules: { 'no-undef': 'error' },
      },
    ],
  });
  const results = await eslint.lintFiles(['server', 'api']);
  assert.ok(results.length > 50, `only ${results.length} files were checked`);
  const problems = results.flatMap((r) => r.messages.map((m) =>
    `${r.filePath.replace(/\\/g, '/').replace(/^.*?\/(server|api)\//, '$1/')}:${m.line} ${m.message}`));
  assert.deepEqual(problems, []);
});

console.log(`\nserverNames: ${passed} checks passed`);
