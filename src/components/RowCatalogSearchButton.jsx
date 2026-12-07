import React, { useState, useRef, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import styles from '../styles/RowCatalogSearchButton.module.css';

/**
 * Pre-builds a flat searchable index across all brands, FitOut V2, and Custom Fabrication.
 * Call once per modal inside useMemo(brands) so rendering 100+ rows stays instant.
 */
export function buildCatalogSearchIndex(brands = []) {
    const entries = [];
    const seen = new Set();

    for (const brand of brands || []) {
        if (!brand || !brand.name || !Array.isArray(brand.products)) continue;
        const brandName = String(brand.name).trim();
        const isFitout = Boolean(brand.isFitoutCatalog || brandName.toLowerCase().includes('fitout'));
        const isFab = Boolean(brand.isFabricationCatalog || brandName.toLowerCase().includes('fabrication'));
        const scope = isFitout ? 'fitout' : (isFab ? 'fabrication' : 'furniture');

        for (let i = 0; i < brand.products.length; i++) {
            const p = brand.products[i];
            if (!p) continue;
            const model = String(p.model || p.name || p.code || '').trim();
            if (!model) continue;
            const displayName = String(p.name || '').trim();
            const code = String(p.skuCode || p.code || '').trim();
            const mainCategory = String(p.mainCategory || p.category || p.normalization?.category || (isFitout ? 'Architectural Fit-Out' : isFab ? 'Custom Fabrication' : 'Furniture')).trim();
            const subCategory = String(p.subCategory || p.normalization?.subCategory || mainCategory).trim();
            const family = String(p.family || '').trim();
            const description = String(p.description || '').trim();
            const rawUrl = p.productUrl || p.imageUrl || '';
            const dedupeKey = `${brandName.toLowerCase()}::${model.toLowerCase()}::${subCategory.toLowerCase()}::${rawUrl}`;
            if (seen.has(dedupeKey)) continue;
            seen.add(dedupeKey);

            const searchBlob = [
                model,
                displayName,
                code,
                brandName,
                mainCategory,
                subCategory,
                family,
                description.slice(0, 200),
                isFitout ? 'fitout fit-out architectural civil mep' : '',
                isFab ? 'custom fabrication bespoke joinery millwork' : '',
            ].join(' ').toLowerCase();

            entries.push({
                id: `${brandName}_${i}_${model}`,
                scope,
                brandName,
                brandLogo: brand.logo || '',
                brand,
                product: p,
                model,
                displayName: displayName && displayName.toLowerCase() !== model.toLowerCase() ? displayName : '',
                code,
                mainCategory,
                subCategory,
                family,
                description,
                imageUrl: p.imageUrl || '',
                price: Number(p.price || 0),
                currency: p.currency || '',
                modelLower: model.toLowerCase(),
                nameLower: displayName.toLowerCase(),
                codeLower: code.toLowerCase(),
                brandLower: brandName.toLowerCase(),
                catLower: `${mainCategory} ${subCategory}`.toLowerCase(),
                searchBlob,
            });
        }
    }

    return entries;
}

const SCOPE_TABS = [
    { key: 'all', label: 'All' },
    { key: 'furniture', label: 'Furniture' },
    { key: 'fitout', label: 'FitOut DB' },
    { key: 'fabrication', label: 'Custom Fab' },
];

export default function RowCatalogSearchButton({
    catalogIndex = [],
    onSelectProduct,
    initialQuery = '',
    disabled = false,
    title = 'Search any model or item across Furniture Brands, FitOut DB & Custom Fabrication',
}) {
    const [isOpen, setIsOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [scope, setScope] = useState('all');
    const [activeIdx, setActiveIdx] = useState(0);
    const [popoverPos, setPopoverPos] = useState(null);

    const btnRef = useRef(null);
    const popoverRef = useRef(null);
    const inputRef = useRef(null);

    const computePosition = () => {
        if (!btnRef.current) return;
        const rect = btnRef.current.getBoundingClientRect();
        const width = Math.min(430, Math.max(300, window.innerWidth - 24));
        const maxPopHeight = 420;
        const spaceBelow = window.innerHeight - rect.bottom - 12;
        const spaceAbove = rect.top - 12;
        const openUpward = spaceBelow < 280 && spaceAbove > spaceBelow;

        let left = rect.right - width;
        if (left < 12) left = 12;
        if (left + width > window.innerWidth - 12) left = window.innerWidth - width - 12;

        if (openUpward) {
            setPopoverPos({
                left,
                width,
                bottom: window.innerHeight - rect.top + 6,
                top: 'auto',
                maxHeight: Math.min(maxPopHeight, Math.max(200, spaceAbove - 6)),
            });
        } else {
            setPopoverPos({
                left,
                width,
                top: rect.bottom + 6,
                bottom: 'auto',
                maxHeight: Math.min(maxPopHeight, Math.max(200, spaceBelow - 6)),
            });
        }
    };

    useEffect(() => {
        if (!isOpen) return;
        computePosition();
        const t = setTimeout(() => {
            if (inputRef.current) {
                inputRef.current.focus();
                inputRef.current.select();
            }
        }, 20);

        const handleOutside = (e) => {
            if (
                btnRef.current && !btnRef.current.contains(e.target) &&
                popoverRef.current && !popoverRef.current.contains(e.target)
            ) {
                setIsOpen(false);
            }
        };
        const handleKeyDown = (e) => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                setIsOpen(false);
            }
        };
        const handleReposition = () => computePosition();

        document.addEventListener('mousedown', handleOutside);
        document.addEventListener('keydown', handleKeyDown);
        window.addEventListener('resize', handleReposition);
        window.addEventListener('scroll', handleReposition, true);
        return () => {
            clearTimeout(t);
            document.removeEventListener('mousedown', handleOutside);
            document.removeEventListener('keydown', handleKeyDown);
            window.removeEventListener('resize', handleReposition);
            window.removeEventListener('scroll', handleReposition, true);
        };
    }, [isOpen]);

    const scopeCounts = useMemo(() => {
        const counts = { all: catalogIndex.length, furniture: 0, fitout: 0, fabrication: 0 };
        for (const item of catalogIndex) {
            if (counts[item.scope] !== undefined) counts[item.scope]++;
        }
        return counts;
    }, [catalogIndex]);

    const results = useMemo(() => {
        if (!isOpen) return [];
        const pool = scope === 'all' ? catalogIndex : catalogIndex.filter(e => e.scope === scope);
        const q = query.trim().toLowerCase();
        if (!q) {
            return pool.slice(0, 40);
        }

        const tokens = q.split(/\s+/).filter(Boolean);
        const scored = [];
        for (let i = 0; i < pool.length; i++) {
            const e = pool[i];
            let allMatch = true;
            for (let t = 0; t < tokens.length; t++) {
                if (!e.searchBlob.includes(tokens[t])) {
                    allMatch = false;
                    break;
                }
            }
            if (!allMatch) continue;

            let score = 0;
            if (e.modelLower === q || e.codeLower === q || e.nameLower === q) score += 120;
            else if (e.modelLower.startsWith(q) || e.codeLower.startsWith(q) || e.nameLower.startsWith(q)) score += 85;
            else if (e.modelLower.includes(q) || e.nameLower.includes(q)) score += 60;
            else if (e.codeLower.includes(q)) score += 55;

            if (e.brandLower === q) score += 50;
            else if (e.brandLower.includes(q)) score += 30;
            if (e.catLower.includes(q)) score += 25;

            for (const tok of tokens) {
                if (e.modelLower.includes(tok)) score += 16;
                if (e.nameLower.includes(tok)) score += 14;
                if (e.codeLower.includes(tok)) score += 12;
                if (e.brandLower.includes(tok)) score += 8;
                if (e.catLower.includes(tok)) score += 6;
            }
            if (e.imageUrl) score += 3;
            scored.push({ entry: e, score });
        }

        scored.sort((a, b) => b.score - a.score || a.entry.model.localeCompare(b.entry.model));
        return scored.slice(0, 45).map(s => s.entry);
    }, [isOpen, catalogIndex, scope, query]);

    useEffect(() => {
        setActiveIdx(0);
    }, [query, scope, isOpen]);

    const handleToggle = (e) => {
        e.stopPropagation();
        if (disabled) return;
        setIsOpen(prev => {
            const next = !prev;
            if (next) {
                setQuery('');
                setScope('all');
            }
            return next;
        });
    };

    const handlePick = (entry) => {
        if (!entry) return;
        onSelectProduct?.({
            brand: entry.brand,
            brandName: entry.brandName,
            product: entry.product,
            mainCategory: entry.mainCategory,
            subCategory: entry.subCategory,
            family: entry.family,
            model: entry.model,
        });
        setIsOpen(false);
    };

    const handleInputKeyDown = (e) => {
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActiveIdx(i => Math.min(results.length - 1, i + 1));
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActiveIdx(i => Math.max(0, i - 1));
        } else if (e.key === 'Enter' && results[activeIdx]) {
            e.preventDefault();
            handlePick(results[activeIdx]);
        }
    };

    const handleUseRowHint = () => {
        const clean = String(initialQuery || '')
            .replace(/^\[.*?\]\s*/, '')
            .replace(/[\r\n]+/g, ' ')
            .replace(/\b\d+\s*[x×*]\s*\d+(\s*[x×*]\s*\d+)?\s*(mm|cm|m)?\b/gi, '')
            .trim()
            .split(/\s+/)
            .slice(0, 3)
            .join(' ');
        if (clean) {
            setQuery(clean);
            inputRef.current?.focus();
        }
    };

    const popover = isOpen && popoverPos ? createPortal(
        <div
            ref={popoverRef}
            className={styles.popover}
            style={{
                left: `${popoverPos.left}px`,
                width: `${popoverPos.width}px`,
                top: popoverPos.top === 'auto' ? 'auto' : `${popoverPos.top}px`,
                bottom: popoverPos.bottom === 'auto' ? 'auto' : `${popoverPos.bottom}px`,
                maxHeight: `${popoverPos.maxHeight}px`,
            }}
            onClick={(e) => e.stopPropagation()}
        >
            <div className={styles.header}>
                <div className={styles.searchRow}>
                    <svg className={styles.searchRowIcon} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                        <circle cx="11" cy="11" r="8" />
                        <line x1="21" y1="21" x2="16.65" y2="16.65" />
                    </svg>
                    <input
                        ref={inputRef}
                        type="text"
                        className={styles.searchInput}
                        placeholder="Search model, item name, SKU, or brand (e.g. Q-ACTIVE, DR-GLS-01, Sorbe)…"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        onKeyDown={handleInputKeyDown}
                    />
                    {query && (
                        <button
                            type="button"
                            className={styles.clearBtn}
                            onClick={() => { setQuery(''); inputRef.current?.focus(); }}
                            title="Clear search"
                        >
                            ×
                        </button>
                    )}
                </div>

                <div className={styles.scopeBar}>
                    {SCOPE_TABS.map(tab => (
                        <button
                            key={tab.key}
                            type="button"
                            className={`${styles.scopePill} ${scope === tab.key ? styles.scopePillActive : ''}`}
                            onClick={() => setScope(tab.key)}
                        >
                            <span>{tab.label}</span>
                            <span className={styles.scopeCount}>{scopeCounts[tab.key] || 0}</span>
                        </button>
                    ))}
                    {initialQuery && !query && (
                        <button
                            type="button"
                            className={styles.hintBtn}
                            onClick={handleUseRowHint}
                            title="Fill search from this row's description"
                        >
                            From row
                        </button>
                    )}
                </div>
            </div>

            <div className={styles.resultsList}>
                {results.length === 0 ? (
                    <div className={styles.emptyState}>
                        No matching items found{query ? ` for "${query}"` : ''}. Try a model name, category, or switch catalog tab.
                    </div>
                ) : (
                    results.map((item, idx) => (
                        <button
                            key={item.id}
                            type="button"
                            className={`${styles.resultItem} ${idx === activeIdx ? styles.resultItemActive : ''}`}
                            onMouseEnter={() => setActiveIdx(idx)}
                            onClick={() => handlePick(item)}
                        >
                            <div className={styles.thumbWrap}>
                                {item.imageUrl ? (
                                    <img
                                        src={item.imageUrl}
                                        alt=""
                                        className={styles.thumbImg}
                                        loading="lazy"
                                        onError={(e) => { e.currentTarget.style.display = 'none'; }}
                                    />
                                ) : (
                                    <span className={styles.thumbFallback}>
                                        {item.scope === 'fitout' ? '🏗️' : item.scope === 'fabrication' ? '🛠️' : '🪑'}
                                    </span>
                                )}
                            </div>

                            <div className={styles.itemMeta}>
                                <div className={styles.itemTitleRow}>
                                    <span className={styles.itemTitle}>
                                        {item.displayName ? `${item.model} — ${item.displayName}` : item.model}
                                    </span>
                                    {item.price > 0 && (
                                        <span className={styles.itemPrice}>
                                            {item.price.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                                        </span>
                                    )}
                                </div>
                                <div className={styles.itemTreeRow}>
                                    <span className={`${styles.brandBadge} ${
                                        item.scope === 'fitout'
                                            ? styles.brandBadgeFitout
                                            : item.scope === 'fabrication'
                                                ? styles.brandBadgeFab
                                                : ''
                                    }`}>
                                        {item.brandName}
                                    </span>
                                    <span className={styles.treePath} title={`${item.mainCategory} › ${item.subCategory}`}>
                                        {item.mainCategory}{item.subCategory && item.subCategory !== item.mainCategory ? ` › ${item.subCategory}` : ''}
                                    </span>
                                </div>
                            </div>
                        </button>
                    ))
                )}
            </div>

            <div className={styles.footer}>
                <span>Click any match to auto-fill Brand &amp; Category Tree</span>
                <span>{results.length}{results.length >= 45 ? '+' : ''} shown</span>
            </div>
        </div>,
        document.body
    ) : null;

    return (
        <>
            <button
                ref={btnRef}
                type="button"
                className={`${styles.triggerBtn} ${isOpen ? styles.triggerBtnOpen : ''}`}
                onClick={handleToggle}
                disabled={disabled}
                title={title}
                aria-label="Search catalog item or model by name"
            >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="11" cy="11" r="8" />
                    <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
            </button>
            {popover}
        </>
    );
}
