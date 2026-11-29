/**
 * Catalogue review. Auto-matching finds products (and sometimes whole brands) on makers' sites.
 * They used to be written straight into the shared catalogue; now they wait in
 * public.catalog_review_queue until a catalogue admin approves them. Approving writes them with
 * the same storage calls the matcher used. Catalogue-changing routes are for admins only.
 */
import { supabaseAdmin } from './utils/supabaseStorage.js';

const ADMIN_CACHE_MS = 5 * 60_000;
const adminCache = new Map();
const envAdmins = () => String(process.env.CATALOG_ADMIN_EMAILS || '').split(/[,;\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);

/** True when the user may approve, delete or scrape catalogue entries. */
export async function isCatalogAdmin(user, { db = supabaseAdmin } = {}) {
  if (!user?.id) return false;
  if (user.email && envAdmins().includes(String(user.email).toLowerCase())) return true;
  const hit = adminCache.get(user.id);
  if (hit && hit.until > Date.now()) return hit.admin;
  let admin = false;
  try {
    const { data, error } = await db.from('catalog_admins').select('user_id').eq('user_id', user.id).maybeSingle();
    if (error) throw error;
    admin = Boolean(data);
  } catch (e) {
    console.warn('[CatalogReview] admin lookup failed:', e?.message || e);
  }
  adminCache.set(user.id, { admin, until: Date.now() + ADMIN_CACHE_MS });
  return admin;
}

/** Express guard for routes that change the catalogue directly. */
export function requireCatalogAdmin({ getUser, isAdmin = isCatalogAdmin } = {}) {
  return async (req, res, next) => {
    const user = req.user || (getUser ? await getUser(req) : null);
    if (user && await isAdmin(user)) { req.user = user; return next(); }
    return res.status(403).json({
      code: 'CATALOG_ADMIN_ONLY',
      error: 'Only a catalogue admin can change the catalogue directly. Matches you run are sent for review.',
    });
  };
}

/**
 * Put a found product (or a new brand with its first product) up for review.
 * Returns { queued: true } or { queued: false } when the queue cannot be reached, in which case
 * the caller writes as before (local runs without the database).
 */
export async function queueCatalogChange({ kind, brand, budgetTier = 'mid', payload, source = '', userId = null }, { db = supabaseAdmin } = {}) {
  if (!db || !brand || !payload) return { queued: false };
  const model = String(payload.model || payload.products?.[0]?.model || '').trim();
  const row = { kind, brand: String(brand).trim(), model, budget_tier: budgetTier || 'mid', payload, source: String(source || '').slice(0, 120), requested_by: userId, status: 'pending', updated_at: new Date().toISOString() };
  try {
    const key = `${row.brand} ${model}`.toLowerCase().replace(/\s+/g, ' ');
    const { data: existing, error: findErr } = await db.from('catalog_review_queue').select('id').eq('status', 'pending').eq('model_key', key).maybeSingle();
    if (findErr) throw findErr;
    const { error } = existing
      ? await db.from('catalog_review_queue').update({ payload, kind, source: row.source, updated_at: row.updated_at }).eq('id', existing.id)
      : await db.from('catalog_review_queue').insert(row);
    if (error) throw error;
    return { queued: true };
  } catch (e) {
    console.warn('[CatalogReview] could not queue, writing directly:', e?.message || e);
    return { queued: false };
  }
}

export async function listReview({ status = 'pending', limit = 100 } = {}, { db = supabaseAdmin } = {}) {
  const { data, error } = await db.from('catalog_review_queue').select('id, kind, brand, model, budget_tier, payload, source, status, created_at, updated_at')
    .eq('status', status).order('created_at', { ascending: false }).limit(Math.min(500, limit));
  if (error) throw error;
  return data || [];
}

export async function countPending({ db = supabaseAdmin } = {}) {
  const { count, error } = await db.from('catalog_review_queue').select('id', { count: 'exact', head: true }).eq('status', 'pending');
  if (error) throw error;
  return count || 0;
}

/**
 * Approve or reject entries. Approving writes each one with `apply(entry)` (the storage calls);
 * an entry whose write fails stays pending and is reported.
 */
export async function decide(ids, decision, { userId, apply }, { db = supabaseAdmin } = {}) {
  const { data: rows, error } = await db.from('catalog_review_queue').select('*').in('id', ids).eq('status', 'pending');
  if (error) throw error;
  const done = [], failed = [];
  for (const entry of rows || []) {
    try {
      if (decision === 'approved') await apply(entry);
      const { error: upErr } = await db.from('catalog_review_queue').update({ status: decision, decided_by: userId, decided_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq('id', entry.id);
      if (upErr) throw upErr;
      done.push(entry.id);
    } catch (e) {
      failed.push({ id: entry.id, error: String(e?.message || e) });
    }
  }
  return { done, failed };
}
