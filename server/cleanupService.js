import { promises as fs } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { deleteFromSupabase, supabase, supabaseAdmin } from './utils/supabaseStorage.js';
import { wipeSessionStorage as wipeStorage, wipeSingleSessionStorage } from './utils/sessionStorage.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Destructive storage ops (list+remove) must use the service-role admin client
// so they aren't blocked by Storage RLS on Vercel. Anon client can read a
// public bucket but cannot delete, which silently left extracted-images behind.
const admin = () => supabaseAdmin || supabase;

// Everything BOQ Flow stores while a BOQ is open is session data: extracted images, Lens
// share copies, crops, temporary and manual uploads, uploaded plans (utils/sessionStorage.js
// lists the buckets). All of it is wiped on refresh, reload, close and reset; only the brand
// database stays (its tables, `product-images` and `fabrication-assets`).
// Start-up and the periodic sweep only take session files over a day old: a serverless cold
// start can happen while a BOQ is open, and must not pull its images away.
const STALE_MS = 2 * 60 * 60 * 1000;

/**
 * Service to manage file and cloud blob cleanup on session end
 */
class CleanupService {
    constructor() {
        this.sessions = new Map(); // sessionId -> { files: Set, folders: Set, cloudFolders: Set, blobs: Map<url, {path, bucket}> }
        this.cleanupTimeout = 2 * 60 * 60 * 1000; // 2 hours
        this.timers = new Map(); // sessionId -> timeout

        // Sweep for sessions nobody closed every 3 hours (session files over a
        // day old; see performDeepCloudCleanup). Refresh, reload, close and
        // reset wipe everything at once.
        this.deepCleanupInterval = setInterval(() => {
            this.performDeepCloudCleanup().catch(err =>
                console.error('[Cleanup] Deep cleanup error:', err)
            );
        }, 3 * 60 * 60 * 1000);
    }

    getOrCreateSession(sessionId) {
        if (!sessionId) return null;
        if (!this.sessions.has(sessionId)) {
            this.sessions.set(sessionId, {
                files: new Set(),
                folders: new Set(),
                cloudFolders: new Set(),
                blobs: new Map()
            });
        }
        return this.sessions.get(sessionId);
    }

    trackFile(sessionId, filePath) {
        const session = this.getOrCreateSession(sessionId);
        if (!session) return;
        session.files.add(filePath);
        this.resetCleanupTimer(sessionId);
    }

    trackFolder(sessionId, folderPath) {
        const session = this.getOrCreateSession(sessionId);
        if (!session) return;
        session.folders.add(folderPath);
        this.resetCleanupTimer(sessionId);
    }

    trackCloudFolder(sessionId, bucket, folderPath) {
        const session = this.getOrCreateSession(sessionId);
        if (!session) return;
        session.cloudFolders.add({ bucket, path: folderPath });
        this.resetCleanupTimer(sessionId);
    }

    /**
     * @param {string} sessionId 
     * @param {string|Object} blobData - Either a URL string or { url, path, bucket }
     */
    trackBlob(sessionId, blobData) {
        const session = this.getOrCreateSession(sessionId);
        if (!session) return;

        if (typeof blobData === 'string') {
            // Legacy support or fallback
            session.blobs.set(blobData, { url: blobData });
        } else {
            session.blobs.set(blobData.url, {
                url: blobData.url,
                path: blobData.path,
                bucket: blobData.bucket || 'assets'
            });
        }
        this.resetCleanupTimer(sessionId);
    }

    resetCleanupTimer(sessionId) {
        if (!sessionId) return;
        if (this.timers.has(sessionId)) {
            clearTimeout(this.timers.get(sessionId));
        }
        const timer = setTimeout(() => {
            this.cleanupSession(sessionId);
        }, this.cleanupTimeout);
        this.timers.set(sessionId, timer);
    }

