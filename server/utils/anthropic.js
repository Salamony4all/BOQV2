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

/** The request body for one call. */
export function claudeRequest({ model, system, user, assets = [], maxTokens = 8192, json = true }) {
    const sys = [system ? String(system) : '', json ? JSON_ONLY : ''].filter(Boolean).join('\n\n');
    return {
        model: isClaudeModel(model) ? String(model).trim() : DEFAULT_CLAUDE_MODEL,
        max_tokens: maxTokens,
        ...(sys ? { system: sys } : {}),
        messages: [{ role: 'user', content: claudeContent(user, assets) }],
    };
}

/**
 * One call to Claude. Resolves { text, model, stopReason, usage }. Errors carry Claude's own
 * message and HTTP status (an empty credit balance, a refused key, an overloaded model).
 */
export async function callClaude({ apiKey, model, system, user, assets = [], maxTokens = 8192, timeoutMs = 60000, json = true, fetchImpl = globalThis.fetch }) {
    if (!apiKey) throw new Error('Claude API key is not configured. Open Settings → AI Configuration to add your key.');
    const body = claudeRequest({ model, system, user, assets, maxTokens, json });
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
        const res = await fetchImpl(`${ANTHROPIC_API}/messages`, {
            method: 'POST',
            headers: { 'x-api-key': apiKey, 'anthropic-version': ANTHROPIC_VERSION, 'content-type': 'application/json' },
            body: JSON.stringify(body),
            signal: ac.signal,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            const err = new Error(`Claude (${res.status}): ${data?.error?.message || res.statusText || 'request failed'}`);
            err.status = res.status;
            err.claudeError = data?.error?.type || null;
            // a refused key, an empty credit balance or a bad request does not clear by asking again
            err.noRetry = [400, 401, 403, 404, 413].includes(res.status);
            throw err;
        }
        const text = (Array.isArray(data.content) ? data.content : []).filter((b) => b?.type === 'text').map((b) => b.text).join('');
        return { text, model: data.model || body.model, stopReason: data.stop_reason || null, usage: data.usage || null };
    } catch (e) {
        if (ac.signal.aborted) {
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
