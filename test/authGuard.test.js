// Who may do what on the API (server/authGuard.js). Pure: no network, no database.
import assert from 'node:assert/strict';
import { createAuthGuard, needsSignIn, isPaid, usesOwnKey, countAiCall } from '../server/authGuard.js';

let passed = 0;
const check = async (name, fn) => {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
};

/** Runs the guard on a fake request; resolves what happened. */
function run(guard, { method = 'POST', path = '/analyze-plan', headers = {} } = {}) {
    return new Promise((resolve) => {
        const res = {
            headers: {},
            status(code) { this.code = code; return this; },
            json(body) { resolve({ blocked: true, code: this.code, body, headers: this.headers }); },
            setHeader(k, v) { this.headers[k] = v; },
        };
        const req = { method, path, headers };
        guard(req, res, () => resolve({ blocked: false, user: req.user, headers: res.headers }));
    });
}

const someone = { id: '00000000-0000-4000-8000-000000000001', email: 'a@b.c' };
const signedIn = async () => someone;
const signedOut = async () => null;

await check('reading stays open for visitors', async () => {
    const guard = createAuthGuard({ getUser: signedOut, count: async () => assert.fail('not counted') });
    for (const path of ['/brands', '/scanner/projects', '/health', '/image-proxy', '/upload/metadata/x']) {
        assert.equal((await run(guard, { method: 'GET', path })).blocked, false, path);
    }
});

await check('writing, uploading and AI need a signed-in user', async () => {
    const guard = createAuthGuard({ getUser: signedOut });
    for (const [method, path] of [['POST', '/upload'], ['POST', '/analyze-plan'], ['POST', '/ve-match-auto'], ['DELETE', '/brands/7'], ['PATCH', '/scanner/projects/9'], ['POST', '/scanner/scan'], ['POST', '/ai/save-settings']]) {
        const r = await run(guard, { method, path });
        assert.equal(r.blocked, true, path);
        assert.equal(r.code, 401);
        assert.equal(r.body.code, 'AUTH_REQUIRED');
    }
});

await check('the page clean-up and the extension routes stay open', async () => {
    const guard = createAuthGuard({ getUser: signedOut });
    assert.equal((await run(guard, { path: '/cleanup/session' })).blocked, false);
    assert.equal((await run(guard, { path: '/tender/map-platform' })).blocked, false);
    assert.equal((await run(guard, { path: '/cleanup' })).blocked, true); // the full clean-up is not
});

await check('a signed-in user passes, and AI on the app keys is counted', async () => {
    let counted = 0;
    const guard = createAuthGuard({ getUser: signedIn, count: async (id) => { assert.equal(id, someone.id); counted++; return { allowed: true, used: 7 }; } });
    const r = await run(guard, { path: '/ve-match-auto' });
    assert.equal(r.blocked, false);
    assert.equal(r.user.id, someone.id);
    assert.equal(r.headers['X-AI-Calls-Today'], '7');
    await run(guard, { path: '/upload' }); // a write, not an AI call
    assert.equal(counted, 1);
});

await check('AI with the user\'s own key is not counted', async () => {
    const guard = createAuthGuard({ getUser: signedIn, count: async () => assert.fail('not counted') });
    const r = await run(guard, { path: '/analyze-plan', headers: { 'x-google-api-key': 'AIzaSyEXAMPLEexampleEXAMPLE0000' } });
    assert.equal(r.blocked, false);
});

await check('over the daily limit, AI is refused with 429', async () => {
    const guard = createAuthGuard({ getUser: signedIn, count: async () => ({ allowed: false, used: 1000 }) });
    const r = await run(guard, { path: '/auto-match-swarm' });
    assert.equal(r.code, 429);
    assert.equal(r.body.code, 'DAILY_AI_LIMIT');
});

await check('route classes', () => {
    assert.equal(needsSignIn('GET', '/brands'), false);
    assert.equal(needsSignIn('options', '/upload'), false);
    assert.equal(needsSignIn('post', '/upload'), true);
    for (const p of ['/analyze-plan', '/auto-match-multi-swarm', '/ai/semantic-match', '/ve-prescan-brands', '/multi-budget/match-batch', '/llm-proxy/chat/completions', '/scanner/scan', '/scanner/digest/run', '/scanner/projects/12/starter-boq', '/scanner/enrich/4']) assert.equal(isPaid(p), true, p);
    for (const p of ['/upload', '/brands', '/scanner/projects/12', '/scanner/digest/config', '/ai/save-settings']) assert.equal(isPaid(p), false, p);
    assert.equal(usesOwnKey({ 'x-google-api-key': '[]' }), false);
    assert.equal(usesOwnKey({ 'x-openrouter-key': 'sk-or-v1-0123456789abcdef' }), true);
});

await check('a counter that cannot be reached lets the call through', async () => {
    const broken = { rpc: async () => ({ data: null, error: new Error('relation does not exist') }) };
    assert.deepEqual(await countAiCall('u', { db: broken }), { allowed: true, used: null });
    const full = { rpc: async () => ({ data: 0, error: null }) };
    assert.equal((await countAiCall('u', { db: full, limit: 5 })).allowed, false);
    const fine = { rpc: async () => ({ data: 3, error: null }) };
    assert.deepEqual(await countAiCall('u', { db: fine }), { allowed: true, used: 3 });
});

console.log(`✅ ${passed}/8 auth guard checks passed`);
