/**
 * Who may do what on the API.
 *
 * Reading stays open: the landing page, the catalogue and the radar work for visitors.
 * Anything that writes, uploads or calls an AI model needs a signed-in user (Supabase
 * Auth; the browser sends the session's access token as a bearer token). AI calls made
 * on the app's own keys are also counted per user per day, so one account cannot spend
 * the app's credit without limit; calls made with the user's own key are not counted.
 */
import { createHash } from 'node:crypto';
import { supabaseAdmin } from './utils/supabaseStorage.js';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Writes that stay open, with why. Paths are relative to /api. */
const OPEN_WRITES = [
    /^\/cleanup\/session$/, // the page clears its own scratch folder on load, before anyone signs in
    /^\/tender\//, // the Auto Browser extension calls these and cannot sign in
];

/** Requests that call an AI model on the app's keys unless the user sends their own. */
const PAID = [
    /^\/analyze-plan$/,
    /^\/auto-match/,
    /^\/ai\/(live-alternatives|match-fitout|semantic-match)$/,
    /^\/ve-/,
    /^\/multi-budget\//,
    /^\/extract\/vision$/,
    /^\/scrape-ai$/,
    /^\/lens\//,
    /^\/image\/lens-share$/,
    /^\/llm-proxy\//,
    /^\/models\/enrich$/,
    /^\/brands\/enrich$/,
    /^\/scanner\/(scan|enrich|digest\/run|projects\/[^/]+\/(starter-boq|enrich)|enrich\/)/,
];

/** AI calls a user may make on the app's keys in one day (UTC). */
export const DAILY_AI_LIMIT = Math.max(1, Number(process.env.AI_DAILY_LIMIT) || 1000);

const OWN_KEY_HEADERS = ['x-google-api-key', 'x-google-free-key', 'x-openrouter-key', 'x-nvidia-key'];

export const needsSignIn = (method, path) => !READ_METHODS.has(String(method).toUpperCase()) && !OPEN_WRITES.some((rx) => rx.test(path));
export const isPaid = (path) => PAID.some((rx) => rx.test(path));
const keyIn = (headers, h) => String(headers[h] || '').replace(/^\[|\]$/g, '').trim().length > 10;
// A Claude key counts only while Claude is the chosen engine: otherwise the calls run on the app's keys.
const claudeChosen = (headers) => String(headers['x-ai-provider'] || headers['x-provider'] || '').toLowerCase() === 'anthropic';
export const usesOwnKey = (headers = {}) =>
    OWN_KEY_HEADERS.some((h) => keyIn(headers, h)) || (claudeChosen(headers) && keyIn(headers, 'x-anthropic-key'));

// A verified token is remembered for a few minutes, so a burst of requests checks it once.
const verified = new Map();
const VERIFIED_FOR_MS = 5 * 60_000;

const tokenOf = (req) => {
    const h = req.headers.authorization || '';
    const m = /^Bearer\s+(.+)$/i.exec(h);
    return m ? m[1].trim() : '';
};

/** The signed-in user for a request, or null. */
export async function userOf(req, { auth = supabaseAdmin?.auth } = {}) {
    const token = tokenOf(req);
    if (!token || !auth) return null;
    const key = createHash('sha256').update(token).digest('hex');
    const hit = verified.get(key);
    if (hit && hit.until > Date.now()) return hit.user;
    try {
        const { data, error } = await auth.getUser(token);
        if (error || !data?.user) return null;
        const user = { id: data.user.id, email: data.user.email || '' };
        verified.set(key, { user, until: Date.now() + VERIFIED_FOR_MS });
        if (verified.size > 5000) verified.delete(verified.keys().next().value);
        return user;
    } catch {
        return null;
    }
}

/**
 * Counts one AI call for the user today. Resolves { allowed, used }. When the counter
 * cannot be reached the call is allowed (and logged): a broken counter must not stop work.
 */
export async function countAiCall(userId, { db = supabaseAdmin, limit = DAILY_AI_LIMIT } = {}) {
    try {
        const { data, error } = await db.rpc('bump_api_usage', { p_user: userId, p_limit: limit });
        if (error) throw error;
        const used = Number(data);
        return { allowed: used > 0, used: used > 0 ? used : limit };
    } catch (e) {
        console.warn('[authGuard] usage counter unavailable, call allowed:', e?.message || e);
        return { allowed: true, used: null };
    }
}

export function createAuthGuard({ getUser = userOf, count = countAiCall } = {}) {
    return async function authGuard(req, res, next) {
        const path = req.path || req.url || '';
        if (!needsSignIn(req.method, path)) return next();
        const user = await getUser(req);
        if (!user) {
            return res.status(401).json({
                code: 'AUTH_REQUIRED',
                error: 'Sign in to use this. Reading the catalogue and the radar stays open; actions need an account.',
            });
        }
        req.user = user;
        if (isPaid(path) && !usesOwnKey(req.headers)) {
            const { allowed, used } = await count(user.id);
            if (!allowed) {
                return res.status(429).json({
                    code: 'DAILY_AI_LIMIT',
                    error: `You have used today's ${DAILY_AI_LIMIT} AI calls on the app's keys. Add your own key in Settings, or try again tomorrow.`,
                });
            }
            if (used) res.setHeader('X-AI-Calls-Today', String(used));
        }
        return next();
    };
}

export const authGuard = createAuthGuard();