    async cleanupSession(sessionId) {
        console.log(`[Cleanup] Starting cleanup for session: ${sessionId}`);
        const session = this.sessions.get(sessionId);
        if (!session) return;

        // 1. Cleanup local files
        for (const filePath of session.files) {
            try {
                const exists = await fs.access(filePath).then(() => true).catch(() => false);
                if (exists) {
                    await fs.unlink(filePath);
                    console.log(`[Cleanup] Deleted local file: ${path.basename(filePath)}`);
                }
            } catch (error) {
                console.error(`[Cleanup] Failed to delete file ${filePath}:`, error.message);
            }
        }

        // 2. Cleanup cloud assets
        for (const [url, meta] of session.blobs) {
            try {
                if (supabase && url.includes('supabase.co')) {
                    let bucket = meta.bucket || 'assets';
                    let filePath = meta.path;

                    // Fallback to URL parsing if path is missing
                    if (!filePath) {
                        const parts = url.split(`/${bucket}/`);
                        if (parts.length > 1) {
                            // Strip query params if any
                            filePath = parts[1].split('?')[0];
                        }
                    }

                    if (filePath) {
                        await deleteFromSupabase(bucket, filePath);
                        console.log(`[Cleanup] Deleted Supabase asset: ${filePath} from ${bucket}`);
                    }
                }
            } catch (error) {
                console.error(`[Cleanup] Failed to delete blob ${url}:`, error.message);
            }
        }

        // 3. Cleanup cloud folders
        const client = admin();
        for (const cloudFolder of session.cloudFolders) {
            try {
                if (client) {
                    const { data: files } = await client.storage.from(cloudFolder.bucket).list(cloudFolder.path);
                    if (files && files.length > 0) {
                        const paths = files.map(f => `${cloudFolder.path}/${f.name}`);
                        const { error: rmErr } = await client.storage.from(cloudFolder.bucket).remove(paths);
                        if (rmErr) console.warn(`[Cleanup] remove failed (${cloudFolder.path}):`, rmErr.message);
                    }
                    console.log(`[Cleanup] Deleted Supabase folder: ${cloudFolder.path}`);
                }
            } catch (error) {
                console.error(`[Cleanup] Failed to delete cloud folder ${cloudFolder.path}:`, error.message);
            }
        }

        // 4. Cleanup local folders
        for (const folderPath of session.folders) {
            try {
                const exists = await fs.access(folderPath).then(() => true).catch(() => false);
                if (exists) {
                    await fs.rm(folderPath, { recursive: true, force: true });
                    console.log(`[Cleanup] Deleted local folder: ${path.basename(folderPath)}`);
                }
            } catch (error) {
                console.error(`[Cleanup] Failed to delete folder ${folderPath}:`, error.message);
            }
        }

        this.sessions.delete(sessionId);
        if (this.timers.has(sessionId)) {
            clearTimeout(this.timers.get(sessionId));
            this.timers.delete(sessionId);
        }
        console.log(`[Cleanup] Session ${sessionId} cleaned successfully.`);
    }

    async wipeSingleSession(sessionId, options = {}) {
        const client = admin();
        if (!client) return { removed: 0, left: 0, timedOut: false, errors: [], jobsRemoved: 0 };
        const result = await wipeSingleSessionStorage(client, sessionId, options);
        const left = result.left ? `, ${result.left} left` : '';
        console.log(`[Cleanup] 🗑️ Session "${sessionId}" storage: ${result.removed} files removed${left}.`);
        for (const err of (result.errors || []).slice(0, 5)) console.warn('[Cleanup]', err);
        return result;
    }

    /**
     * Wipes all session data in storage, everything but the brand database: extracted
     * images, Lens share copies, crops, temporary and manual uploads, uploaded plans.
     * Runs on refresh, reload, close and reset. Files uploaded after the call began stay.
     */
    async wipeSessionStorage(options = {}) {
        const client = admin();
        if (!client) return { removed: 0, left: 0, timedOut: false, errors: [] };
        const result = await wipeStorage(client, options);
        const left = result.left ? `, ${result.left} left` : '';
        const more = result.timedOut ? ' (time budget reached: the rest goes next time)' : '';
        console.log(`[Cleanup] 🗑️ Session storage: ${result.removed} files removed${left}${more}.`);
        for (const err of result.errors.slice(0, 5)) console.warn('[Cleanup]', err);
        return result;
    }

    /** Older name of the whole session wipe. */
    async cleanupEphemeralFolders() {
        return this.wipeSessionStorage();
    }

    /** Older name of the whole session wipe. */
    async cleanupExtractedImages() {
        return this.wipeSessionStorage();
    }

    /**
     * Sweep for sessions nobody closed (a crashed tab, a lost beacon): session files over a
     * day old. Runs at start-up and every 3 hours, and never takes files an open BOQ may show.
     */
    async performDeepCloudCleanup() {
        return this.wipeSessionStorage({ olderThanMs: STALE_MS });
    }

    async cleanupAll() {
        console.log('[Cleanup] Performing bulk cleanup of all tracked sessions...');
        const sessionIds = Array.from(this.sessions.keys());
        for (const sessionId of sessionIds) {
            await this.cleanupSession(sessionId);
        }

        // All session data in storage (handles stateless instances: nothing is tracked there).
        await this.wipeSessionStorage();

        try {
            const isVercel = process.env.VERCEL === '1';
            const uploadsDir = isVercel ? '/tmp/uploads' : path.join(__dirname, '../uploads');

            const exists = await fs.access(uploadsDir).then(() => true).catch(() => false);
            if (!exists) return;

            const entries = await fs.readdir(uploadsDir, { withFileTypes: true });
            for (const entry of entries) {
                if (entry.name === 'brands') continue;
                const fullPath = path.join(uploadsDir, entry.name);
                try {
                    await fs.rm(fullPath, { recursive: true, force: true });
                } catch (e) { /* silent skip */ }
            }
        } catch (error) {
            console.warn('[Cleanup] Bulk directory cleanup skipped:', error.message);
        }
    }
}

export { CleanupService };