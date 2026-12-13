/**
 * The signed-in user, and the token every API request carries.
 *
 * Sign-in is Supabase Auth (email and password, open sign-up). The server lets anyone
 * read, but writes, uploads and AI calls need the session's access token
 * (server/authGuard.js). Rather than touch the hundreds of requests the app makes,
 * fetch and XMLHttpRequest are wrapped once: a request to this app's own /api gets the
 * token added, and an answer that says sign-in is needed (401) or the daily AI limit
 * is reached (429) is announced to the page (AUTH_EVENT, LIMIT_EVENT).
 */
import { getApiBase } from '../utils/apiBase';

export const AUTH_EVENT = 'boqflow:auth-required';
export const LIMIT_EVENT = 'boqflow:ai-limit';
/** The user came back from a password-reset link and should choose a new password. */
export const RECOVERY_EVENT = 'boqflow:password-recovery';

let client = null;
let clientPromise = null;
let token = '';
let user = null;
const listeners = new Set();

const notify = () => { for (const fn of listeners) { try { fn(user); } catch { /* a listener's own problem */ } } };

/** The Supabase client; settings come from the build or, failing that, from the server. */
export function authClient() {
    if (client) return Promise.resolve(client);
    if (!clientPromise) {
        clientPromise = (async () => {
            const env = import.meta.env || {};
            let url = env.VITE_SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '';
            let key = env.VITE_SUPABASE_ANON_KEY || env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
            if (!url || !key) {
                const res = await fetch(`${getApiBase()}/api/storage/config`);
                const cfg = res.ok ? await res.json() : {};
                url = url || cfg.url || '';
                key = key || cfg.anonKey || '';
            }
            if (!url || !key) throw new Error('Sign-in is not set up on this server.');
            const { createClient } = await import('@supabase/supabase-js');
            client = createClient(String(url).trim(), String(key).trim(), {
                auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'boqflow-auth' },
            });
            const { data } = await client.auth.getSession();
            token = data?.session?.access_token || '';
            user = data?.session?.user || null;
            client.auth.onAuthStateChange((event, session) => {
                token = session?.access_token || '';
                user = session?.user || null;
                notify();
                if (event === 'PASSWORD_RECOVERY' && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(RECOVERY_EVENT));
            });
            notify();
            return client;
        })().catch((e) => {
            clientPromise = null;
            throw e;
        });
    }
    return clientPromise;
}

export const currentUser = () => user;
export const currentToken = () => token;

/** Calls `fn(user)` now and on every change; returns how to stop. */
export function onUserChange(fn) {
    listeners.add(fn);
    fn(user);
    return () => listeners.delete(fn);
}

export async function signIn(email, password) {
    const c = await authClient();
    const { data, error } = await c.auth.signInWithPassword({ email: email.trim(), password });
    if (error) throw error;
    return data.user;
}

/** Resolves { user, needsConfirmation }: the project may ask new users to confirm their email first. */
export async function signUp(email, password) {
    const c = await authClient();
    const { data, error } = await c.auth.signUp({
        email: email.trim(),
        password,
        options: { emailRedirectTo: typeof window !== 'undefined' ? window.location.origin : undefined },
    });
    if (error) throw error;
    return { user: data.user, needsConfirmation: !data.session };
}

export async function sendPasswordReset(email) {
    const c = await authClient();
    const { error } = await c.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: typeof window !== 'undefined' ? window.location.origin : undefined,
    });
    if (error) throw error;
}

export async function setNewPassword(password) {
    const c = await authClient();
    const { error } = await c.auth.updateUser({ password });
    if (error) throw error;
}

export async function signOut() {
    const c = await authClient();
    await c.auth.signOut();
}

// ---------------------------------------------------------------- requests

/** True for a request to this app's own API. */
export function isOwnApi(url, { base = getApiBase(), origin = typeof window !== 'undefined' ? window.location.origin : '' } = {}) {
    let u;
    try {
        u = new URL(String(url), origin || 'http://localhost');
    } catch {
        return false;
    }
    if (!u.pathname.startsWith('/api/')) return false;
    const allowed = new Set([origin]);
    if (base) {
        try { allowed.add(new URL(base).origin); } catch { /* a relative base is this origin */ }
    }
    return allowed.has(u.origin);
}

const announce = async (status, readBody) => {
    if (typeof window === 'undefined' || (status !== 401 && status !== 429)) return;
    let body = {};
    try { body = (await readBody()) || {}; } catch { /* not JSON */ }
    if (status === 401 && body.code === 'AUTH_REQUIRED') window.dispatchEvent(new CustomEvent(AUTH_EVENT, { detail: body }));
    if (status === 429 && body.code === 'DAILY_AI_LIMIT') window.dispatchEvent(new CustomEvent(LIMIT_EVENT, { detail: body }));
};

let installed = false;

/** Wraps fetch and XMLHttpRequest once, for the whole page. */
export function installAuthFetch() {
    if (installed || typeof window === 'undefined') return;
    installed = true;
    authClient().catch(() => { /* sign-in unavailable: requests go out without a token */ });

    const sessionHeaders = (headers) => {
        try {
            const sid = typeof sessionStorage !== 'undefined' ? (sessionStorage.getItem('boq_session_id') || '') : '';
            if (sid && !headers.has('x-session-id')) headers.set('x-session-id', sid);
        } catch { /* ignore */ }
    };

    const nativeFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
        const url = typeof input === 'string' || input instanceof URL ? String(input) : input?.url;
        if (!isOwnApi(url)) {
            return nativeFetch(input, init);
        }
        const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
        if (token && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`);
        sessionHeaders(headers);
        const res = input instanceof Request && !init
            ? await nativeFetch(new Request(input, { headers }))
            : await nativeFetch(input, { ...init, headers });
        announce(res.status, () => res.clone().json());
        return res;
    };

    const XHR = window.XMLHttpRequest;
    if (XHR?.prototype) {
        const open = XHR.prototype.open;
        const setRequestHeader = XHR.prototype.setRequestHeader;
        const send = XHR.prototype.send;
        XHR.prototype.open = function (method, url, ...rest) {
            this.__boqflowOwnApi = isOwnApi(url);
            this.__boqflowHeaders = new Set();
            return open.call(this, method, url, ...rest);
        };
        XHR.prototype.setRequestHeader = function (name, value) {
            if (this.__boqflowHeaders && typeof name === 'string') {
                this.__boqflowHeaders.add(name.toLowerCase());
            }
            return setRequestHeader.call(this, name, value);
        };
        XHR.prototype.send = function (body) {
            if (this.__boqflowOwnApi) {
                const seen = this.__boqflowHeaders || new Set();
                if (token && !seen.has('authorization')) {
                    try { setRequestHeader.call(this, 'Authorization', `Bearer ${token}`); } catch { /* already sent */ }
                }
                try {
                    const sid = typeof sessionStorage !== 'undefined' ? (sessionStorage.getItem('boq_session_id') || '') : '';
                    if (sid && !seen.has('x-session-id')) setRequestHeader.call(this, 'x-session-id', sid);
                } catch { /* ignore */ }
                this.addEventListener('load', () => {
                    announce(this.status, () => (this.responseType === '' || this.responseType === 'text' ? JSON.parse(this.responseText) : this.response));
                });
            }
            return send.call(this, body);
        };
    }
}
