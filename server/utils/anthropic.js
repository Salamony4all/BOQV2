/**
 * Claude (Anthropic's Messages API) for BOQ Flow's AI calls, when the user picks Claude in
 * Settings → AI Configuration. The key comes with each request from the browser and is used
 * for that request only. PDFs and images go to Claude as they are (it reads both); anything
 * else (spreadsheets, text files) is not sent as a file.
 */

export const ANTHROPIC_API = 'https://api.anthropic.com/v1';
export const ANTHROPIC_VERSION = '2023-06-01';
export const DEFAULT_CLAUDE_MODEL = 'claude-sonnet-5-5';

const JSON_ONLY = 'Reply with the JSON only: no prose before or after it, and no code fences.';

export const isClaudeModel = (model) => /^claude-/i.test(String(model || '').trim());

/** The user's message: each PDF and image, then the prompt. */
export function claudeContent(userPrompt, assets = []) {
    const blocks = [];
    for (const asset of Array.isArray(assets) ? assets : []) {
        const data = asset?.base64Data;
        if (!data) continue;
        const mime = String(asset.mimeType || '').toLowerCase().trim();
        if (mime === 'application/pdf') {
            blocks.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } });
        } else if (/^image\/(png|jpe?g|gif|webp)$/.test(mime)) {
            blocks.push({ type: 'image', source: { type: 'base64', media_type: mime === 'image/jpg' ? 'image/jpeg' : mime, data } });
        }
    }
    blocks.push({ type: 'text', text: String(userPrompt ?? '') });
    return blocks;
}

/**
 * Claude's server-side web search (runs on Anthropic's side; $10 per 1,000 searches plus the
 * result tokens). Used for the lookups Gemini answers with Google Search: a product's official
 * page, picture and specification. `maxUses` caps the searches of one call.
 */
export const CLAUDE_WEB_SEARCH_TOOL = 'web_search_20250305';
export const webSearchTool = (maxUses = 3) => ({ type: CLAUDE_WEB_SEARCH_TOOL, name: 'web_search', max_uses: maxUses });

/** What a search-backed answer should say: only what the pages showed, with their links. */
const SEARCH_RULES = 'Use the web_search tool to find the real product on the manufacturer\'s or an authorised retailer\'s site before answering. Report only what the pages you found show: the product page URL, an image URL from that page, the specification. Leave a field empty rather than guess it.';

/** The request body for one call. */
export function claudeRequest({ model, system, user, assets = [], maxTokens = 8192, json = true, webSearch = null }) {
    const sys = [system ? String(system) : '', webSearch ? SEARCH_RULES : '', json ? JSON_ONLY : ''].filter(Boolean).join('\n\n');
    return {
        model: isClaudeModel(model) ? String(model).trim() : DEFAULT_CLAUDE_MODEL,
        max_tokens: maxTokens,
        ...(sys ? { system: sys } : {}),
        messages: [{ role: 'user', content: claudeContent(user, assets) }],
        ...(webSearch ? { tools: [webSearchTool(webSearch.maxUses)] } : {}),
    };
}

/**
 * The answer of a (non-streamed) reply: the text after the last search (an answer written
 * between searches is notes, not the answer; with citations a paragraph comes in several text
 * blocks), and the pages the searches found.
 */
export function readClaudeReply(content = []) {
    const blocks = Array.isArray(content) ? content : [];
    let lastTool = -1;
    blocks.forEach((b, i) => { if (b?.type === 'server_tool_use' || b?.type === 'web_search_tool_result') lastTool = i; });
    const after = blocks.slice(lastTool + 1).filter((b) => b?.type === 'text').map((b) => b.text).join('');
    const text = after.trim() ? after : blocks.filter((b) => b?.type === 'text').map((b) => b.text).join('');
    const sources = [];
    const seen = new Set();
    for (const b of blocks) {
        if (b?.type !== 'web_search_tool_result' || !Array.isArray(b.content)) continue;
        for (const r of b.content) {
            if (r?.type === 'web_search_result' && r.url && !seen.has(r.url)) {
                seen.add(r.url);
                sources.push({ url: r.url, title: r.title || '' });
            }
        }
    }
    const searches = blocks.filter((b) => b?.type === 'server_tool_use' && b.name === 'web_search').length;
    return { text, sources, searches };
}

