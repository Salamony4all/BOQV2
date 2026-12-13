// Session storage wipe (server/utils/sessionStorage.js): everything but the brand database goes
// on refresh, reload, close and reset. Pure: a fake storage stands in for Supabase.
import assert from 'node:assert/strict';
import { wipeSessionStorage, wipeSingleSessionStorage, resolveSafeSessionPrefix, SESSION_BUCKETS, BRAND_BUCKETS, CLOCK_SLACK_MS } from '../server/utils/sessionStorage.js';

let passed = 0;
const check = async (name, fn) => {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
};

/**
 * A storage that lists like Supabase: one folder level at a time, folders without an id,
 * and never more than 100 entries per call, however many are asked for.
 */
function fakeStorage(files, { failing = [], failingFolders = [] } = {}) {
    const gone = new Set();
    const key = (bucket, path) => `${bucket}:${path}`;
    const storage = {
        from(bucket) {
            const all = files[bucket] ?? [];
            return {
                async list(prefix, { limit = 100, offset = 0 } = {}) {
                    if (failing.includes(bucket)) return { data: null, error: { message: 'Bucket not found' } };
                    if (failingFolders.includes(`${bucket}:${prefix}`)) return { data: null, error: { message: 'timeout' } };
                    const head = prefix ? `${prefix}/` : '';
                    const entries = new Map();
                    for (const f of all) {
                        if (gone.has(key(bucket, f.path)) || !f.path.startsWith(head)) continue;
                        const [name, ...rest] = f.path.slice(head.length).split('/');
                        entries.set(name, rest.length ? { name, id: null } : { name, id: `id-${name}`, created_at: f.created_at });
                    }
                    const sorted = [...entries.values()].sort((a, b) => a.name.localeCompare(b.name));
                    return { data: sorted.slice(offset, offset + Math.min(limit, 100)), error: null };
                },
                async remove(paths) {
                    for (const p of paths) gone.add(key(bucket, p));
                    return { data: paths.map((name) => ({ name })), error: null };
                },
            };
        },
    };
    const left = (bucket) => (files[bucket] ?? []).filter((f) => !gone.has(key(bucket, f.path))).map((f) => f.path);
    return { client: { storage }, left };
}

const NOW = Date.parse('2026-11-30T10:00:00Z');
const at = (msBefore) => new Date(NOW - msBefore).toISOString();
const HOUR = 3600e3;

await check('wipes every session file, nested and loose, and nothing of the brand database', async () => {
    const extract = Array.from({ length: 250 }, (_, i) => ({ path: `extracted-images/extract_1/page_${i}.png`, created_at: at(HOUR) }));
    const files = {
        assets: [
            ...extract,
            { path: 'extracted-images/extract_2/a.png', created_at: at(48 * HOUR) },
            { path: 'lens-share/1_x.jpg', created_at: at(HOUR) },
            { path: 'mupdf-crops/sess-1/c.png', created_at: at(HOUR) },
            { path: 'loose.png', created_at: at(HOUR) },
        ],
        'extracted-images': [{ path: 'boq/1_img.png', created_at: at(HOUR) }],
        'plan-uploads': [{ path: '1_ab12_plan.pdf', created_at: at(HOUR) }],
        'product-images': [{ path: 'arper/chair.jpg', created_at: at(HOUR) }],
        'fabrication-assets': [{ path: '1_bench.png', created_at: at(HOUR) }],
    };
    const { client, left } = fakeStorage(files);
    // Even when asked to, the brand buckets are not touched.
    const r = await wipeSessionStorage(client, { now: NOW, buckets: [...SESSION_BUCKETS, ...BRAND_BUCKETS] });
    assert.equal(r.removed, 250 + 4 + 1 + 1);
    assert.deepEqual(r.errors, []);
    for (const b of SESSION_BUCKETS) assert.deepEqual(left(b), [], b);
    assert.deepEqual(left('product-images'), ['arper/chair.jpg']);
    assert.deepEqual(left('fabrication-assets'), ['1_bench.png']);
});

