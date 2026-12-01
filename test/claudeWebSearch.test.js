// Claude's web search for product lookups (server/utils/anthropic.js): the tool goes with the
// request, a paused search turn is carried on, the answer is the text after the last search,
// the pages found come back, and an organisation with search switched off still gets an answer.
// A fake fetch stands in for Anthropic's API: no real calls are made.
import assert from 'node:assert/strict';
import { callClaude, readClaudeReply, CLAUDE_WEB_SEARCH_TOOL } from '../server/utils/anthropic.js';

let passed = 0;
const check = async (name, fn) => { await fn(); passed++; console.log(`  ok ${name}`); };

const reply = (body, status = 200) => ({ ok: status < 400, status, statusText: '', headers: { get: () => 'application/json' }, json: async () => body });
const fakeFetch = (replies) => {
    const calls = [];
    const fn = async (url, init) => { calls.push(JSON.parse(init.body)); return replies.shift(); };
    fn.calls = calls;
    return fn;
};
const searchResult = (url, title) => ({ type: 'web_search_tool_result', tool_use_id: 't1', content: [{ type: 'web_search_result', url, title, encrypted_content: 'x' }] });
const searchUse = { type: 'server_tool_use', id: 't1', name: 'web_search', input: { query: 'Yatas Riga chair' } };

await check('the search tool goes with the request, and the answer is the text after the search', async () => {
    const f = fakeFetch([reply({
        model: 'claude-sonnet-5-5', stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5, server_tool_use: { web_search_requests: 1 } },
        content: [{ type: 'text', text: 'Let me look.' }, searchUse, searchResult('https://www.yatasbedding.com.tr/riga-chair', 'Riga Chair'), { type: 'text', text: '{"model":"Riga",' }, { type: 'text', text: '"websiteUrl":"https://www.yatasbedding.com.tr/riga-chair"}' }],
    })]);
    const out = await callClaude({ apiKey: 'k', model: 'claude-sonnet-5-5', system: 's', user: 'u', webSearch: { maxUses: 3 }, fetchImpl: f });
    assert.deepEqual(f.calls[0].tools, [{ type: CLAUDE_WEB_SEARCH_TOOL, name: 'web_search', max_uses: 3 }]);
    assert.equal(JSON.parse(out.text).model, 'Riga');
    assert.deepEqual(out.sources, [{ url: 'https://www.yatasbedding.com.tr/riga-chair', title: 'Riga Chair' }]);
    assert.equal(out.usage.web_search_requests, 1);
});

await check('a paused search turn is sent back unchanged and carried on', async () => {
    const first = [searchUse, searchResult('https://a.example/p/1', 'A')];
    const f = fakeFetch([
        reply({ model: 'm', stop_reason: 'pause_turn', content: first }),
        reply({ model: 'm', stop_reason: 'end_turn', content: [{ type: 'text', text: '{"model":"A1"}' }] }),
    ]);
    const out = await callClaude({ apiKey: 'k', model: 'claude-sonnet-5-5', user: 'u', webSearch: { maxUses: 2 }, fetchImpl: f });
    assert.equal(f.calls.length, 2);
    assert.deepEqual(f.calls[1].messages.at(-1), { role: 'assistant', content: first });
    assert.equal(JSON.parse(out.text).model, 'A1');
});

await check('search switched off for the organisation: the same question without it', async () => {
    const f = fakeFetch([
        reply({ error: { type: 'invalid_request_error', message: 'web search is not enabled for this organization' } }, 400),
        reply({ model: 'm', stop_reason: 'end_turn', content: [{ type: 'text', text: '{"model":"X"}' }] }),
    ]);
    const out = await callClaude({ apiKey: 'k', model: 'claude-sonnet-5-5', user: 'u', webSearch: { maxUses: 2 }, fetchImpl: f });
    assert.equal(f.calls[1].tools, undefined);
    assert.equal(JSON.parse(out.text).model, 'X');
});

await check('other errors are not hidden by the fallback', async () => {
    const f = fakeFetch([reply({ error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 401)]);
    await assert.rejects(callClaude({ apiKey: 'k', model: 'claude-sonnet-5-5', user: 'u', webSearch: { maxUses: 2 }, fetchImpl: f }), /401/);
});

await check('without search the request carries no tool', async () => {
    const f = fakeFetch([reply({ model: 'm', stop_reason: 'end_turn', content: [{ type: 'text', text: '{}' }] })]);
    await callClaude({ apiKey: 'k', model: 'claude-sonnet-5-5', user: 'u', fetchImpl: f });
    assert.equal(f.calls[0].tools, undefined);
});

await check('a reply with no search is read whole', async () => {
    assert.equal(readClaudeReply([{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }]).text, 'ab');
});

console.log(`claude web search: ${passed} checks passed`);