/** An error from Claude's own message and HTTP status. */
function claudeHttpError(status, data, statusText) {
    const err = new Error(`Claude (${status}): ${data?.error?.message || statusText || 'request failed'}`);
    err.status = status;
    err.claudeError = data?.error?.type || null;
    // a refused key, an empty credit balance or a bad request does not clear by asking again
    err.noRetry = [400, 401, 403, 404, 413].includes(status);
    return err;
}

/**
 * Reads a streamed answer (server-sent events). `out` is filled as the text arrives, so what
 * came before a time limit is kept when the stream is cut.
 */
async function readClaudeStream(res, out) {
    const decoder = new TextDecoder();
    let buffer = '';
    const handle = (raw) => {
        const data = raw.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('');
        if (!data) return;
        let ev;
        try { ev = JSON.parse(data); } catch { return; }
        if (ev.type === 'message_start') {
            out.model = ev.message?.model || out.model;
            out.usage = { ...(ev.message?.usage || {}) };
        } else if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') {
            out.text += ev.delta.text || '';
        } else if (ev.type === 'message_delta') {
            out.stopReason = ev.delta?.stop_reason || out.stopReason;
            if (ev.usage) out.usage = { ...(out.usage || {}), ...ev.usage };
        } else if (ev.type === 'error') {
            const err = claudeHttpError(ev.error?.type === 'overloaded_error' ? 529 : 500, ev, 'stream error');
            err.noRetry = false;
            throw err;
        }
    };
    for await (const chunk of res.body) {
        buffer += decoder.decode(chunk, { stream: true });
        let cut;
        while ((cut = buffer.indexOf('\n\n')) >= 0) {
            handle(buffer.slice(0, cut));
            buffer = buffer.slice(cut + 2);
        }
    }
    if (buffer.trim()) handle(buffer);
}

/**
 * One call to Claude. Resolves { text, model, stopReason, usage, partial }. Errors carry Claude's
 * own message and HTTP status (an empty credit balance, a refused key, an overloaded model).
 *
 * `stream`: the answer is read as it is written. When the time limit comes first, what was
 * written so far is returned (partial: true, stopReason 'time_limit') instead of nothing: a
 * long plan or table read keeps the lines it had.
 */
export async function callClaude({ apiKey, model, system, user, assets = [], maxTokens = 8192, timeoutMs = 60000, json = true, stream = false, webSearch = null, fetchImpl = globalThis.fetch }) {
    if (!apiKey) throw new Error('Claude API key is not configured. Open Settings → AI Configuration to add your key.');
    if (webSearch) {
        try {
            return await callClaudeWithSearch({ apiKey, model, system, user, assets, maxTokens, timeoutMs, json, webSearch, fetchImpl });
        } catch (e) {
            // Search switched off for the organisation (Claude Console), or not offered for this
            // model: the same question without it, as before
            if (e.status === 400 && /web[\s_-]*search|server[\s_-]*tool/i.test(e.message)) {
                console.warn(`  ⚠️ [Claude] Web search unavailable (${e.message.slice(0, 120)}); answering without it.`);
            } else {
                throw e;
            }
        }
    }
    const body = { ...claudeRequest({ model, system, user, assets, maxTokens, json }), ...(stream ? { stream: true } : {}) };
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    const out = { text: '', model: body.model, stopReason: null, usage: null, partial: false };
    try {
        const res = await fetchImpl(`${ANTHROPIC_API}/messages`, {
            method: 'POST',
            headers: { 'x-api-key': apiKey, 'anthropic-version': ANTHROPIC_VERSION, 'content-type': 'application/json' },
            body: JSON.stringify(body),
            signal: ac.signal,
        });
        if (!res.ok) throw claudeHttpError(res.status, await res.json().catch(() => ({})), res.statusText);
        if (stream && res.body && /event-stream/i.test(res.headers?.get?.('content-type') || '')) {
            await readClaudeStream(res, out);
            return out;
        }
        const data = await res.json().catch(() => ({}));
        const text = (Array.isArray(data.content) ? data.content : []).filter((b) => b?.type === 'text').map((b) => b.text).join('');
        return { text, model: data.model || body.model, stopReason: data.stop_reason || null, usage: data.usage || null, partial: false };
    } catch (e) {
        if (ac.signal.aborted) {
            if (stream && out.text.trim()) return { ...out, partial: true, stopReason: 'time_limit' };
            const err = new Error(`Claude did not answer within ${Math.round(timeoutMs / 1000)} s`);
            err.timedOut = true;
            err.noRetry = true; // another try would not fit in the time left
            throw err;
        }
        throw e;
    } finally {
        clearTimeout(timer);
    }
}