await check('keeps what was uploaded after the wipe began, and what is younger than asked', async () => {
    const files = {
        assets: [
            { path: 'extracted-images/old/a.png', created_at: at(HOUR) },
            { path: 'extracted-images/new/b.png', created_at: at(CLOCK_SLACK_MS / 2) },
            { path: 'extracted-images/later/c.png', created_at: new Date(NOW + 1000).toISOString() },
        ],
    };
    let s = fakeStorage(files);
    let r = await wipeSessionStorage(s.client, { now: NOW, buckets: ['assets'] });
    assert.equal(r.removed, 1);
    assert.deepEqual(s.left('assets'), ['extracted-images/new/b.png', 'extracted-images/later/c.png']);

    // A start-up sweep keeps everything under a day old.
    s = fakeStorage({ assets: [
        { path: 'extracted-images/today/a.png', created_at: at(5 * HOUR) },
        { path: 'extracted-images/lastweek/b.png', created_at: at(7 * 24 * HOUR) },
    ] });
    r = await wipeSessionStorage(s.client, { now: NOW, olderThanMs: 24 * HOUR, buckets: ['assets'] });
    assert.equal(r.removed, 1);
    assert.deepEqual(s.left('assets'), ['extracted-images/today/a.png']);
});

await check('a bucket or folder that cannot be read does not stop the rest', async () => {
    const { client, left } = fakeStorage({
        'extracted-images': [{ path: 'boq/1.png', created_at: at(HOUR) }],
        assets: [
            { path: 'lens-share/1.jpg', created_at: at(HOUR) },
            { path: 'extracted-images/broken/1.png', created_at: at(HOUR) },
            { path: 'extracted-images/fine/1.png', created_at: at(HOUR) },
        ],
    }, { failing: ['plan-uploads'], failingFolders: ['assets:extracted-images/broken'] });
    const r = await wipeSessionStorage(client, { now: NOW });
    assert.equal(r.removed, 3);
    assert.equal(r.errors.length, 2);
    assert.ok(r.errors.some((e) => /plan-uploads/.test(e)));
    assert.ok(r.errors.some((e) => /extracted-images\/broken/.test(e)));
    assert.deepEqual(left('assets'), ['extracted-images/broken/1.png']);
});

await check('no client, no wipe', async () => {
    assert.deepEqual(await wipeSessionStorage(null), { removed: 0, left: 0, timedOut: false, errors: [] });
});

await check('wipeSingleSessionStorage removes 100% of one session immediately without touching concurrent sessions or brand buckets', async () => {
    const files = {
        assets: [
            { path: 'sessions/sess_alpha/lens-share/1.jpg', created_at: new Date(NOW).toISOString() },
            { path: 'extracted-images/sess_alpha/crop.png', created_at: new Date(NOW).toISOString() },
            { path: 'sessions/sess_beta/lens-share/2.jpg', created_at: new Date(NOW).toISOString() },
        ],
        'extracted-images': [
            { path: 'sessions/sess_alpha/boq/img.png', created_at: new Date(NOW).toISOString() },
            { path: 'sessions/sess_beta/boq/img.png', created_at: new Date(NOW).toISOString() },
        ],
        'plan-uploads': [
            { path: 'sessions/sess_alpha/plan.pdf', created_at: new Date(NOW).toISOString() },
            { path: 'sessions/sess_beta/plan.pdf', created_at: new Date(NOW).toISOString() },
        ],
        'product-images': [{ path: 'raha/ahlam.jpg', created_at: at(HOUR) }],
    };
    const { client, left } = fakeStorage(files);
    const bad = await wipeSingleSessionStorage(client, '');
    assert.equal(bad.removed, 0);
    assert.ok(bad.errors.includes('invalid sessionId'));

    const res = await wipeSingleSessionStorage(client, 'sess_alpha');
    assert.equal(res.removed, 4);
    assert.deepEqual(res.errors, []);
    assert.deepEqual(left('assets'), ['sessions/sess_beta/lens-share/2.jpg']);
    assert.deepEqual(left('extracted-images'), ['sessions/sess_beta/boq/img.png']);
    assert.deepEqual(left('plan-uploads'), ['sessions/sess_beta/plan.pdf']);
    assert.deepEqual(left('product-images'), ['raha/ahlam.jpg']);
    assert.equal(resolveSafeSessionPrefix({ headers: { 'x-session-id': 'sess_alpha' } }), 'sessions/sess_alpha');
    assert.equal(resolveSafeSessionPrefix({ headers: { 'x-session-id': 'sess_alpha, sess_alpha' } }), 'sessions/sess_alpha');
});

console.log(`✅ ${passed}/5 session storage checks passed`);
