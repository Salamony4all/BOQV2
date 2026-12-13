/**
 * Session storage: everything BOQ Flow keeps in Supabase Storage while a BOQ is open —
 * extracted product images, Lens share copies, crops, temporary and manual uploads,
 * uploaded plans. None of it outlives the session: it is wiped immediately on session end
 * (zero files kept after session) while isolating concurrent active sessions by session prefix.
 * Only the brand database stays: its tables, and its images in `product-images` and
 * `fabrication-assets`.
 *
 * Pure: takes a Supabase client (or anything with the same `storage.from(bucket)`
 * `list` / `remove` calls), so it can be tested without a network.
 */

/** Buckets that hold session data only. */
export const SESSION_BUCKETS = ['assets', 'extracted-images', 'plan-uploads'];

/** Buckets that belong to the brand database. Never wiped, whatever the caller asks. */
export const BRAND_BUCKETS = ['product-images', 'fabrication-assets'];

/** Files uploaded this close to a wipe are left for the next one (clocks of two servers differ). */
export const CLOCK_SLACK_MS = 5000;

const PAGE = 1000;
const FOLDERS_AT_ONCE = 8;
const BATCHES_AT_ONCE = 4;
const MAX_DEPTH = 8;

/** Sanitize a session ID for safe Supabase storage prefixes (returns '' if invalid). */
export function normalizeSessionId(raw) {
    // Handle comma-joined duplicate headers (e.g. "sess_abc, sess_abc") by taking the first valid token
    const first = Array.isArray(raw) ? raw[0] : String(raw || '').split(',')[0];
    const clean = String(first || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
    if (!clean || clean === 'default' || clean === 'undefined' || clean === 'null' || clean.length < 4) return '';
    return clean;
}

/** Resolve canonical per-session storage prefix (`sessions/<sessionId>`). */
export function resolveSafeSessionPrefix(reqOrSid) {
    const raw = typeof reqOrSid === 'string'
        ? reqOrSid
        : (reqOrSid?.headers?.['x-session-id'] || reqOrSid?.body?.sessionId || reqOrSid?.query?.sessionId || '');
    const clean = normalizeSessionId(raw);
    return clean ? `sessions/${clean}` : 'sessions/ephemeral';
}

/** Every entry in one folder. Storage may return fewer than asked for, so page until empty. */
async function listFolder(store, prefix) {
    const out = [];
    let offset = 0;
    let lastFirst = null;
    for (;;) {
        const { data, error } = await store.list(prefix, { limit: PAGE, offset, sortBy: { column: 'name', order: 'asc' } });
        if (error) throw new Error(error.message || String(error));
        if (!data || data.length === 0) break;
        // A store that ignores the offset would hand back the same page forever.
        if (data[0]?.name === lastFirst) break;
        lastFirst = data[0]?.name ?? null;
        out.push(...data);
        offset += data.length;
    }
    return out;
}

/** Paths of the files under `prefix` created before `before` (a file with no date counts as old). */
async function collectFiles(store, prefix, before, deadline, found, errors, depth = 0) {
    if (Date.now() > deadline) return;
    const items = await listFolder(store, prefix);
    const folders = [];
    for (const item of items) {
        if (!item?.name) continue;
        const path = prefix ? `${prefix}/${item.name}` : item.name;
        if (item.id) {
            if (before === Infinity) {
                found.push(path);
            } else {
                const created = Date.parse(item.created_at || item.updated_at || '');
                if (!(created >= before)) found.push(path);
            }
        } else if (depth < MAX_DEPTH) {
            folders.push(path);
        }
    }
    for (let i = 0; i < folders.length; i += FOLDERS_AT_ONCE) {
        if (Date.now() > deadline) return;
        await Promise.all(folders.slice(i, i + FOLDERS_AT_ONCE).map((folder) =>
            collectFiles(store, folder, before, deadline, found, errors, depth + 1)
                .catch((err) => errors.push(`${folder}: ${err.message}`))));
    }
}

async function removeFiles(store, paths, deadline, errors) {
    const batches = [];
    for (let i = 0; i < paths.length; i += PAGE) batches.push(paths.slice(i, i + PAGE));
    let removed = 0;
    for (let i = 0; i < batches.length; i += BATCHES_AT_ONCE) {
        if (Date.now() > deadline) break;
        const done = await Promise.all(batches.slice(i, i + BATCHES_AT_ONCE).map(async (batch) => {
            const { error } = await store.remove(batch);
            if (error) {
                errors.push(`remove: ${error.message || String(error)}`);
                return 0;
            }
            return batch.length;
        }));
        removed += done.reduce((a, b) => a + b, 0);
    }
    return removed;
}

/**
 * Deletes ALL files belonging strictly to one `sessionId` immediately (`before = Infinity`,
 * zero files retained after session end), without touching concurrent active users' sessions
 * or brand buckets. Also purges matching `public.plan_jobs` rows if a DB client is available.
 */
export async function wipeSingleSessionStorage(client, sessionId, { budgetMs = 20000, buckets = SESSION_BUCKETS } = {}) {
    const result = { removed: 0, left: 0, timedOut: false, errors: [], jobsRemoved: 0 };
    const cleanSid = normalizeSessionId(sessionId);
    if (!cleanSid) {
        result.errors.push('invalid sessionId');
        return result;
    }
    if (!client?.storage?.from) return result;

    const prefixes = [
        `sessions/${cleanSid}`,
        `extracted-images/${cleanSid}`,
        `mupdf-crops/${cleanSid}`,
        `temp-uploads/${cleanSid}`,
    ];
    const deadline = Date.now() + budgetMs;

    for (const bucket of buckets) {
        if (BRAND_BUCKETS.includes(bucket)) continue;
        if (Date.now() > deadline) { result.timedOut = true; break; }
        const store = client.storage.from(bucket);
        const found = [];
        for (const prefix of prefixes) {
            if (Date.now() > deadline) { result.timedOut = true; break; }
            try {
                await collectFiles(store, prefix, Infinity, deadline, found, result.errors);
            } catch (err) {
                const msg = err.message || String(err);
                if (!/not found/i.test(msg)) result.errors.push(`${bucket}/${prefix}: ${msg}`);
            }
        }
        if (found.length > 0) {
            const uniqueFound = Array.from(new Set(found));
            const removed = await removeFiles(store, uniqueFound, deadline, result.errors);
            result.removed += removed;
            result.left += uniqueFound.length - removed;
        }
        if (Date.now() > deadline) result.timedOut = true;
    }

    // Best-effort purge of transient plan_jobs rows linked to this session prefix
    if (typeof client.from === 'function') {
        try {
            const { data: rows } = await client
                .from('plan_jobs')
                .select('id, storage_paths')
                .limit(200);
            const victimIds = (Array.isArray(rows) ? rows : [])
                .filter((r) => JSON.stringify(r?.storage_paths || '').includes(cleanSid))
                .map((r) => r.id)
                .filter(Boolean);
            if (victimIds.length > 0) {
                const { error } = await client.from('plan_jobs').delete().in('id', victimIds);
                if (!error) result.jobsRemoved = victimIds.length;
            }
        } catch { /* non-fatal */ }
    }

    return result;
}

/**
 * Deletes stale session files across all session buckets (used by orphan/deep sweep & admin /reset).
 */
export async function wipeSessionStorage(client, { now = Date.now(), olderThanMs = 0, budgetMs = 25000, buckets = SESSION_BUCKETS } = {}) {
    const result = { removed: 0, left: 0, timedOut: false, errors: [] };
    if (!client?.storage?.from) return result;
    const before = now - Math.max(olderThanMs, CLOCK_SLACK_MS);
    const deadline = Date.now() + budgetMs;
    for (const bucket of buckets) {
        if (BRAND_BUCKETS.includes(bucket)) continue;
        if (Date.now() > deadline) { result.timedOut = true; break; }
        const store = client.storage.from(bucket);
        const found = [];
        try {
            await collectFiles(store, '', before, deadline, found, result.errors);
        } catch (err) {
            result.errors.push(`${bucket}: ${err.message}`);
        }
        const removed = await removeFiles(store, found, deadline, result.errors);
        result.removed += removed;
        result.left += found.length - removed;
        if (Date.now() > deadline) result.timedOut = true;
    }
    return result;
}
