import { useState, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useProject } from '../context/ProjectContext';
import { useCompanyProfile } from '../context/CompanyContext';
import styles from '../styles/ProjectSettingsPanel.module.css';

const SECTIONS = [
    {
        id: 'core',
        label: 'Core',
        title: 'Core Project Identity',
        subtitle: 'Appears on every Offer, BOQ, Presentation, and Submittal header',
        fields: [
            { key: 'projectName', label: 'Project Name', placeholder: 'e.g. Al Rayyan Tower Fit-Out', span: 2, requiredHint: true },
            { key: 'projectNumber', label: 'Project / Tender No.', placeholder: 'e.g. PRJ-2026-001' },
            { key: 'revision', label: 'Revision', placeholder: 'e.g. Rev 0' },
            { key: 'clientName', label: 'Client / Owner', placeholder: 'e.g. ABC Holding Group', span: 2, requiredHint: true },
            { key: 'locationZone', label: 'Location / Zone', placeholder: 'e.g. Muscat, Zone B – Level 3', span: 2 },
            { key: 'issueDate', label: 'Issue Date', type: 'date' },
            { key: 'vatPercent', label: 'VAT %', placeholder: 'e.g. 5', type: 'number', step: '0.5', min: '0', max: '100' },
            { key: 'clientLogo', label: 'Client Logo', type: 'image', span: 2 },
        ],
    },
    {
        id: 'stakeholders',
        label: 'Stakeholders',
        title: 'Parties & Signatories',
        subtitle: 'Used on MAS, MIR, WIR, Delivery Notes, and Project Control Plans',
        fields: [
            { key: 'contractor', label: 'Main Contractor', placeholder: 'e.g. XYZ Contracting LLC', span: 2, toggleKey: 'includeContractor' },
            { key: 'consultant', label: 'Consultant', placeholder: 'e.g. AECOM Middle East', span: 2, toggleKey: 'includeConsultant' },
            { key: 'projectManager', label: 'Project Manager', placeholder: 'e.g. Eng. Mohamed Zain' },
            { key: 'siteEngineer', label: 'Site Engineer', placeholder: 'e.g. Eng. Ahmed Al-Rashid' },
            { key: 'originatorName', label: 'Originator Name', placeholder: 'e.g. John Doe' },
            { key: 'originatorDesignation', label: 'Originator Designation', placeholder: 'e.g. QA/QC Engineer' },
            { key: 'clientRepName', label: 'Client Rep Name', placeholder: 'e.g. Jane Smith' },
            { key: 'clientRepDesignation', label: 'Client Rep Designation', placeholder: 'e.g. Project Manager' },
        ],
    },
    {
        id: 'submittals',
        label: 'Submittals',
        title: 'Document Codes & Schedule',
        subtitle: 'Reference numbers stamped onto generated submittals & programme files',
        fields: [
            { key: 'masReference', label: 'MAS Reference', placeholder: 'e.g. MAS-001' },
            { key: 'mirReference', label: 'MIR Reference', placeholder: 'e.g. MIR-001' },
            { key: 'wirReference', label: 'WIR Reference', placeholder: 'e.g. WIR-001' },
            { key: 'dnReference', label: 'Delivery Note Ref', placeholder: 'e.g. DN-001' },
            { key: 'contractDurationDays', label: 'Contract Duration (Days)', placeholder: 'Auto-scaled if blank (e.g. 45)', type: 'number', min: '1', span: 2 },
        ],
    },
    {
        id: 'presets',
        label: 'Presets',
        title: 'BOQ & Brand Defaults',
        subtitle: 'Optional defaults pre-filled on submittal schedules when a line has none',
        fields: [
            { key: 'brand', label: 'Default Brand', placeholder: 'e.g. NARBUTAS' },
            { key: 'brandOrigin', label: 'Brand / Origin', placeholder: 'e.g. Europe / Lithuania' },
            { key: 'unitOfMeasure', label: 'Default Unit of Measure', placeholder: 'e.g. Nos, Set, PCS', span: 2 },
        ],
    },
];

