import { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';

const ProjectContext = createContext(null);

const STORAGE_KEY = 'boqflow_project_settings';

export const DEFAULT_PROJECT = {
    projectName: '',
    projectNumber: '',
    clientName: '',
    clientLogo: '',
    locationZone: '',
    projectLocation: '',
    siteEngineer: '',
    contractor: '',
    consultant: '',
    includeContractor: true,
    includeConsultant: true,
    issueDate: new Date().toISOString().split('T')[0],
    revision: 'Rev 0',
    masReference: 'MAS-001',
    mirReference: 'MIR-001',
    wirReference: 'WIR-001',
    dnReference: 'DN-001',
    brand: '',
    brandOrigin: '',
    unitOfMeasure: '',
    originatorName: '',
    originatorDesignation: '',
    clientRepName: '',
    clientRepDesignation: '',
    contractDurationDays: '',
    vatPercent: '5',
    projectManager: '',
};

const CORE_KEYS = ['projectName', 'projectNumber', 'clientName', 'locationZone', 'issueDate'];
const ALL_TRACKED_KEYS = [
    'projectName', 'projectNumber', 'clientName', 'clientLogo', 'locationZone',
    'contractor', 'consultant', 'siteEngineer', 'projectManager', 'issueDate',
    'revision', 'masReference', 'mirReference', 'wirReference', 'dnReference',
    'brand', 'brandOrigin', 'unitOfMeasure', 'originatorName', 'originatorDesignation',
    'clientRepName', 'clientRepDesignation', 'contractDurationDays', 'vatPercent',
];

function normalizeProjectFields(obj) {
    const merged = { ...DEFAULT_PROJECT, ...(obj || {}) };
    // Keep locationZone and projectLocation synchronized so all exporters read the same value
    const loc = (merged.locationZone || merged.projectLocation || '').toString();
    merged.locationZone = loc;
    merged.projectLocation = loc;
    return merged;
}

export function ProjectProvider({ children }) {
    const [project, setProject] = useState(() => {
        try {
            const stored = localStorage.getItem(STORAGE_KEY);
            if (stored) {
                return normalizeProjectFields(JSON.parse(stored));
            }
        } catch (e) {
            console.warn('Failed to load project settings:', e);
        }
        return normalizeProjectFields(DEFAULT_PROJECT);
    });

    const [isSettingsOpen, setIsSettingsOpen] = useState(false);
    const [settingsTab, setSettingsTab] = useState('core');

    const openProjectSettings = useCallback((tab = 'core') => {
        if (typeof tab === 'string' && tab) {
            setSettingsTab(tab);
        }
        setIsSettingsOpen(true);
    }, []);

    const closeProjectSettings = useCallback(() => {
        setIsSettingsOpen(false);
    }, []);

    const toggleProjectSettings = useCallback((tab) => {
        setIsSettingsOpen(prev => {
            if (!prev && typeof tab === 'string' && tab) {
                setSettingsTab(tab);
            }
            return !prev;
        });
    }, []);

    const updateProject = useCallback((updates) => {
        setProject(prev => {
            const nextRaw = { ...prev, ...(updates || {}) };
            if (updates && Object.prototype.hasOwnProperty.call(updates, 'locationZone')) {
                nextRaw.projectLocation = updates.locationZone;
            } else if (updates && Object.prototype.hasOwnProperty.call(updates, 'projectLocation')) {
                nextRaw.locationZone = updates.projectLocation;
            }
            const next = normalizeProjectFields(nextRaw);
            try {
                localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
            } catch (e) { }
            return next;
        });
    }, []);

    const resetProject = useCallback(() => {
        const fresh = normalizeProjectFields({
            ...DEFAULT_PROJECT,
            issueDate: new Date().toISOString().split('T')[0],
        });
        setProject(fresh);
        try { localStorage.removeItem(STORAGE_KEY); } catch (e) { }
        return fresh;
    }, []);

    const projectMeta = useMemo(() => {
        const filled = ALL_TRACKED_KEYS.filter(k => project[k]?.toString().trim()).length;
        const coreFilled = CORE_KEYS.filter(k => project[k]?.toString().trim()).length;
        const pct = Math.round((filled / ALL_TRACKED_KEYS.length) * 100);
        const hasName = Boolean(project.projectName?.trim());
        const hasClient = Boolean(project.clientName?.trim());
        const hasBasics = hasName && hasClient;
        const displayLabel = project.projectName?.trim() || project.clientName?.trim() || '';
        return {
            filled,
            total: ALL_TRACKED_KEYS.length,
            coreFilled,
            coreTotal: CORE_KEYS.length,
            pct,
            hasName,
            hasClient,
            hasBasics,
            displayLabel,
        };
    }, [project]);

    const value = useMemo(() => ({
        project,
        updateProject,
        resetProject,
        isSettingsOpen,
        settingsTab,
        setSettingsTab,
        openProjectSettings,
        closeProjectSettings,
        toggleProjectSettings,
        projectMeta,
    }), [
        project,
        updateProject,
        resetProject,
        isSettingsOpen,
        settingsTab,
        openProjectSettings,
        closeProjectSettings,
        toggleProjectSettings,
        projectMeta,
    ]);

    return (
        <ProjectContext.Provider value={value}>
            {children}
        </ProjectContext.Provider>
    );
}

export function useProject() {
    const ctx = useContext(ProjectContext);
    if (!ctx) throw new Error('useProject must be used within ProjectProvider');
    return ctx;
}

export default ProjectContext;