/**
 * A call with web search. A long search turn may stop with "pause_turn": the reply so far goes
 * back as it is (its encrypted search results unchanged) and Claude carries on, a few times at
 * most, within the same time limit. Resolves like callClaude, plus { sources, searches }.
 */
async function callClaudeWithSearch({ apiKey, model, system, user, assets, maxTokens, timeoutMs, json, webSearch, fetchImpl }) {
    const body = claudeRequest({ model, system, user, assets, maxTokens, json, webSearch });
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    const content = [];
    let usage = null;
    let stopReason = null;
    let replyModel = body.model;
    try {
        for (let turn = 0; turn < 4; turn++) {
            const messages = content.length ? [...body.messages, { role: 'assistant', content }] : body.messages;
            const res = await fetchImpl(`${ANTHROPIC_API}/messages`, {
                method: 'POST',
                headers: { 'x-api-key': apiKey, 'anthropic-version': ANTHROPIC_VERSION, 'content-type': 'application/json' },
                body: JSON.stringify({ ...body, messages }),
                signal: ac.signal,
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw claudeHttpError(res.status, data, res.statusText);
            content.push(...(Array.isArray(data.content) ? data.content : []));
            replyModel = data.model || replyModel;
            stopReason = data.stop_reason || null;
            if (data.usage) {
                const prev = usage || {};
                usage = {
                    input_tokens: (prev.input_tokens || 0) + (data.usage.input_tokens || 0),
                    output_tokens: (prev.output_tokens || 0) + (data.usage.output_tokens || 0),
                    web_search_requests: (prev.web_search_requests || 0) + (data.usage.server_tool_use?.web_search_requests || 0),
                };
            }
            if (stopReason !== 'pause_turn') break;
        }
    } catch (e) {
        if (ac.signal.aborted) {
            const err = new Error(`Claude did not answer within ${Math.round(timeoutMs / 1000)} s`);
            err.timedOut = true;
            err.noRetry = true;
            throw err;
        }
        throw e;
    } finally {
        clearTimeout(timer);
    }
    const { text, sources, searches } = readClaudeReply(content);
    return { text, model: replyModel, stopReason, usage, partial: false, sources, searches };
}

/** The Claude models a key may use (newest first, as Anthropic lists them). */
export async function listClaudeModels(apiKey, { fetchImpl = globalThis.fetch, timeoutMs = 10000 } = {}) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
        const res = await fetchImpl(`${ANTHROPIC_API}/models?limit=100`, {
            headers: { 'x-api-key': apiKey, 'anthropic-version': ANTHROPIC_VERSION },
            signal: ac.signal,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.error?.message || `Claude refused the key (HTTP ${res.status})`);
        return (Array.isArray(data.data) ? data.data : []).map((m) => m?.id).filter(isClaudeModel);
    } finally {
        clearTimeout(timer);
    }
}