const ALL_FIELDS = SECTIONS.flatMap(s => s.fields);

export default function ProjectSettingsPanel({ isOpen: propIsOpen, onClose: propOnClose }) {
    const {
        project,
        updateProject,
        resetProject,
        isSettingsOpen,
        settingsTab,
        setSettingsTab,
        closeProjectSettings,
    } = useProject();
    const company = useCompanyProfile();

    const isOpen = typeof propIsOpen === 'boolean' ? propIsOpen : isSettingsOpen;
    const onClose = propOnClose || closeProjectSettings;

    const [local, setLocal] = useState({ ...project });
    const [activeTab, setActiveTab] = useState(settingsTab || 'core');
    const [saved, setSaved] = useState(false);
    const [confirmReset, setConfirmReset] = useState(false);
    const [isDraggingLogo, setIsDraggingLogo] = useState(false);

    const nameInputRef = useRef(null);
    const logoInputRef = useRef(null);
    const saveTimerRef = useRef(null);
    const resetTimerRef = useRef(null);

    // Sync local draft ONLY when drawer opens or saved project changes externally (never on tab switch)
    useEffect(() => {
        if (isOpen) {
            setLocal({ ...project });
            setSaved(false);
            setConfirmReset(false);
        }
    }, [isOpen, project]);

    // Sync initial tab when drawer opens
    useEffect(() => {
        if (isOpen && settingsTab) {
            setActiveTab(settingsTab);
        }
    }, [isOpen, settingsTab]);

    // Auto-focus Project Name on open when empty and on Core/All tab
    useEffect(() => {
        if (!isOpen) return;
        const timer = setTimeout(() => {
            if ((activeTab === 'core' || activeTab === 'all') && !local.projectName?.trim() && nameInputRef.current) {
                nameInputRef.current.focus();
            }
        }, 160);
        return () => clearTimeout(timer);
    }, [isOpen]);

    // Escape to close, Ctrl/Cmd+Enter to save
    useEffect(() => {
        if (!isOpen) return;
        const onKeyDown = (e) => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                onClose();
            } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                handleSave(true);
            }
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [isOpen, local, onClose]);

    // Clean up timers on unmount
    useEffect(() => () => {
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
    }, []);

    const handleChange = (key, value) => {
        setSaved(false);
        setLocal(prev => {
            const next = { ...prev, [key]: value };
            if (key === 'locationZone') next.projectLocation = value;
            return next;
        });
    };

    const isDirty = useMemo(() => {
        return ALL_FIELDS.some(f => String(local[f.key] ?? '') !== String(project[f.key] ?? ''))
            || local.includeContractor !== project.includeContractor
            || local.includeConsultant !== project.includeConsultant;
    }, [local, project]);

    const handleSave = (shouldClose = true) => {
        updateProject(local);
        setSaved(true);
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        saveTimerRef.current = setTimeout(() => {
            setSaved(false);
            if (shouldClose) onClose();
        }, shouldClose ? 550 : 1800);
    };

    const handleImageFile = (key, file) => {
        if (!file || !file.type?.startsWith('image/')) return;
        const reader = new FileReader();
        reader.onload = (e) => handleChange(key, e.target.result);
        reader.readAsDataURL(file);
    };

    const handleExportJson = () => {
        const payload = {
            schema: 'boqflow-designbuild-project-settings-v1',
            exportedAt: new Date().toISOString(),
            brand: {
                company: company?.companyName || '',
                website: company?.website || '',
                logo: company?.logoOriginal || company?.logoWhite || null,
                logoWhite: company?.logoWhite || null,
                logoIsLight: !!company?.logo?.isLight,
                logoWidth: company?.logo?.width || undefined,
                logoHeight: company?.logo?.height || undefined,
                accentColor: company?.accentColor || undefined,
                secondaryColor: company?.secondaryColor || undefined,
            },
            project: local,
        };
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const slug = String(local.projectName || company?.companyName || 'boqflow_project')
            .replace(/[^A-Za-z0-9]+/g, '_')
            .replace(/^_+|_+$/g, '') || 'boqflow_project';
        a.href = url;
        a.download = `${slug}_Project_Settings.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1200);
    };

    const handleReset = () => {
        if (!confirmReset) {
            setConfirmReset(true);
            if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
            resetTimerRef.current = setTimeout(() => setConfirmReset(false), 4000);
            return;
        }
        const fresh = resetProject();
        setLocal(fresh || { ...project });
        setConfirmReset(false);
        setSaved(false);
    };

    const handleTabClick = (tabId) => {
        setActiveTab(tabId);
        if (setSettingsTab) setSettingsTab(tabId);
    };

    // Section completion counts
    const sectionStats = useMemo(() => {
        const stats = {};
        for (const sec of SECTIONS) {
            const filled = sec.fields.filter(f => local[f.key]?.toString().trim()).length;
            stats[sec.id] = { filled, total: sec.fields.length };
        }
        return stats;
    }, [local]);

    const coreReadyCount = ['projectName', 'projectNumber', 'clientName', 'locationZone'].filter(
        k => local[k]?.toString().trim()
    ).length;
    const totalFilled = ALL_FIELDS.filter(f => local[f.key]?.toString().trim()).length;
    const pct = Math.round((totalFilled / ALL_FIELDS.length) * 100);

    const visibleSections = activeTab === 'all'
        ? SECTIONS
        : SECTIONS.filter(s => s.id === activeTab);

    const previewInitials = (local.projectName || local.clientName || 'PRJ')
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map(w => w[0]?.toUpperCase() || '')
        .join('') || 'P';

    const content = (
        <>
            {/* Backdrop */}
            <div
                className={`${styles.backdrop} ${isOpen ? styles.backdropVisible : ''}`}
                onClick={onClose}
                aria-hidden={!isOpen}
            />

            {/* Slide-Over Drawer */}
            <aside
                className={`${styles.drawer} ${isOpen ? styles.drawerOpen : ''}`}
                role="dialog"
                aria-modal="true"
                aria-label="Project Settings"
                aria-hidden={!isOpen}
            >
                {/* Header */}
                <div className={styles.drawerHeader}>
                    <div className={styles.headerLeft}>
                        <div className={styles.headerIconBadge} aria-hidden="true">
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                <path d="M20 7h-9" />
                                <path d="M14 17H5" />
                                <circle cx="17" cy="17" r="3" />
                                <circle cx="7" cy="7" r="3" />
                            </svg>
                        </div>
                        <div>
                            <h2 className={styles.headerTitle}>Project Settings</h2>
                            <p className={styles.headerSub}>Stamped automatically on Offers, BOQs, Presentations &amp; Submittals</p>
                        </div>
                    </div>
                    <button
                        type="button"
                        className={styles.closeBtn}
                        onClick={onClose}
                        aria-label="Close Project Settings"
                        title="Close (Esc)"
                    >
                        ×
                    </button>
                </div>

                {/* Live Document Header Preview */}
                <div className={styles.previewStrip}>
                    <div className={styles.previewCard}>
                        <div className={styles.previewThumb}>
                            {local.clientLogo ? (
                                <img src={local.clientLogo} alt="Client logo" />
                            ) : (
                                <span>{previewInitials}</span>
                            )}
                        </div>
                        <div className={styles.previewInfo}>
                            <div className={styles.previewTitleRow}>
                                <span className={local.projectName?.trim() ? styles.previewTitle : styles.previewPlaceholder}>
                                    {local.projectName?.trim() || 'Untitled Project — Enter Project Name below'}
                                </span>
                                {local.revision?.trim() && (
                                    <span className={styles.previewRevPill}>{local.revision.trim()}</span>
                                )}
                            </div>
                            <div className={styles.previewMetaRow}>
                                {[
                                    local.clientName?.trim() || 'Client not set',
                                    local.projectNumber?.trim(),
                                    local.locationZone?.trim(),
                                    local.vatPercent !== '' && local.vatPercent !== undefined ? `VAT ${local.vatPercent}%` : null,
                                ].filter(Boolean).join(' · ')}
                            </div>
                        </div>
                    </div>

                    <div className={styles.progressRow}>
                        <div className={styles.progressMeta}>
                            <span className={styles.coreStatus}>
                                <span className={`${styles.statusDot} ${coreReadyCount >= 2 ? styles.statusDotReady : styles.statusDotWarn}`} />
                                Core details: <strong>{coreReadyCount}/4</strong>
                            </span>
                            <span className={styles.progressPct}>{pct}% complete</span>
                        </div>
                        <div className={styles.progressTrack}>
                            <div
                                className={styles.progressFill}
                                style={{
                                    width: `${Math.max(pct, 4)}%`,
                                    background: coreReadyCount >= 3 ? '#10b981' : '#f59e0b',
                                }}
                            />
                        </div>
                    </div>
                </div>

                {/* Section Tabs */}
                <div className={styles.tabBar} role="tablist" aria-label="Project setting sections">
                    {SECTIONS.map(sec => {
                        const stat = sectionStats[sec.id];
                        const isActive = activeTab === sec.id;
                        return (
                            <button
                                key={sec.id}
                                type="button"
                                role="tab"
                                aria-selected={isActive}
                                className={`${styles.tabBtn} ${isActive ? styles.tabBtnActive : ''}`}
                                onClick={() => handleTabClick(sec.id)}
                            >
                                <span>{sec.label}</span>
                                <span className={`${styles.tabCount} ${stat.filled > 0 ? styles.tabCountFilled : ''}`}>
                                    {stat.filled}/{stat.total}
                                </span>
                            </button>
                        );
                    })}
                    <button
                        type="button"
                        role="tab"
                        aria-selected={activeTab === 'all'}
                        className={`${styles.tabBtn} ${activeTab === 'all' ? styles.tabBtnActive : ''}`}
                        onClick={() => handleTabClick('all')}
                    >
                        <span>All</span>
                    </button>
                </div>

                {/* Fields Body */}
                <div className={styles.fieldsScroll}>
                    {visibleSections.map(section => (
                        <section key={section.id} className={styles.sectionBlock}>
                            <div className={styles.sectionHead}>
                                <h3 className={styles.sectionTitle}>{section.title}</h3>
                                <p className={styles.sectionSub}>{section.subtitle}</p>
                            </div>

                            <div className={styles.fieldGrid}>
                                {section.fields.map(({ key, label, placeholder, type, toggleKey, span, requiredHint, step, min, max }) => {
                                    const isToggledOff = toggleKey ? local[toggleKey] === false : false;
                                    const spanClass = span === 2 ? styles.fieldSpan2 : '';

                                    return (
                                        <div
                                            key={key}
                                            className={`${styles.fieldGroup} ${spanClass} ${isToggledOff ? styles.fieldGroupDisabled : ''}`}
                                        >
                                            <div className={styles.fieldHeader}>
                                                <label className={styles.fieldLabel} htmlFor={`prj-field-${key}`}>
                                                    <span>{label}</span>
                                                    {requiredHint && !local[key]?.toString().trim() && (
                                                        <span className={styles.recommendedTag}>Recommended</span>
                                                    )}
                                                </label>
                                                {toggleKey && (
                                                    <button
                                                        className={`${styles.toggleBtn} ${isToggledOff ? styles.toggleBtnAdd : styles.toggleBtnRemove}`}
                                                        title={isToggledOff ? 'Include in generated documents' : 'Hide from generated documents'}
                                                        onClick={() => handleChange(toggleKey, isToggledOff)}
                                                        type="button"
                                                    >
                                                        {isToggledOff ? '+ Include' : '× Hide'}
                                                    </button>
                                                )}
                                            </div>

                                            {type === 'image' ? (
                                                <div
                                                    className={`${styles.logoDropzone} ${isDraggingLogo ? styles.logoDropzoneDragging : ''}`}
                                                    onDragOver={(e) => { e.preventDefault(); setIsDraggingLogo(true); }}
                                                    onDragLeave={() => setIsDraggingLogo(false)}
                                                    onDrop={(e) => {
                                                        e.preventDefault();
                                                        setIsDraggingLogo(false);
                                                        const file = e.dataTransfer?.files?.[0];
                                                        if (file) handleImageFile(key, file);
                                                    }}
                                                >
                                                    <input
                                                        ref={logoInputRef}
                                                        id={`prj-field-${key}`}
                                                        type="file"
                                                        accept="image/*"
                                                        className={styles.hiddenFileInput}
                                                        onChange={(e) => {
                                                            handleImageFile(key, e.target.files?.[0]);
                                                            e.target.value = '';
                                                        }}
                                                        disabled={isToggledOff}
                                                    />
                                                    {local[key] ? (
                                                        <div className={styles.logoPreviewRow}>
                                                            <div className={styles.imagePreview}>
                                                                <img src={local[key]} alt="Client logo preview" />
                                                            </div>
                                                            <div className={styles.logoPreviewActions}>
                                                                <span className={styles.logoStatusText}>Client logo ready</span>
                                                                <div className={styles.logoBtnGroup}>
                                                                    <button
                                                                        type="button"
                                                                        className={styles.logoActionBtn}
                                                                        onClick={() => logoInputRef.current?.click()}
                                                                    >
                                                                        Replace
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        className={`${styles.logoActionBtn} ${styles.logoRemoveBtn}`}
                                                                        onClick={() => handleChange(key, '')}
                                                                    >
                                                                        Remove
                                                                    </button>
                                                                </div>
                                                            </div>
                                                        </div>
                                                    ) : (
                                                        <button
                                                            type="button"
                                                            className={styles.logoUploadTrigger}
                                                            onClick={() => logoInputRef.current?.click()}
                                                            disabled={isToggledOff}
                                                        >
                                                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                                                                <polyline points="17 8 12 3 7 8" />
                                                                <line x1="12" y1="3" x2="12" y2="15" />
                                                            </svg>
                                                            <span>Click or drop client logo (PNG, JPG, SVG)</span>
                                                        </button>
                                                    )}
                                                </div>
                                            ) : (
                                                <input
                                                    ref={key === 'projectName' ? nameInputRef : undefined}
                                                    id={`prj-field-${key}`}
                                                    type={type || 'text'}
                                                    step={step}
                                                    min={min}
                                                    max={max}
                                                    className={styles.fieldInput}
                                                    value={local[key] ?? ''}
                                                    onChange={e => handleChange(key, e.target.value)}
                                                    placeholder={placeholder}
                                                    disabled={isToggledOff}
                                                />
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        </section>
                    ))}
                </div>

                {/* Footer Actions */}
                <div className={styles.drawerFooter}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <button
                            type="button"
                            className={`${styles.resetBtn} ${confirmReset ? styles.resetBtnConfirm : ''}`}
                            onClick={handleReset}
                            title={confirmReset ? 'Click again to clear all project fields' : 'Reset all project fields'}
                        >
                            {confirmReset ? 'Confirm Clear?' : '↺ Reset'}
                        </button>
                        <button
                            type="button"
                            className={styles.resetBtn}
                            onClick={handleExportJson}
                            title="Export project details + Company & Client logos (.json) to import into Design & Build"
                        >
                            ⤓ Export for Design &amp; Build
                        </button>
                    </div>

                    <div className={styles.footerRight}>
                        {isDirty && !saved && (
                            <span className={styles.unsavedPill}>Unsaved</span>
                        )}
                        <button
                            type="button"
                            className={`${styles.saveBtn} ${saved ? styles.saveBtnSuccess : ''}`}
                            onClick={() => handleSave(true)}
                            title="Save project details and close (Ctrl+Enter)"
                        >
                            {saved ? '✓ Saved' : 'Save Project Details'}
                        </button>
                    </div>
                </div>
            </aside>
        </>
    );

    if (typeof document !== 'undefined' && document.body) {
        return createPortal(content, document.body);
    }
    return content;
}
