/**
 * Session storage: everything BOQ Flow keeps in Supabase Storage while a BOQ is open —
 * extracted product images, Lens share copies, crops, temporary and manual uploads,
 * uploaded plans. None of it outlives the session: it is wiped on refresh, reload, close
 * and reset. Only the brand database stays: its tables, and its images in
 * `product-images` and `fabrication-assets`.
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
            const created = Date.parse(item.created_at || item.updated_at || '');
            if (!(created >= before)) found.push(path);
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
 * Deletes the session files in every session bucket.
 *
 * @param client  Supabase client with storage rights (service role: the other buckets refuse anon deletes)
 * @param options.now          the moment of the wipe; files uploaded after it (less CLOCK_SLACK_MS) stay
 * @param options.olderThanMs  keep files younger than this (start-up sweeps, so a cold start never
 *                             pulls images from under an open BOQ)
 * @param options.budgetMs     stop after this long; what is left goes at the next wipe
 * @returns {{ removed: number, left: number, timedOut: boolean, errors: string[] }}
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
