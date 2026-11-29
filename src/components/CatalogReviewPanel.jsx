import { useCallback, useEffect, useState } from 'react';
import { getApiBase } from '../utils/apiBase';

/**
 * Catalogue review (admins only): products and brands found by auto-matching wait here until
 * approved; approving writes them into the shared catalogue (server/catalogReview.js).
 */
const box = { border: '1px solid rgba(148,163,184,0.25)', borderRadius: 12, padding: 16, margin: '0 0 20px', background: 'rgba(15,23,42,0.35)' };
const btn = (bg) => ({ border: 0, borderRadius: 8, padding: '6px 12px', fontSize: 12, fontWeight: 600, color: '#fff', background: bg, cursor: 'pointer' });
const KIND = { new_product: 'New product', new_brand: 'New brand', brand_update: 'Brand update' };

function firstProduct(entry) {
  const p = entry.payload || {};
  if (entry.kind === 'new_product') return p;
  return Array.isArray(p.products) && p.products.length ? p.products[0] : {};
}

export default function CatalogReviewPanel() {
  const api = getApiBase();
  const [status, setStatus] = useState(null);
  const [entries, setEntries] = useState([]);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    try {
      const s = await (await fetch(`${api}/api/catalog-review/status`)).json();
      setStatus(s);
      if (s.isAdmin) {
        const r = await fetch(`${api}/api/catalog-review?status=pending&limit=200`);
        if (r.ok) setEntries((await r.json()).entries || []);
      }
    } catch { setStatus({ isAdmin: false }); }
  }, [api]);

  useEffect(() => { load(); }, [load]);

  const act = async (ids, decision) => {
    if (!ids.length) return;
    setBusy(true); setNote('');
    try {
      const r = await fetch(`${api}/api/catalog-review/${decision}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }),
      });
      const out = await r.json();
      if (!r.ok) throw new Error(out.error || `HTTP ${r.status}`);
      const failed = out.failed?.length || 0;
      setNote(`${out.done?.length || 0} ${decision === 'approve' ? 'added to the catalogue' : 'rejected'}${failed ? `, ${failed} could not be saved` : ''}.`);
      await load();
    } catch (e) {
      setNote(`Could not ${decision}: ${e.message}`);
    } finally { setBusy(false); }
  };

  if (!status?.isAdmin) return null;
  const pending = entries.length;

  return (
    <div style={box}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <button type="button" onClick={() => setOpen((v) => !v)} style={{ background: 'none', border: 0, color: '#e2e8f0', fontSize: 15, fontWeight: 700, cursor: 'pointer', padding: 0 }}>
          {open ? '▾' : '▸'} Catalogue review <span style={{ marginLeft: 6, padding: '2px 8px', borderRadius: 999, background: pending ? '#f59e0b' : '#334155', color: '#0f172a', fontSize: 12 }}>{pending}</span>
        </button>
        {open && pending > 0 && (
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" disabled={busy} style={btn('#16a34a')} onClick={() => act(entries.map((e) => e.id), 'approve')}>Approve all</button>
            <button type="button" disabled={busy} style={btn('#dc2626')} onClick={() => act(entries.map((e) => e.id), 'reject')}>Reject all</button>
          </div>
        )}
      </div>
      <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 6 }}>
        Products and brands found while matching wait here. Only what you approve is saved to the catalogue everyone matches against.
      </div>
      {note && <div style={{ fontSize: 12, color: '#fbbf24', marginTop: 8 }}>{note}</div>}
      {open && (
        <div style={{ marginTop: 12, display: 'grid', gap: 10 }}>
          {pending === 0 && <div style={{ fontSize: 13, color: '#94a3b8' }}>Nothing waiting.</div>}
          {entries.map((e) => {
            const p = firstProduct(e);
            const img = p.imageUrl || p.image_url || '';
            const link = p.officialProductUrl || p.productUrl || p.websiteUrl || e.payload?.websiteUrl || '';
            return (
              <div key={e.id} style={{ display: 'grid', gridTemplateColumns: '64px 1fr auto', gap: 12, alignItems: 'center', padding: 10, borderRadius: 10, background: 'rgba(30,41,59,0.6)' }}>
                <div style={{ width: 64, height: 64, borderRadius: 8, background: '#0f172a', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  {img ? <img src={img} alt="" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} loading="lazy" /> : <span style={{ fontSize: 10, color: '#64748b' }}>no photo</span>}
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13, color: '#e2e8f0', fontWeight: 600 }}>{e.brand}{e.model ? ` · ${e.model}` : ''}</div>
                  <div style={{ fontSize: 11, color: '#94a3b8' }}>
                    {KIND[e.kind] || e.kind}{p.mainCategory ? ` · ${p.mainCategory}` : ''}{p.price ? ` · ${p.price} ${p.currency || ''}` : ''}
                    {link && <> · <a href={link} target="_blank" rel="noreferrer" style={{ color: '#60a5fa' }}>source</a></>}
                  </div>
                  {p.description && <div style={{ fontSize: 11, color: '#cbd5e1', marginTop: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.description}</div>}
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="button" disabled={busy} style={btn('#16a34a')} onClick={() => act([e.id], 'approve')}>Approve</button>
                  <button type="button" disabled={busy} style={btn('#475569')} onClick={() => act([e.id], 'reject')}>Reject</button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
