// Claude as BOQ Flow's AI engine (server/utils/anthropic.js and the hand-over in llmUtils.js).
// No network: fetch is replaced by a fake that answers like Anthropic's Messages API.
import assert from 'node:assert/strict';
import { callClaude, claudeContent, claudeRequest, listClaudeModels, DEFAULT_CLAUDE_MODEL } from '../server/utils/anthropic.js';
import { aiKeyStorage, callGoogle, callUniversalMultimodalAI, claudeSettings, analyzePlan, safeParseJSON } from '../server/utils/llmUtils.js';
import { coercePlanAnswer } from '../server/utils/planAnswer.js';
import { usesOwnKey } from '../server/authGuard.js';
import { renderScale } from '../server/utils/planPreprocessor.js';

let passed = 0;
const check = async (name, fn) => {
    await fn();
    passed++;
    console.log(`  ok ${name}`);
};

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A fake fetch: Anthropic's messages endpoint answers `reply`; anything else is not found. */
function fakeAnthropic(reply, calls = []) {
    return async (url, init = {}) => {
        const u = String(url);
        calls.push({ url: u, headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : null });
        if (u === 'https://api.anthropic.com/v1/messages') {
            return json(200, { model: calls.at(-1).body.model, content: [{ type: 'text', text: typeof reply === 'function' ? reply(calls.at(-1).body) : reply }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 } });
        }
        return json(404, { error: { message: 'not here' } });
    };
}

const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

await check('a PDF goes as a document, a picture as an image, other files not at all, the prompt last', async () => {
    const blocks = claudeContent('Read this', [
        { base64Data: 'JVBERi0x', mimeType: 'application/pdf' },
        { base64Data: PNG_1PX, mimeType: 'image/png' },
        { base64Data: '/9j/', mimeType: 'image/jpg' },
        { base64Data: 'YSxi', mimeType: 'text/csv' },
        { mimeType: 'image/png' },
    ]);
    assert.deepEqual(blocks.map((b) => b.type), ['document', 'image', 'image', 'text']);
    assert.equal(blocks[0].source.media_type, 'application/pdf');
    assert.equal(blocks[2].source.media_type, 'image/jpeg');
    assert.equal(blocks[3].text, 'Read this');
});

await check('the request asks for JSON only and falls back to the default Claude model', async () => {
    const body = claudeRequest({ model: 'gemini-2.5-flash', system: 'You match furniture.', user: 'Chair', maxTokens: 900 });
    assert.equal(body.model, DEFAULT_CLAUDE_MODEL);
    assert.equal(body.max_tokens, 900);
    assert.match(body.system, /^You match furniture\.\n\nReply with the JSON only/);
    assert.equal(body.temperature, undefined);
    assert.equal(claudeRequest({ model: 'claude-haiku-5-5', user: 'x' }).model, 'claude-haiku-5-5');
});

await check('a call sends the key as x-api-key with the API version and reads the text back', async () => {
    const calls = [];
    const out = await callClaude({ apiKey: 'sk-ant-test', model: 'claude-sonnet-5-5', user: 'Hi', fetchImpl: fakeAnthropic('{"ok":true}', calls) });
    assert.equal(out.text, '{"ok":true}');
    assert.equal(calls[0].headers['x-api-key'], 'sk-ant-test');
    assert.equal(calls[0].headers['anthropic-version'], '2023-06-01');
    assert.equal(calls[0].headers.Authorization, undefined);
});

await check('a refused key or an empty credit balance is not asked again; a slow answer gives up in time', async () => {
    const broke = async () => json(400, { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API.' } });
    await assert.rejects(callClaude({ apiKey: 'k', user: 'x', fetchImpl: broke }), (e) => e.status === 400 && e.noRetry === true && /credit balance/.test(e.message));
    const busy = async () => json(529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } });
    await assert.rejects(callClaude({ apiKey: 'k', user: 'x', fetchImpl: busy }), (e) => e.status === 529 && e.noRetry === false);
    const never = (url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))));
    await assert.rejects(callClaude({ apiKey: 'k', user: 'x', timeoutMs: 30, fetchImpl: never }), (e) => e.timedOut === true && e.noRetry === true);
    await assert.rejects(callClaude({ apiKey: '', user: 'x' }), /not configured/);
});

const sse = (events) => events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
const enc = new TextEncoder();

await check('a streamed answer is read as it is written', async () => {
    const body = sse([
        { type: 'message_start', message: { model: 'claude-sonnet-5-5', usage: { input_tokens: 1200 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '{"items":[{"description":' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '"Chair","qty":4}]}' } },
        { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 20 } },
        { type: 'message_stop' },
    ]);
    // delivered in uneven pieces, an event split across two of them
    const pieces = [body.slice(0, 37), body.slice(37, 300), body.slice(300)];
    const fetchImpl = async () => new Response(new ReadableStream({ start(c) { for (const p of pieces) c.enqueue(enc.encode(p)); c.close(); } }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
    const out = await callClaude({ apiKey: 'k', user: 'x', stream: true, fetchImpl });
    assert.equal(out.text, '{"items":[{"description":"Chair","qty":4}]}');
    assert.equal(out.stopReason, 'end_turn');
    assert.equal(out.partial, false);
    assert.deepEqual(out.usage, { input_tokens: 1200, output_tokens: 20 });
});

await check('at the time limit a streamed answer keeps what was written', async () => {
    const first = sse([
        { type: 'message_start', message: { model: 'claude-sonnet-5-5', usage: { input_tokens: 5 } } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '{"items":[{"description":"Desk","qty":2},{"descr' } },
    ]);
    const fetchImpl = async (url, init) => new Response(new ReadableStream({
        start(c) {
            c.enqueue(enc.encode(first));
            init.signal.addEventListener('abort', () => c.error(new Error('aborted')));
        },
    }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
    const out = await callClaude({ apiKey: 'k', user: 'x', stream: true, timeoutMs: 40, fetchImpl });
    assert.equal(out.partial, true);
    assert.equal(out.stopReason, 'time_limit');
    assert.match(out.text, /"Desk"/);
    // nothing written before the limit: an error, as before
    const silent = async (url, init) => new Response(new ReadableStream({ start(c) { init.signal.addEventListener('abort', () => c.error(new Error('aborted'))); } }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
    await assert.rejects(callClaude({ apiKey: 'k', user: 'x', stream: true, timeoutMs: 40, fetchImpl: silent }), (e) => e.timedOut === true);
    // an error sent in the stream (an overloaded model) is thrown, and may be asked again
    const overloaded = async () => new Response(sse([{ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }]), { status: 200, headers: { 'content-type': 'text/event-stream' } });
    await assert.rejects(callClaude({ apiKey: 'k', user: 'x', stream: true, fetchImpl: overloaded }), (e) => /Overloaded/.test(e.message) && e.noRetry === false);
});

await check('a plan answer cut at the time limit still gives the lines written before it', async () => {
    const cut = '{"zones":[],"items":[{"location":"Office","description":"Task chair","qty":6,"unit":"Nos","scope":"Furniture"},{"location":"Office","description":"Desk","qty":6,"unit":"Nos","scope":"Furniture"},{"location":"Meeting","descr';
    let first = null;
    try { first = safeParseJSON(cut); } catch { /* read line by line */ }
    const { answer } = coercePlanAnswer(first, cut);
    assert.deepEqual(answer.items.map((i) => i.description), ['Task chair', 'Desk']);
});

await check('the key check lists the Claude models the key may use', async () => {
    const calls = [];
    const fetchImpl = async (url, init) => {
        calls.push({ url: String(url), headers: init.headers });
        return json(200, { data: [{ id: 'claude-sonnet-5-5' }, { id: 'claude-haiku-5-5' }, { id: 'something-else' }] });
    };
    assert.deepEqual(await listClaudeModels('sk-ant-test', { fetchImpl }), ['claude-sonnet-5-5', 'claude-haiku-5-5']);
    assert.equal(calls[0].url, 'https://api.anthropic.com/v1/models?limit=100');
    assert.equal(calls[0].headers['x-api-key'], 'sk-ant-test');
    const refused = async () => json(401, { error: { message: 'invalid x-api-key' } });
    await assert.rejects(listClaudeModels('bad', { fetchImpl: refused }), /invalid x-api-key/);
});

await check('Claude is used only when it is the chosen engine and its key came with the request', async () => {
    assert.equal(claudeSettings(), null);
    await aiKeyStorage.run({ aiProvider: 'anthropic', anthropicApiKey: '' }, async () => assert.equal(claudeSettings(), null));
    await aiKeyStorage.run({ aiProvider: 'google', anthropicApiKey: 'sk-ant-test' }, async () => assert.equal(claudeSettings(), null));
    await aiKeyStorage.run({ aiProvider: 'anthropic', anthropicApiKey: 'sk-ant-test', anthropicModel: 'gemini-2.5-flash' }, async () => {
        assert.deepEqual(claudeSettings(), { apiKey: 'sk-ant-test', model: DEFAULT_CLAUDE_MODEL });
    });
});

const realFetch = globalThis.fetch;
try {
    await check('text calls go to Claude with the chosen model', async () => {
        const calls = [];
        globalThis.fetch = fakeAnthropic('```json\n{"model":"Seat One","logic":"closest"}\n```', calls);
        const out = await aiKeyStorage.run({ aiProvider: 'anthropic', anthropicApiKey: 'sk-ant-test', anthropicModel: 'claude-haiku-5-5', googleModel: 'gemini-2.5-flash' }, () =>
            callGoogle('Pick the model.', 'Task chair', true, 'gemini-2.5-flash-lite'));
        assert.deepEqual(out, { model: 'Seat One', logic: 'closest' });
        assert.equal(calls.length, 1);
        assert.equal(calls[0].body.model, 'claude-haiku-5-5');
        assert.match(calls[0].body.system, /^Pick the model\./);
    });

    await check('a reply that is not JSON but says failed reads as FAILED, as with Gemini', async () => {
        globalThis.fetch = fakeAnthropic('FAILED: no such product in this catalogue');
        const out = await aiKeyStorage.run({ aiProvider: 'anthropic', anthropicApiKey: 'sk-ant-test' }, () => callGoogle('s', 'u'));
        assert.equal(out.model, 'FAILED');
    });

    await check('a PDF table read goes to Claude as a document', async () => {
        const calls = [];
        globalThis.fetch = fakeAnthropic('{"rows":[{"description":"Chair","qty":2}]}', calls);
        const out = await aiKeyStorage.run({ aiProvider: 'anthropic', anthropicApiKey: 'sk-ant-test' }, () =>
            callUniversalMultimodalAI('Extract the BOQ table.', 'All rows', [{ base64Data: 'JVBERi0x', mimeType: 'application/pdf' }], 'gemini-2.5-flash', true));
        assert.deepEqual(out, { rows: [{ description: 'Chair', qty: 2 }] });
        assert.equal(calls[0].body.max_tokens, 32000);
        assert.equal(calls[0].body.stream, true); // long reads are streamed
        assert.equal(calls[0].body.messages[0].content[0].type, 'document');
    });

    await check('a plan read goes to Claude, and its lines are kept', async () => {
        const calls = [];
        globalThis.fetch = fakeAnthropic('{"items":[{"location":"Meeting Room","description":"Meeting chair","qty":8,"unit":"Nos","scope":"Furniture"}],"planSummary":"One room"}', calls);
        const out = await aiKeyStorage.run({ aiProvider: 'anthropic', anthropicApiKey: 'sk-ant-test', anthropicModel: 'claude-sonnet-5-5' }, () =>
            analyzePlan([{ base64Data: PNG_1PX, mimeType: 'image/png', originalname: 'plan.png' }], { provider: 'anthropic', providerModel: 'claude-sonnet-5-5', designBuildGeometry: false }));
        const messages = calls.filter((c) => c.url === 'https://api.anthropic.com/v1/messages');
        assert.equal(messages.length, 1);
        assert.equal(messages[0].body.messages[0].content[0].type, 'image');
        const rows = out.items || out.boqItems || out.rows || [];
        assert.ok(Array.isArray(rows) && rows.some((r) => /chair/i.test(r.description || '')), JSON.stringify(out).slice(0, 300));
    });
} finally {
    globalThis.fetch = realFetch;
}

await check('a Claude key counts as the user’s own key only while Claude is the chosen engine', async () => {
    const key = 'sk-ant-0123456789abcdef';
    assert.equal(usesOwnKey({ 'x-anthropic-key': key, 'x-ai-provider': 'anthropic' }), true);
    assert.equal(usesOwnKey({ 'x-anthropic-key': key, 'x-ai-provider': 'google' }), false);
    assert.equal(usesOwnKey({ 'x-anthropic-key': key }), false);
});

await check('plan sheets render as before, and smaller for Claude', async () => {
    assert.equal(renderScale(3370, 2384, true), 1.2); // A0: the usual floor
    assert.equal(renderScale(842, 595, true), Math.min(4, 3072 / 842));
    const forClaude = renderScale(3370, 2384, true, 2048);
    assert.ok(Math.abs(forClaude * 3370 - 2048) < 1, String(forClaude));
    assert.ok(renderScale(842, 595, false, 2048) * 842 <= 2048 + 1);
});

console.log(`claudeEngine: ${passed} checks passed`);
