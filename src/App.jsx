import { useState, useEffect, useRef, lazy, Suspense } from 'react';
import ActionCard from './components/ActionCard';
import ProgressModal from './components/ProgressModal';
import { isPdfPlan, planPicture } from './utils/planPicture';
import TableViewer from './components/TableViewer';
import MultiBudgetModal from './components/MultiBudgetModal';
import PlanScopeModal from './components/PlanScopeModal';
import DesignBuildDock from './components/DesignBuildDock';
import { designBuild, isPdfFile, productsFromTables } from './features/designBuild/designBuildStore';
import CompanySettings from './components/CompanySettings';
import ProjectSettingsPanel from './components/ProjectSettingsPanel';
import { useCompanyProfile, CompanyProvider } from './context/CompanyContext';
import { useProject } from './context/ProjectContext';
import { ScrapingProvider } from './context/ScrapingContext';
import styles from './styles/App.module.css';
import scannerStyles from './styles/MarketScanner.module.css';
import { useTheme } from './context/ThemeContext';
import PdfModelModal from './components/PdfModelModal';
import ValueEngineeredModal from './components/ValueEngineeredModal';
import CostingModal from './components/CostingModal';
import LandingShowcase from './components/LandingShowcase';
import AuthControls from './auth/AuthControls';
import { MODEL_OPTIONS } from './utils/aiConstants';

import { getApiBase } from './utils/apiBase';
import { getBrandLogo, getBrandLogoFallback } from './utils/urlUtils';
import { recategorizeTables } from './utils/boqGroupingUtils';

// Market Radar is a full-screen tool most visits never open, so its code is fetched on demand
// (first hover/focus of the Radar pill, or the first open) instead of shipping in the main bundle.
const loadMarketScannerModal = () => import('./components/MarketScannerModal');
const MarketScannerModal = lazy(loadMarketScannerModal);

const FEATURED_PARTNER_BRANDS = [
  { name: 'NARBUTAS', origin: 'Lithuania • Workstations', aliases: ['narbutas'] },
  { name: 'SEDUS STOLL', origin: 'Germany • Ergonomic', aliases: ['sedus stoll', 'sedus'] },
  { name: 'ARPER', origin: 'Italy • Soft Seating', aliases: ['arper'] },
  { name: 'FREZZA', origin: 'Italy • Executive', aliases: ['frezza'] },
  { name: 'NURUS', origin: 'Turkey • Contract', aliases: ['nurus'] },
  { name: 'TEKNION', origin: 'Canada • Systems', aliases: ['teknion me', 'teknion'] },
  { name: 'LAS MOBILI', origin: 'Italy • Office', aliases: ['las mobili', 'las'] },
  { name: 'DAUPHIN', origin: 'Germany • Task Seating', aliases: ['dauphin', 'dauphin products, collections and more'] },
  { name: 'SOKOA', origin: 'France • Seating', aliases: ['sokoa'] },
  { name: 'B&T DESIGN', origin: 'Turkey • Collaborative', aliases: ['b&t design', 'bt design', 'b&t'] },
  { name: 'OFIFRAN', origin: 'Spain • Executive', aliases: ['ofifran'] },
  { name: 'RIM', origin: 'Czechia • Task & Soft', aliases: ['rim'] },
  { name: 'OTTIMO', origin: 'UAE • Fitout & Office', aliases: ['ottimo furniture', 'ottimo'] },
  { name: 'M&W', origin: 'Systems • Partition & Desk', aliases: ['mw structure test', 'm&w'] },
  { name: 'INTERSTUHL', origin: 'Germany • Performance', aliases: ['interstuhl'] },
  { name: 'PEDRALI', origin: 'Italy • Hospitality', aliases: ['pedrali'] },
  { name: 'HERMAN MILLER', origin: 'USA • Iconic Contract', aliases: ['herman miller'] },
  { name: 'VITRA', origin: 'Switzerland • Design', aliases: ['vitra'] }
];

const findBrandCatalogCount = (brandEntry, allBrands = []) => {
  if (!Array.isArray(allBrands) || allBrands.length === 0) return 0;
  const targets = [brandEntry.name, ...(brandEntry.aliases || [])].map(s => s.toLowerCase().trim());
  let maxCount = 0;
  for (const b of allBrands) {
    const bn = String(b?.name || '').toLowerCase().trim();
    if (!bn) continue;
    const matched = targets.some(t => bn === t || (t.length >= 4 && bn.includes(t)));
    if (matched) {
      const count = Array.isArray(b.products) ? b.products.length : (Number(b.productCount) || 0);
      if (count > maxCount) maxCount = count;
    }
  }
  return maxCount;
};

const API_BASE = getApiBase();
console.debug('[API] Using API_BASE:', API_BASE);

// Intercept all fetch requests to automatically inject user-defined Gemini / AI API keys and models
const originalFetch = window.fetch;
window.fetch = async function (url, options = {}) {
  const urlStr = typeof url === 'string' ? url : (url instanceof URL ? url.toString() : '');
  const isInternalApi = urlStr.includes('/api/')
    && !urlStr.includes('/api/image-proxy')
    && (urlStr.startsWith('/') || (API_BASE && urlStr.startsWith(API_BASE)) || (typeof window !== 'undefined' && urlStr.startsWith(window.location.origin)));
  if (isInternalApi) {
    const stored = localStorage.getItem('boqflow_company_profile');
    if (stored) {
      try {
        const parsed = JSON.parse(stored);
        const aiSettings = parsed.aiSettings;
        if (aiSettings) {
          const headersToAdd = {
            'x-google-api-key': aiSettings.googleApiKey || '',
            'x-google-free-key': aiSettings.googleFreeKey || '',
            'x-google-active-tier': aiSettings.activeTier || 'free',
            'x-google-model': aiSettings.model || '',
            'x-model-name': aiSettings.model || '',
            'x-ai-provider': aiSettings.engine || 'google',
            'x-provider': aiSettings.engine || 'google',
            'x-openrouter-key': aiSettings.openrouterApiKey || '',
            'x-openrouter-model': aiSettings.model || '',
            'x-nvidia-key': aiSettings.nvidiaApiKey || '',
            'x-nvidia-model': aiSettings.model || '',
            'x-anthropic-key': aiSettings.engine === 'anthropic' ? (aiSettings.anthropicApiKey || '') : '',
            'x-anthropic-model': aiSettings.engine === 'anthropic' ? (aiSettings.model || '') : '',
            'x-local-url': aiSettings.localLlmUrl || ''
          };

          if (options.headers instanceof Headers) {
            Object.entries(headersToAdd).forEach(([k, v]) => {
              if (v && !options.headers.has(k)) {
                options.headers.set(k, v);
              }
            });
          } else {
            options.headers = {
              ...headersToAdd,
              ...options.headers
            };
          }
        }
      } catch (e) {
        console.error('[Fetch Interceptor] Error parsing profile for headers:', e);
      }
    }
  }
  return originalFetch(url, options);
};

const apiUrl = (path) => {
  // If a base is configured, join it with the path.
  // Otherwise, use a relative path to allow the dev server proxy to work.
  const base = API_BASE || '';
  const finalPath = path.startsWith('/') ? path : `/${path}`;
  const url = base ? `${base}${finalPath}` : finalPath;

  // Sanity check: avoid generating invalid URLs like ":3001/..."
  if (url.startsWith(':')) {
    console.warn('[API] Generated invalid API URL, falling back to localhost:', url);
    return `http://localhost:3001${finalPath}`;
  }

  return url;
};
// Theme Toggle Component
const ThemeToggle = () => {
  const { theme, toggleTheme } = useTheme();
  return (
    <button
      onClick={toggleTheme}
      style={{
        background: theme === 'dark' ? 'rgba(255, 255, 255, 0.1)' : 'rgba(0, 0, 0, 0.05)',
        border: theme === 'dark' ? '1px solid rgba(255, 255, 255, 0.2)' : '1px solid rgba(0, 0, 0, 0.1)',
        borderRadius: '50%',
        width: '40px',
        height: '40px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'pointer',
        color: theme === 'dark' ? '#fbbf24' : '#d97706', // Darker amber for light mode visibility
        fontSize: '1.2rem',
        zIndex: 100,
        backdropFilter: 'blur(5px)',
        transition: 'all 0.2s',
        boxShadow: theme === 'dark' ? 'none' : '0 2px 5px rgba(0,0,0,0.05)'
      }}
      title={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} Mode`}
    >
      {theme === 'dark' ? (
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="5" />
          <line x1="12" y1="1" x2="12" y2="3" />
          <line x1="12" y1="21" x2="12" y2="23" />
          <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
          <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
          <line x1="1" y1="12" x2="3" y2="12" />
          <line x1="21" y1="12" x2="23" y2="12" />
          <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
          <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
        </svg>
      ) : (
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
        </svg>
      )}
    </button>
  );
};

// AI Model Selector Component
const AiModelSelector = ({ defaultGoogleModels }) => {
  const { aiSettings, updateAiSettings } = useCompanyProfile();
  const { theme } = useTheme();
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef(null);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, []);

  const currentEngine = aiSettings?.engine || 'google';
  const models = currentEngine === 'google'
    ? (aiSettings?.verifiedModels && aiSettings.verifiedModels.length > 0 ? aiSettings.verifiedModels : defaultGoogleModels)
    : currentEngine === 'openrouter' && aiSettings?.verifiedOpenRouterModels && aiSettings.verifiedOpenRouterModels.length > 0
      ? aiSettings.verifiedOpenRouterModels
      : currentEngine === 'nvidia' && aiSettings?.verifiedNvidiaModels && aiSettings.verifiedNvidiaModels.length > 0
        ? aiSettings.verifiedNvidiaModels
        : currentEngine === 'anthropic' && aiSettings?.verifiedAnthropicModels && aiSettings.verifiedAnthropicModels.length > 0
          ? aiSettings.verifiedAnthropicModels
          : (MODEL_OPTIONS[currentEngine] || []);

  const currentModel = aiSettings?.model || '';

  return (
    <div ref={dropdownRef} className={styles.aiSelectorWrapper}>
      <button
        onClick={() => setIsOpen(!isOpen)}
        style={{
          background: theme === 'dark' ? 'rgba(255, 255, 255, 0.1)' : 'rgba(0, 0, 0, 0.05)',
          border: theme === 'dark' ? '1px solid rgba(255, 255, 255, 0.2)' : '1px solid rgba(0, 0, 0, 0.1)',
          borderRadius: '50%',
          width: '40px',
          height: '40px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          cursor: 'pointer',
          color: theme === 'dark' ? '#fbbf24' : '#6d28d9', // Amber in dark mode, deep purple in light mode
          fontSize: '1.2rem',
          zIndex: 100,
          backdropFilter: 'blur(5px)',
          transition: 'all 0.2s',
          boxShadow: theme === 'dark' ? 'none' : '0 2px 5px rgba(0,0,0,0.05)',
          padding: 0
        }}
        title={`Select AI Model (${currentEngine}: ${currentModel})`}
      >
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="4" y="4" width="16" height="16" rx="2" />
          <rect x="9" y="9" width="6" height="6" />
          <line x1="9" y1="1" x2="9" y2="4" />
          <line x1="15" y1="1" x2="15" y2="4" />
          <line x1="9" y1="20" x2="9" y2="23" />
          <line x1="15" y1="20" x2="15" y2="23" />
          <line x1="20" y1="9" x2="23" y2="9" />
          <line x1="20" y1="14" x2="23" y2="14" />
          <line x1="1" y1="9" x2="4" y2="9" />
          <line x1="1" y1="14" x2="4" y2="14" />
        </svg>
      </button>

      {isOpen && (
        <div className={styles.aiSelectorDropdown}>
          <div className={styles.aiSelectorHeader}>Select AI Model ({currentEngine.toUpperCase()})</div>
          <div className={styles.aiSelectorDivider} />
          {models.length === 0 ? (
            <div className={styles.aiSelectorEmpty}>No models available for {currentEngine}.</div>
          ) : (
            models.map(m => (
              <button
                key={m}
                onClick={() => {
                  updateAiSettings({ model: m });
                  setIsOpen(false);
                }}
                className={`${styles.aiSelectorOption} ${currentModel === m ? styles.aiSelectorOptionActive : ''}`}
              >
                <span>{m}</span>
                {currentModel === m && <span className={styles.aiSelectorCheck}><svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg></span>}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
};

function AppContent({ onOpenSettings }) {
  const {
    logoOriginal,
    logoWhite,
    companyName,
    aiSettings,
    accentColor,
    secondaryColor,
    updateAiSettings
  } = useCompanyProfile();
  const { project, projectMeta, updateProject, openProjectSettings } = useProject();
  const { theme } = useTheme();

  // Update document title dynamically
  useEffect(() => {
    if (companyName) {
      document.title = `${companyName} | Intelligent Estimator`;
    }
  }, [companyName]);
  const [defaultGoogleModels, setDefaultGoogleModels] = useState([]);

  // Fetch available models from server on mount
  useEffect(() => {
    fetch(apiUrl('/api/models/available'))
      .then(res => {
        if (res.ok) return res.json();
        throw new Error('Failed to fetch available models');
      })
      .then(data => {
        if (data.google && Array.isArray(data.google)) {
          setDefaultGoogleModels(data.google);
        }
      })
      .catch(err => console.warn('[App] Could not load available models:', err));
  }, []);

  const [sessionId, setSessionId] = useState(() => {
    // Generate initial ID, but it will be managed in useEffect
    return `sess_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  });
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState('');
  const [stageDetail, setStageDetail] = useState('');
  const [extractedData, setExtractedData] = useState(null);
  const [error, setError] = useState(null);
  const [isMultiBudgetOpen, setMultiBudgetOpen] = useState(false);
  const [showLanding, setShowLanding] = useState(true);
  const landingBoqInputRef = useRef(null);
  const landingPlanInputRef = useRef(null);
  const [isPlanScopeOpen, setIsPlanScopeOpen] = useState(false);
  const [seededPlanItems, setSeededPlanItems] = useState(null);
  const [allBrands, setAllBrands] = useState([]);
  const [currentPlanFiles, setCurrentPlanFiles] = useState([]);
  const [uploadedPlanFile, setUploadedPlanFile] = useState(null);
  const [planPreviewUrl, setPlanPreviewUrl] = useState(null);
  const [planPreviewType, setPlanPreviewType] = useState(null);
  const [planPreviewName, setPlanPreviewName] = useState(null);
  const [isPdfModalOpen, setIsPdfModalOpen] = useState(false);
  const [pendingPdfFile, setPendingPdfFile] = useState(null);
  const [pendingPdfFiles, setPendingPdfFiles] = useState(null);
  const [isGlobalDragging, setIsGlobalDragging] = useState(false);
  const [isValueEngineeredOpen, setValueEngineeredOpen] = useState(false);
  // The BOQ as the table viewer shows it: with the pictures paired after upload (background
  // matching), which the extraction as first returned does not have. Kept for the data it came from.
  const [viewerTables, setViewerTables] = useState(null);
  const liveTables = (viewerTables && viewerTables.source === extractedData) ? viewerTables.tables : (extractedData?.tables || null);
  // A modal starts from the BOQ as it was when it opened, so pictures arriving later do not reload its rows mid-run.
  const veTablesRef = useRef(null);
  if (!isValueEngineeredOpen || !veTablesRef.current) veTablesRef.current = liveTables || [];
  const mbTablesRef = useRef(null);
  if (!isMultiBudgetOpen || !mbTablesRef.current) mbTablesRef.current = liveTables;
  const [isCostingOpen, setIsCostingOpen] = useState(false);
  const [pendingVeData, setPendingVeData] = useState(null);
  const [systemErrors, setSystemErrors] = useState([]);
  const [chunkProgress, setChunkProgress] = useState(null);
  const [extractionFallbackNotice, setExtractionFallbackNotice] = useState(null);
  const chunkCancelRef = useRef(false);
  const [scannerModalState, setScannerModalState] = useState({
    isOpen: false,
    initialLeadId: null,
    initialTab: 'radar',
    initialCountry: 'ALL',
    initialScope: '',
  });
  // Stays true after the first open so the modal keeps its filters, map and selection between opens.
  const [scannerModalMounted, setScannerModalMounted] = useState(false);
  const [scannerStats, setScannerStats] = useState(null);
  const [activeScannerLead, setActiveScannerLead] = useState(null);

  // Market Scanner data loads on demand only (each load reads every lead from Supabase, and
  // loading it on every visit used up the free plan's download quota). The navbar's Hot
  // badge appears once the landing radar has loaded its stats.

  // Reset environment on app load
  useEffect(() => {
    const oldSessionId = sessionStorage.getItem('boq_session_id');
    const newSessionId = `sess_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;

    setSessionId(newSessionId);
    sessionStorage.setItem('boq_session_id', newSessionId);

    console.log(' Initializing session:', newSessionId);

    // 1. Cleanup previous session if it existed (from a previous refresh or crash)
    if (oldSessionId && oldSessionId !== newSessionId) {
      console.log(' Requesting cleanup for previous session:', oldSessionId);
      fetch(apiUrl('/api/cleanup/session'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: oldSessionId })
      }).catch(err => console.warn('[App] Previous session cleanup failed:', err));
    }

    // 2. Register pagehide + beforeunload with once-guard so session cleanup fires reliably on close/refresh
    let cleanupFired = false;
    const handleUnload = () => {
      if (cleanupFired) return;
      cleanupFired = true;
      const currentSid = sessionStorage.getItem('boq_session_id');
      if (currentSid) {
        const url = apiUrl('/api/cleanup/session');
        const data = JSON.stringify({ sessionId: currentSid });
        const blob = new Blob([data], { type: 'application/json' });
        navigator.sendBeacon(url, blob);
      }
    };

    window.addEventListener('pagehide', handleUnload);
    window.addEventListener('beforeunload', handleUnload);

    // Fetch brands once at the top level — feeds allBrands prop consumers
    // (ValueEngineeredModal via App + TableViewer). MultiBudgetModal fetches
    // its own copy; names are normalized identically here so both agree.
    fetch(apiUrl('/api/brands'))
      .then(res => {
        if (!res.ok) {
          return res.text().then(text => {
            throw new Error(`Server returned ${res.status}: ${text.slice(0, 100)}`);
          });
        }
        return res.json();
      })
      .then(data => {
        if (Array.isArray(data)) {
          setAllBrands(data.map(b => ({ ...b, name: String(b.name || '').replace(/\s+/g, ' ').trim() || 'Unnamed Brand' })));
        }
      })
      .catch(err => {
        console.error('Failed to load brands', err);
        setSystemErrors(prev => [...prev, `Cloud Storage Error: ${err.message}`]);
      });

    return () => {
      window.removeEventListener('pagehide', handleUnload);
      window.removeEventListener('beforeunload', handleUnload);
    };
  }, []);

  // Generate preview URL for the uploaded plan file
  useEffect(() => {
    if (!uploadedPlanFile) return undefined;

    const objectUrl = URL.createObjectURL(uploadedPlanFile);
    // Draw the plan's first page now: phones show it as a picture while the plan is read.
    if (isPdfPlan(uploadedPlanFile.type, uploadedPlanFile.name)) planPicture(objectUrl);
    setPlanPreviewUrl(objectUrl);
    setPlanPreviewType(uploadedPlanFile.type || '');
    setPlanPreviewName(uploadedPlanFile.name || 'Uploaded plan');

    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [uploadedPlanFile]);

  // Helper for XHR-based upload to Supabase Storage with real-time byte-level progress
  function uploadToSupabaseWithProgress({ sbUrl, anonKey, bucket, filePath, file, onProgress }) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const cleanSbUrl = sbUrl.replace(/\/$/, '');
      const uploadEndpoint = `${cleanSbUrl}/storage/v1/object/${bucket}/${filePath}`;

      xhr.open('POST', uploadEndpoint);
      xhr.setRequestHeader('Authorization', `Bearer ${anonKey}`);
      xhr.setRequestHeader('apikey', anonKey);
      xhr.setRequestHeader('x-upsert', 'true');
      if (file.type) {
        xhr.setRequestHeader('Content-Type', file.type);
      }

      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) {
          onProgress(e.loaded, e.total);
        }
      };

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          const publicUrl = `${cleanSbUrl}/storage/v1/object/public/${bucket}/${filePath}`;
          resolve(publicUrl);
        } else {
          let errMessage = 'Storage upload failed';
          try {
            const res = JSON.parse(xhr.responseText);
            errMessage = res.message || res.error || errMessage;
          } catch (e) { }
          reject(new Error(errMessage));
        }
      };

      xhr.onerror = () => reject(new Error('Network error during cloud upload'));
      xhr.ontimeout = () => reject(new Error('Cloud upload timed out'));

      xhr.send(file);
    });
  }

  // Global drag-and-drop support for multi-file PDF / Excel BOQ ingestion
  useEffect(() => {
    let dragCounter = 0;

    const handleDragEnter = (e) => {
      e.preventDefault();
      dragCounter++;
      if (e.dataTransfer?.types && Array.from(e.dataTransfer.types).includes('Files')) {
        setIsGlobalDragging(true);
      }
    };

    const handleDragOver = (e) => {
      e.preventDefault();
    };

    const handleDragLeave = (e) => {
      e.preventDefault();
      dragCounter--;
      if (dragCounter <= 0) {
        dragCounter = 0;
        setIsGlobalDragging(false);
      }
    };

    const handleDrop = (e) => {
      e.preventDefault();
      dragCounter = 0;
      setIsGlobalDragging(false);
      const dropped = Array.from(e.dataTransfer?.files || []).filter(Boolean);
      if (dropped.length > 0) {
        handleFileUpload(dropped);
      }
    };

    window.addEventListener('dragenter', handleDragEnter);
    window.addEventListener('dragover', handleDragOver);
    window.addEventListener('dragleave', handleDragLeave);
    window.addEventListener('drop', handleDrop);

    return () => {
      window.removeEventListener('dragenter', handleDragEnter);
      window.removeEventListener('dragover', handleDragOver);
      window.removeEventListener('dragleave', handleDragLeave);
      window.removeEventListener('drop', handleDrop);
    };
  }, []);

  const handleFileUpload = async (fileOrFiles, modelName = null, pipeline = null, options = null) => {
    // Normalize input to array of files
    const rawFiles = Array.isArray(fileOrFiles)
      ? fileOrFiles
      : (fileOrFiles instanceof FileList ? Array.from(fileOrFiles) : (fileOrFiles ? [fileOrFiles] : []));
    const files = rawFiles.filter(Boolean);

    if (files.length === 0) return;

    // Check if any file is PDF and pipeline not yet chosen
    const hasPdf = files.some(f => f.name.toLowerCase().endsWith('.pdf'));
    if (hasPdf && !pipeline) {
      setPendingPdfFiles(files);
      setPendingPdfFile(files[0]);
      setIsPdfModalOpen(true);
      return;
    }

    chunkCancelRef.current = false;
    setChunkProgress(null);
    setExtractionFallbackNotice(null);
    setShowLanding(false);
    setUploading(true);
    setProgress(0);
    setError(null);
    setExtractedData(null);

    const totalFiles = files.length;
    const allExtractedTables = [];

    const getStoredAiHeaders = () => {
      const hdrs = {};
      const storedProfile = localStorage.getItem('boqflow_company_profile');
      if (storedProfile) {
        try {
          const parsed = JSON.parse(storedProfile);
          const aiSettings = parsed?.aiSettings;
          if (aiSettings) {
            hdrs['x-google-api-key'] = aiSettings.googleApiKey || '';
            hdrs['x-google-free-key'] = aiSettings.googleFreeKey || '';
            hdrs['x-google-active-tier'] = aiSettings.activeTier || 'free';
            if (!modelName && aiSettings.model) {
              hdrs['x-model-name'] = aiSettings.model;
            }
            hdrs['x-google-model'] = aiSettings.model || '';
            hdrs['x-ai-provider'] = aiSettings.engine || 'google';
            hdrs['x-provider'] = aiSettings.engine || 'google';
            hdrs['x-openrouter-key'] = aiSettings.openrouterApiKey || '';
            hdrs['x-openrouter-model'] = aiSettings.model || '';
            hdrs['x-nvidia-key'] = aiSettings.nvidiaApiKey || '';
            hdrs['x-nvidia-model'] = aiSettings.model || '';
            if (aiSettings.engine === 'anthropic' && aiSettings.anthropicApiKey) {
              hdrs['x-anthropic-key'] = aiSettings.anthropicApiKey;
              hdrs['x-anthropic-model'] = aiSettings.model || '';
            }
          }
        } catch (e) { }
      }
      return hdrs;
    };

    try {
      for (let i = 0; i < totalFiles; i++) {
        const file = files[i];
        const fileIdxStr = totalFiles > 1 ? `[File ${i + 1}/${totalFiles}] ` : '';
        const baseProgress = (i / totalFiles) * 100;
        const progressSlice = (1 / totalFiles) * 100;
        const isCurrentPdf = file.name.toLowerCase().endsWith('.pdf');
        const isAiVisionPdf = isCurrentPdf && pipeline === 'default';

        setStage(`${fileIdxStr}Uploading ${file.name}`);
        setStageDetail(`0 MB of ${(file.size / (1024 * 1024)).toFixed(1)} MB`);

        const isLarge = file.size > 4.4 * 1024 * 1024;
        const isLiveHost = window.location.hostname !== 'localhost';
        const useBlob = isLarge && isLiveHost;

        let singleFileData = null;

        if (isAiVisionPdf) {
          // ── Chunked Progressive AI Vision Extraction ──
          // Splits multi-page PDFs into 8-page chunks so each request stays well within
          // serverless timeouts and streams completed rows into the table immediately.
          const CHUNK_SIZE = 8;
          let sharedBlobUrl = null;
          if (isLiveHost && file.size > 400 * 1024) {
            try {
              const configRes = await fetch(apiUrl('/api/storage/config'));
              if (configRes.ok) {
                const { url: sbUrl, anonKey, bucket } = await configRes.json();
                if (sbUrl && anonKey && bucket) {
                  const filePath = `temp-uploads/${sessionId}/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
                  sharedBlobUrl = await uploadToSupabaseWithProgress({
                    sbUrl,
                    anonKey,
                    bucket,
                    filePath,
                    file,
                    onProgress: (loaded, total) => {
                      const pct = (loaded / total) * 100;
                      setProgress(Math.round(baseProgress + (pct / 100) * (progressSlice * 0.25)));
                      setStage(`${fileIdxStr}Uploading PDF for AI Vision`);
                      setStageDetail(`${(loaded / (1024 * 1024)).toFixed(1)} MB / ${(total / (1024 * 1024)).toFixed(1)} MB (${Math.round(pct)}%)`);
                    }
                  });
                }
              }
            } catch (blobErr) {
              console.warn('[AI Vision] Cloud staging skipped, using direct upload:', blobErr.message);
              sharedBlobUrl = null;
            }
          }

          const fetchVisionChunk = async (startPage, endPage) => {
            const commonHeaders = {
              'x-session-id': sessionId,
              'x-extraction-mode': 'parallel',
              'x-page-start': String(startPage),
              'x-page-end': String(endPage),
              ...getStoredAiHeaders(),
              ...(modelName ? { 'x-model-name': modelName } : {})
            };

            if (sharedBlobUrl) {
              const res = await fetch(apiUrl('/api/process-blob'), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...commonHeaders },
                body: JSON.stringify({
                  url: sharedBlobUrl,
                  sessionId,
                  fileName: file.name,
                  fileType: file.type,
                  pipeline: 'parallel',
                  options,
                  modelName,
                  pageRange: { startPage, endPage }
                })
              });
              if (!res.ok) {
                const errData = await res.json().catch(() => ({}));
                throw new Error(errData.details || errData.error || `Chunk ${startPage}-${endPage} failed`);
              }
              return (await res.json()).data;
            }

            const formData = new FormData();
            formData.append('file', file);
            if (options && typeof options === 'object') {
              formData.append('options', JSON.stringify(options));
            }
            const res = await fetch(apiUrl('/api/upload'), {
              method: 'POST',
              headers: commonHeaders,
              body: formData
            });
            if (!res.ok) {
              const errData = await res.json().catch(() => ({}));
              throw new Error(errData.details || errData.error || `Chunk ${startPage}-${endPage} failed`);
            }
            return (await res.json()).data;
          };

          setStage(`${fileIdxStr}AI Vision: Extracting pages 1–${CHUNK_SIZE}`);
          setStageDetail('Analyzing first page batch with AI Vision...');
          setProgress(Math.round(baseProgress + progressSlice * 0.35));

          const firstChunk = await fetchVisionChunk(1, CHUNK_SIZE);
          const cleanFileName = file.name.replace(/\.[^/.]+$/, '');
          const firstTable = firstChunk?.tables?.[0];
          const totalPages = firstChunk?.totalPages || firstChunk?.chunk?.totalPages || CHUNK_SIZE;

          if (firstChunk?.usedFallback || firstChunk?.aiFallbackReason || /native-fallback/i.test(firstTable?.engineUsed || '')) {
            setExtractionFallbackNotice({
              fileName: file.name,
              reason: firstChunk?.aiFallbackReason || firstTable?.engineUsed || 'AI Vision request failed',
              engineUsed: firstTable?.engineUsed || 'native-fallback',
              type: 'fallback'
            });
            singleFileData = firstChunk;
          } else if (!firstChunk?.chunk || firstChunk.chunk.done || totalPages <= CHUNK_SIZE) {
            singleFileData = firstChunk;
          } else {
            // Multi-chunk PDF: surface TableViewer immediately & stream remaining chunks with a live throbber!
            const baseTable = {
              ...(firstTable || {
                sheetName: 'AI PDF BOQ',
                header: ['S.N', 'Image', 'Description', 'Qty', 'Unit', 'Rate', 'Total'],
                rows: [],
                columnCount: 7
              }),
              sourceFileName: file.name,
              sheetName: firstTable?.sheetName
                ? (totalFiles > 1 ? `[${cleanFileName}] ${firstTable.sheetName}` : firstTable.sheetName)
                : (totalFiles > 1 ? `[${cleanFileName}] AI PDF BOQ` : 'AI PDF BOQ'),
              rows: [...(firstTable?.rows || [])]
            };

            const fileTableIndex = allExtractedTables.length;
            allExtractedTables.push(baseTable);

            // Exit the blocking modal and show whatever rows are already loaded
            setUploading(false);
            setExtractedData({ tables: allExtractedTables.map(t => ({ ...t, rows: [...t.rows] })), isDirectExtraction: true });

            const failedChunks = [];
            let pagesDone = Math.min(CHUNK_SIZE, totalPages);

            for (let startPage = CHUNK_SIZE + 1; startPage <= totalPages; startPage += CHUNK_SIZE) {
              if (chunkCancelRef.current) break;
              const endPage = Math.min(totalPages, startPage + CHUNK_SIZE - 1);
              setChunkProgress({
                active: true,
                fileName: file.name,
                pagesDone,
                totalPages,
                rowsLoaded: allExtractedTables[fileTableIndex].rows.length,
                currentRange: `${startPage}–${endPage}`,
                failedChunks: [...failedChunks]
              });

              try {
                const nextChunk = await fetchVisionChunk(startPage, endPage);
                const newRows = nextChunk?.tables?.[0]?.rows || [];
                if (newRows.length > 0) {
                  allExtractedTables[fileTableIndex] = {
                    ...allExtractedTables[fileTableIndex],
                    rows: [...allExtractedTables[fileTableIndex].rows, ...newRows]
                  };
                  setExtractedData({
                    tables: allExtractedTables.map(t => ({ ...t, rows: [...t.rows] })),
                    isDirectExtraction: true
                  });
                }
                if (nextChunk?.chunkError) {
                  failedChunks.push(`Pages ${startPage}–${endPage}: ${nextChunk.chunkError}`);
                }
              } catch (chunkErr) {
                console.warn(`[AI Vision] Chunk ${startPage}-${endPage} error:`, chunkErr.message);
                failedChunks.push(`Pages ${startPage}–${endPage}: ${chunkErr.message}`);
              }

              pagesDone = endPage;
              setChunkProgress({
                active: endPage < totalPages && !chunkCancelRef.current,
                fileName: file.name,
                pagesDone,
                totalPages,
                rowsLoaded: allExtractedTables[fileTableIndex].rows.length,
                currentRange: `${startPage}–${endPage}`,
                failedChunks: [...failedChunks]
              });
            }

            setChunkProgress(null);
            if (failedChunks.length > 0) {
              setExtractionFallbackNotice({
                fileName: file.name,
                reason: failedChunks.join(' | '),
                engineUsed: allExtractedTables[fileTableIndex].engineUsed || 'ai-vision',
                type: 'partial'
              });
            }
            // Already pushed to allExtractedTables; skip standard post-push
            singleFileData = null;
          }
        } else if (useBlob) {
          // Upload to Supabase Storage with XHR
          const fileUrl = await new Promise(async (resolve, reject) => {
            try {
              const configRes = await fetch(apiUrl('/api/storage/config'));
              const { url: sbUrl, anonKey, bucket } = await configRes.json();
              const filePath = `temp-uploads/${sessionId}/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;

              const publicUrl = await uploadToSupabaseWithProgress({
                sbUrl,
                anonKey,
                bucket,
                filePath,
                file,
                onProgress: (loaded, total) => {
                  const pct = (loaded / total) * 100;
                  const currentFileProgress = baseProgress + (pct / 100) * (progressSlice * 0.5);
                  setProgress(Math.round(currentFileProgress));
                  const loadedMb = (loaded / (1024 * 1024)).toFixed(1);
                  const totalMb = (total / (1024 * 1024)).toFixed(1);
                  setStage(`${fileIdxStr}Uploading to Cloud`);
                  setStageDetail(`${loadedMb} MB / ${totalMb} MB (${Math.round(pct)}%)`);
                }
              });
              resolve(publicUrl);
            } catch (err) {
              reject(err);
            }
          });

          // Phase 2 extraction for this file
          setStage(`${fileIdxStr}Extracting Data & Images`);
          setStageDetail('Parsing page layout & table boundaries...');
          setProgress(Math.round(baseProgress + progressSlice * 0.55));

          const extractionModeHeader =
            pipeline === 'docling' ? 'docling' :
              pipeline === 'paddle' ? 'paddle' :
                pipeline === 'opendataloader' ? 'opendataloader' :
                  pipeline === 'wordcom_vercel' ? 'wordcom_vercel' :
                    pipeline === 'wordcom_v22' ? 'wordcom_v22' :
                      pipeline === 'wordcom' ? 'wordcom' :
                        'parallel';

          const blobHeaders = {
            'Content-Type': 'application/json',
            'x-session-id': sessionId,
            'x-extraction-mode': extractionModeHeader
          };
          if (options?.doclingOcr) blobHeaders['x-docling-ocr'] = '1';
          if (modelName) blobHeaders['x-model-name'] = modelName;

          const storedProfile = localStorage.getItem('boqflow_company_profile');
          if (storedProfile) {
            try {
              const parsed = JSON.parse(storedProfile);
              const aiSettings = parsed?.aiSettings;
              if (aiSettings) {
                blobHeaders['x-google-api-key'] = aiSettings.googleApiKey || '';
                blobHeaders['x-google-free-key'] = aiSettings.googleFreeKey || '';
                blobHeaders['x-google-active-tier'] = aiSettings.activeTier || 'free';
                blobHeaders['x-google-model'] = aiSettings.model || '';
                blobHeaders['x-ai-provider'] = aiSettings.engine || 'google';
                blobHeaders['x-provider'] = aiSettings.engine || 'google';
                blobHeaders['x-openrouter-key'] = aiSettings.openrouterApiKey || '';
                blobHeaders['x-openrouter-model'] = aiSettings.model || '';
                blobHeaders['x-nvidia-key'] = aiSettings.nvidiaApiKey || '';
                blobHeaders['x-nvidia-model'] = aiSettings.model || '';
                if (aiSettings.engine === 'anthropic' && aiSettings.anthropicApiKey) {
                  blobHeaders['x-anthropic-key'] = aiSettings.anthropicApiKey;
                  blobHeaders['x-anthropic-model'] = aiSettings.model || '';
                }
              }
            } catch (e) { }
          }

          const res = await fetch(apiUrl('/api/process-blob'), {
            method: 'POST',
            headers: blobHeaders,
            body: JSON.stringify({
              url: fileUrl,
              sessionId,
              fileName: file.name,
              fileType: file.type,
              pipeline: extractionModeHeader,
              options,
              modelName
            })
          });

          if (!res.ok) {
            const errorData = await res.json().catch(() => ({}));
            throw new Error(errorData.details || errorData.error || `Processing failed for ${file.name}`);
          }
          const response = await res.json();
          singleFileData = response.data;
        } else {
          // Standard upload for small file
          singleFileData = await new Promise((resolve, reject) => {
            const formData = new FormData();
            formData.append('file', file);
            if (options && typeof options === 'object') {
              formData.append('options', JSON.stringify(options));
            }

            const xhr = new XMLHttpRequest();
            xhr.upload.addEventListener('progress', (e) => {
              if (e.lengthComputable) {
                const pct = (e.loaded / e.total) * 100;
                const currentFileProgress = baseProgress + (pct / 100) * (progressSlice * 0.5);
                setProgress(Math.round(currentFileProgress));
                const loadedMb = (e.loaded / (1024 * 1024)).toFixed(1);
                const totalMb = (e.total / (1024 * 1024)).toFixed(1);
                setStage(`${fileIdxStr}Uploading File`);
                setStageDetail(`${loadedMb} MB / ${totalMb} MB (${Math.round(pct)}%)`);
              }
            });

            xhr.addEventListener('load', () => {
              if (xhr.status === 200) {
                try {
                  const response = JSON.parse(xhr.responseText);
                  resolve(response.data);
                } catch (e) {
                  reject(new Error(`Failed to parse response for ${file.name}`));
                }
              } else {
                reject(new Error(`Upload failed for ${file.name}`));
              }
            });
            xhr.addEventListener('error', () => reject(new Error(`Network error on ${file.name}`)));

            const extractionModeHeader =
              pipeline === 'docling' ? 'docling' :
                pipeline === 'paddle' ? 'paddle' :
                  pipeline === 'opendataloader' ? 'opendataloader' :
                    pipeline === 'wordcom_vercel' ? 'wordcom_vercel' :
                      pipeline === 'wordcom_v22' ? 'wordcom_v22' :
                        pipeline === 'wordcom' ? 'wordcom' :
                          pipeline === 'default' ? 'parallel' :
                            'wordcom_v22';

            xhr.open('POST', apiUrl('/api/upload'));
            xhr.setRequestHeader('x-session-id', sessionId);
            xhr.setRequestHeader('x-extraction-mode', extractionModeHeader);
            if (options?.doclingOcr) xhr.setRequestHeader('x-docling-ocr', '1');
            if (modelName) xhr.setRequestHeader('x-model-name', modelName);

            const stored = localStorage.getItem('boqflow_company_profile');
            if (stored) {
              try {
                const parsed = JSON.parse(stored);
                const aiSettings = parsed.aiSettings;
                if (aiSettings) {
                  xhr.setRequestHeader('x-google-api-key', aiSettings.googleApiKey || '');
                  xhr.setRequestHeader('x-google-free-key', aiSettings.googleFreeKey || '');
                  xhr.setRequestHeader('x-google-active-tier', aiSettings.activeTier || 'free');
                  if (!modelName && aiSettings.model) {
                    xhr.setRequestHeader('x-model-name', aiSettings.model);
                  }
                  xhr.setRequestHeader('x-google-model', aiSettings.model || '');
                  xhr.setRequestHeader('x-ai-provider', aiSettings.engine || 'google');
                  xhr.setRequestHeader('x-provider', aiSettings.engine || 'google');
                  xhr.setRequestHeader('x-openrouter-key', aiSettings.openrouterApiKey || '');
                  xhr.setRequestHeader('x-openrouter-model', aiSettings.model || '');
                  xhr.setRequestHeader('x-nvidia-key', aiSettings.nvidiaApiKey || '');
                  xhr.setRequestHeader('x-nvidia-model', aiSettings.model || '');
                  if (aiSettings.engine === 'anthropic' && aiSettings.anthropicApiKey) {
                    xhr.setRequestHeader('x-anthropic-key', aiSettings.anthropicApiKey);
                    xhr.setRequestHeader('x-anthropic-model', aiSettings.model || '');
                  }
                }
              } catch (e) { }
            }

            xhr.send(formData);
          });
        }

        // Surface any silent AI fallback returned by the backend
        if (singleFileData?.aiFallbackReason || singleFileData?.usedFallback || singleFileData?.tables?.some(t => /native-fallback/i.test(t.engineUsed || ''))) {
          const fallbackTable = singleFileData.tables?.find(t => /native-fallback/i.test(t.engineUsed || ''));
          setExtractionFallbackNotice({
            fileName: file.name,
            reason: singleFileData.aiFallbackReason || fallbackTable?.engineUsed || 'AI Vision extraction failed and fell back to native parser',
            engineUsed: fallbackTable?.engineUsed || 'native-fallback',
            type: 'fallback'
          });
        }

        // Process and concatenate tables from this file
        if (singleFileData?.tables && Array.isArray(singleFileData.tables)) {
          singleFileData.tables.forEach((t, tIdx) => {
            const cleanFileName = file.name.replace(/\.[^/.]+$/, '');
            const sheetLabel = t.sheetName
              ? (totalFiles > 1 ? `[${cleanFileName}] ${t.sheetName}` : t.sheetName)
              : (totalFiles > 1 ? `[${cleanFileName}] Section ${tIdx + 1}` : `Section ${tIdx + 1}`);

            allExtractedTables.push({
              ...t,
              sourceFileName: file.name,
              sheetName: sheetLabel
            });
          });
        }

        setProgress(Math.round(baseProgress + progressSlice));
      }

      if (allExtractedTables.length === 0) {
        throw new Error('No tabular data could be extracted from the uploaded document(s).');
      }

      setProgress(100);
      setStage(totalFiles > 1 ? 'Batch BOQ Consolidated!' : 'Direct Extraction Complete');
      setStageDetail(`Successfully extracted ${allExtractedTables.length} table(s) across ${totalFiles} file(s)`);
      setExtractedData({ tables: allExtractedTables, isDirectExtraction: true });
      setTimeout(() => setUploading(false), 600);

    } catch (err) {
      console.error('Batch Upload/Process error:', err);
      setChunkProgress(null);
      setError(err.message || 'Failed to process batch files');
      setUploading(false);
    }
  };


  const handlePlanUpload = (files) => {
    const fileArray = Array.from(files);
    if (fileArray.length > 0) {
      // Kept for the one-click Design & Build buttons of the tables.
      designBuild.rememberPlan(fileArray.find(isPdfFile));
      setCurrentPlanFiles(fileArray);
      setUploadedPlanFile(fileArray[0]);
      setIsPlanScopeOpen(true);
    }
  };

  const handlePlanAnalyze = async (scope, provider = aiSettings?.engine || 'google', providerModel = aiSettings?.model) => {
    if (!currentPlanFiles || currentPlanFiles.length === 0) return;

    // The BOQ is extracted first. Design & Build starts later from the table (its
    // Design & Build button), so the model is built already furnished with the
    // matched products and their pictures; the plan is remembered for it.
    setIsPlanScopeOpen(false);
    setShowLanding(false);
    setUploading(true);
    setProgress(10);
    setStage('Initializing AI Engine...');
    setError(null);

    const includeFitout = scope === 'both';

    try {
      setStage('Analyzing Geometric Data...');
      setProgress(30);

      const planFileArray = Array.from(currentPlanFiles);
      const totalBytes = planFileArray.reduce((acc, f) => acc + (f.size || 0), 0);

      // Heartbeat for progress bar
      const interval = setInterval(() => {
        setProgress(prev => (prev < 90 ? prev + 1 : prev));
      }, 500);

      let response;
      if (totalBytes > 3.2 * 1024 * 1024) {
        const storagePaths = [];
        for (const f of planFileArray) {
          const uRes = await fetch(apiUrl('/api/plans/upload-url'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filename: f.name, contentType: f.type || 'application/pdf' })
          });
          if (uRes.ok) {
            const { signedUrl, storagePath } = await uRes.json();
            const putRes = await fetch(signedUrl, { method: 'PUT', headers: { 'Content-Type': f.type || 'application/pdf' }, body: f });
            if (putRes.ok) storagePaths.push({ storagePath, originalname: f.name, mimeType: f.type || 'application/pdf' });
          }
        }
        if (storagePaths.length === planFileArray.length) {
          response = await fetch(apiUrl('/api/analyze-plan'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ storagePaths, includeFitout, provider, providerModel })
          });
        }
      }

      if (!response) {
        const formData = new FormData();
        planFileArray.forEach((file) => {
          formData.append('files', file);
        });
        formData.append('includeFitout', includeFitout);
        formData.append('provider', provider);
        formData.append('providerModel', providerModel);

        response = await fetch(apiUrl('/api/analyze-plan'), {
          method: 'POST',
          body: formData
        });
      }

      clearInterval(interval);

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        const errorMessage = errData.error?.toString().trim() || 'Plan analysis failed';
        throw new Error(errorMessage);
      }

      const data = await response.json();
      if (data && data.items) {
        setSeededPlanItems(data.items);

        // Format the extracted items into a table so TableViewer can display them directly
        const planTable = {
          sheetName: "Plan Analysis",
          columnCount: 6,
          header: ["Location", "Scope", "Code", "Description", "Unit", "QTY"],
          rows: data.items.map(item => ({
            location: item.location || item.Location || "General",
            scope: item.scope || item.Scope || "Furniture",
            code: item.code || "",
            categoryHint: item.categoryHint || "",
            description: item.description || item.Description || "",
            ...(item.fulfillmentType ? { fulfillmentType: item.fulfillmentType } : {}),
            ...(item.fabricationId ? { fabricationId: item.fabricationId } : {}),
            ...(item.designBuildKind ? { designBuildKind: item.designBuildKind } : {}),
            ...(item.shape ? { shape: item.shape } : {}),
            ...(item.dimensions ? { dimensionsMm: item.dimensions } : {}),
            ...(item.workshopTrade ? { workshopTrade: item.workshopTrade } : {}),
            ...(item.leadTimeDays ? { leadTimeDays: item.leadTimeDays } : {}),
            // How the quantity stands against the drawing's own count (Design & Build's read).
            ...(item.countCheck ? { countCheck: item.countCheck } : {}),
            ...(item.evidence ? { evidence: item.evidence } : {}),
            cells: [
              { value: item.location || item.Location || "General" },
              { value: item.scope || item.Scope || "Furniture" },
              { value: item.code || "" },
              { value: item.description || item.Description || "" },
              { value: item.unit || item.Unit || "Nos" },
              { value: item.qty || item.QTY || "1" }
            ]
          })),
          extractedSummary: {
            totalAmount: 0
          }
        };

        const groupedPlanTables = recategorizeTables([planTable], 'item');
        setExtractedData({ tables: groupedPlanTables, recategorizeMode: 'item' });
        setProgress(100);
        setStage('Extraction Complete');

        setTimeout(() => {
          setUploading(false);
          // Removed automatic setMultiBudgetOpen(true) to allow user-controlled routing
        }, 500);
      } else {
        throw new Error('No items detected in the provided drawings.');
      }
    } catch (err) {
      console.error('Plan analysis error:', err);
      setError(err.message);
      setUploading(false);
    } finally {
      setCurrentPlanFiles([]);
    }
  };

  const handleStartNewBOQ = () => {
    const oldSid = sessionStorage.getItem('boq_session_id');
    if (oldSid) {
      fetch(apiUrl('/api/cleanup/session'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: oldSid })
      }).catch(() => {});
      const freshSid = `sess_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      setSessionId(freshSid);
      sessionStorage.setItem('boq_session_id', freshSid);
    }
    setShowLanding(false);
    setMultiBudgetOpen(true);
  };

  const handleCreateStarterBoqFromScanner = (starterPayload) => {
    const tables = Array.isArray(starterPayload?.tables) ? starterPayload.tables : [];
    if (!tables.length) return;
    setExtractedData({ tables, recategorizeMode: 'item' });
    setScannerModalState((prev) => ({ ...prev, isOpen: false }));
    setShowLanding(false);
  };

  // A VE / Multi-Budget offer is already priced & costed. Keep the original extracted
  // tables as they are and hand the offer over separately so it is never costed twice.
  const applyOfferToExtracted = (data, origin = '') => {
    // origin: the pipeline step the offer comes from (multi-budget | value-engineering)
    const offer = { tables: data?.tables || [], costingFactors: data?.costingFactors || null, origin };
    // Design & Build furnishes the 3D space with the offer's products; the offer itself
    // goes into its export suite (Detailed BOQ, summary, FF&E schedule).
    designBuild.setProducts(productsFromTables(offer.tables), {
      tables: offer.tables,
      title: offer.tables[0]?.sheetName || 'Applied offer',
    });
    setExtractedData(prev => {
      const hasOriginals = Array.isArray(prev?.tables) && prev.tables.length > 0 && !prev.isOfferOnly;
      if (hasOriginals) {
        const { costingFactors: _ignored, ...rest } = prev;
        return { ...rest, appliedOffer: offer, offerVersion: Date.now() };
      }
      // Built from scratch / plan: no originals, show the offer only (still never re-costed)
      return { tables: offer.tables, recategorizeMode: data?.recategorizeMode, appliedOffer: offer, isOfferOnly: true, offerVersion: Date.now() };
    });
  };

  const handleMultiBudgetApply = (data) => {
    applyOfferToExtracted(data, 'multi-budget');
    setMultiBudgetOpen(false);
    // Smooth scroll will be handled by useEffect
  };

  const handlePlanSelect = (items) => {
    setSeededPlanItems(items);
    setShowLanding(false); // Move to app view
    setMultiBudgetOpen(true);
  };

  const resolvePortalDomain = (sourceUrl = '') => {
    const knownHosts = [
      'etendering.tenderboard.gov.om',
      'etimad.sa',
      'esupply.dubai.gov.ae',
      'monaqasat.mof.gov.qa',
      'capt.gov.kw',
      'tenderboard.gov.bh',
      'joneps.gov.jo',
      'businessgateways.com',
    ];
    try {
      const host = new URL(sourceUrl).hostname;
      if (knownHosts.some((h) => host === h || host.endsWith(`.${h}`))) return host;
    } catch { /* fallback below */ }
    return 'etendering.tenderboard.gov.om';
  };

  const openScannerModal = (opts = {}) => {
    setScannerModalMounted(true);
    setScannerModalState({
      isOpen: true,
      initialLeadId: opts.leadId || null,
      initialTab: opts.tab || 'radar',
      initialCountry: opts.country || 'ALL',
      initialScope: opts.scope || '',
    });
  };

  const handleEstimateLead = (lead) => {
    if (!lead) return;
    const vatMap = { OM: '5', AE: '5', SA: '15', BH: '10', QA: '0', KW: '0', EG: '14', JO: '16' };
    const code = String(lead.country_code || 'OM').toUpperCase();
    const vatPercent = vatMap[code] ?? '5';
    const topContact = Array.isArray(lead.contacts) && lead.contacts.length > 0 ? lead.contacts[0] : null;
    const locationZone = [lead.city, lead.governorate, lead.country_name || lead.country]
      .filter((v, idx, arr) => v && arr.indexOf(v) === idx)
      .join(', ');

    updateProject({
      projectName: lead.title || lead.en_name || lead.name || '',
      projectNumber: lead.reference_no || lead.tender_number || `SCAN-${lead.id}`,
      clientName: lead.client || lead.operator || '',
      locationZone,
      contractor: lead.main_contractor || lead.contractor || '',
      consultant: lead.consultant || '',
      clientRepName: topContact?.name || topContact?.person_name || '',
      clientRepDesignation: topContact?.role || '',
      vatPercent,
    });

    fetch(apiUrl(`/api/scanner/projects/${lead.id}`), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ boq_status: 'estimating' }),
    }).catch(() => {});

    setActiveScannerLead(lead);
    setScannerModalState((prev) => ({ ...prev, isOpen: false }));
    setShowLanding(false);
  };

  const projectNavButton = (
    <button
      type="button"
      onClick={() => openProjectSettings('core')}
      className={`${styles.projectNavPill} ${projectMeta.hasBasics ? styles.projectNavPillReady : styles.projectNavPillNeedsSetup}`}
      title={projectMeta.displayLabel
        ? `Project: ${project.projectName || 'Untitled'}${project.clientName ? ` · Client: ${project.clientName}` : ''} — Click to edit Project Settings`
        : 'Set Project Name, Client, Revision, VAT & Submittal details for all generated documents'}
    >
      <span className={`${styles.projectNavDot} ${projectMeta.hasBasics ? styles.projectNavDotReady : ''}`} aria-hidden="true" />
      <svg className={styles.projectNavIcon} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
      </svg>
      <span className={styles.projectNavText}>
        {projectMeta.displayLabel || 'Project Details'}
      </span>
      {projectMeta.displayLabel && project.revision?.trim() && (
        <span className={styles.projectNavMeta}>{project.revision.trim()}</span>
      )}
      {!projectMeta.displayLabel && (
        <span className={styles.projectNavHint}>Set up</span>
      )}
    </button>
  );

  const radarNavButton = (
    <button
      type="button"
      onClick={() => openScannerModal({ tab: 'radar' })}
      onPointerEnter={loadMarketScannerModal}
      onFocus={loadMarketScannerModal}
      className={scannerStyles.radarNavPill}
      title="Open Live GCC & Oman Market Radar & Top 10 Daily Digest"
    >
      <span className={scannerStyles.liveDot} />
      <span><span className={scannerStyles.radarNavFull}>Market </span>Radar</span>
      {typeof scannerStats?.hot_leads === 'number' && (
        <span className={scannerStyles.radarBadgeCount}>{scannerStats.hot_leads} Hot</span>
      )}
    </button>
  );

  const scannerModalNode = scannerModalMounted ? (
    <Suspense
      fallback={scannerModalState.isOpen ? (
        <div className={scannerStyles.modalBackdrop} role="status" aria-live="polite">
          <div className={scannerStyles.modalLoading}>
            <span className={scannerStyles.liveDot} />
            <span>Opening Market Radar…</span>
          </div>
        </div>
      ) : null}
    >
      <MarketScannerModal
        isOpen={scannerModalState.isOpen}
        onClose={() => setScannerModalState((prev) => ({ ...prev, isOpen: false }))}
        initialLeadId={scannerModalState.initialLeadId}
        initialTab={scannerModalState.initialTab}
        initialCountry={scannerModalState.initialCountry}
        initialScope={scannerModalState.initialScope}
        onEstimateLead={handleEstimateLead}
        onCreateStarterBoq={handleCreateStarterBoqFromScanner}
      />
    </Suspense>
  ) : null;

  // Smooth scroll to top of results when data appears
  useEffect(() => {
    if (extractedData) {
      setTimeout(() => {
        window.scrollTo({
          top: 0,
          behavior: 'smooth'
        });
      }, 100);
    }
  }, [extractedData]);

  // If we have extracted data or explicitly left landing, show the main app
  if (!showLanding || extractedData) {
    return (
      <div className={styles.app}>
        <div className={styles.container}>
          <header className={styles.headerCompact}>
            <button className={styles.hamburgerBtn} onClick={onOpenSettings} title="Settings">
              <span className={styles.hamburgerLine}></span>
              <span className={styles.hamburgerLine}></span>
              <span className={styles.hamburgerLine}></span>
            </button>
            <div className={styles.logoSmall} onClick={() => { setShowLanding(true); setExtractedData(null); setSeededPlanItems(null); }}>
              {theme === 'dark' && logoWhite ? (
                <img src={logoWhite} alt={companyName} className={styles.headerLogo} />
              ) : logoOriginal ? (
                <img src={logoOriginal} alt={companyName} className={styles.headerLogo} />
              ) : (
                <span className={styles.logoTextSmall}>{companyName || 'BOQ FLOW'}</span>
              )}
            </div>
            <span className={styles.projectNavDivider} aria-hidden="true" />
            {projectNavButton}
            <div className={styles.headerRightActions}>
              {radarNavButton}
              <AuthControls className={styles.extensionDownloadBtn} />
              <button
                type="button"
                onClick={onOpenSettings}
                className={`${styles.extensionDownloadBtn} ${styles.desktopOnlyBrandBtn}`}
                title="Upload your company logo, set brand colors, and configure AI models"
              >
                <i className="ri-building-2-line" style={{ fontSize: '14px' }} />
                <span className={styles.navBtnLabel}>{logoOriginal || logoWhite ? 'Company Branding' : 'Add Company Logo'}</span>
              </button>
              <a
                href="/extension.zip"
                download="AutoBrowserBridge-Extension.zip"
                className={`${styles.extensionDownloadBtn} ${styles.desktopOnlyExt}`}
                title="Download the Auto Browser Extension to enable silent Google Lens matching, Tender Board autofill, and portal automation"
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="7 10 12 15 17 10" />
                  <line x1="12" y1="15" x2="12" y2="3" />
                </svg>
                <span>Extension</span>
              </a>
              <AiModelSelector defaultGoogleModels={defaultGoogleModels} />
              <ThemeToggle />
            </div>
          </header>

          {activeScannerLead && (
            <div className={scannerStyles.activeLeadBanner}>
              <div className={scannerStyles.bannerInfo}>
                <div className={scannerStyles.bannerTopRow}>
                  <div className={scannerStyles.bannerTitle}>
                    <span className={scannerStyles.liveDot} />
                    <span>{activeScannerLead.flag || '🌍'} Reserved Project: {activeScannerLead.title}</span>
                    <span className={scannerStyles.stageBadge}>VAT {activeScannerLead.vat_percent ?? 5}% Synced</span>
                  </div>
                  <button
                    type="button"
                    className={scannerStyles.bannerDismissBtn}
                    onClick={() => setActiveScannerLead(null)}
                    title="Release reserved project card"
                    aria-label="Release reserved project card"
                  >
                    ×
                  </button>
                </div>
                <div className={scannerStyles.bannerMeta}>
                  {[
                    activeScannerLead.client,
                    [activeScannerLead.city, activeScannerLead.governorate].filter(Boolean).join(', ') || activeScannerLead.country_name,
                    activeScannerLead.reference_no,
                    activeScannerLead.deadline ? `Closing ${activeScannerLead.deadline}` : '',
                  ].filter(Boolean).join(' · ')}
                </div>
              </div>
              <div className={scannerStyles.bannerActions}>
                {activeScannerLead.source_url && (
                  <a
                    href={activeScannerLead.source_url}
                    target="_blank"
                    rel="noreferrer"
                    className={scannerStyles.btnInspect}
                    style={{ textDecoration: 'none' }}
                    title="Open official portal to download official tender BOQ & drawings"
                  >
                    1. Official Portal ↗
                  </a>
                )}
                <label className={scannerStyles.intakeUploadLabel} title="Upload official tender BOQ (Excel, PDF, Image)">
                  <input
                    type="file"
                    accept=".xls,.xlsx,.xlsb,.pdf,.png,.jpg,.jpeg"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const files = Array.from(e.target.files || []).filter(Boolean);
                      if (files.length > 0) handleFileUpload(files);
                      e.target.value = '';
                    }}
                  />
                  <span>2. Upload Project BOQ</span>
                </label>
                <label className={`${scannerStyles.intakeUploadLabel} ${scannerStyles.intakePlanLabel}`} title="Upload floor plans or drawings (PDF, PNG, JPG)">
                  <input
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg"
                    multiple
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const files = Array.from(e.target.files || []).filter(Boolean);
                      if (files.length > 0) handlePlanUpload(files);
                      e.target.value = '';
                    }}
                  />
                  <span>3. Upload Drawings</span>
                </label>
                <button
                  type="button"
                  className={scannerStyles.btnInspect}
                  onClick={() => openProjectSettings('core')}
                  title="Review or edit synced Project Details"
                >
                  Edit Project Details
                </button>
                <button
                  type="button"
                  className={scannerStyles.btnInspect}
                  onClick={() => openScannerModal({ leadId: activeScannerLead.id })}
                >
                  Switch Lead
                </button>
              </div>
            </div>
          )}

          {!extractedData && (
            <div className={styles.homeCardGrid}>
              {/* 1. UPLOAD BOQ CARD */}
              {/* 1. UNIVERSAL UPLOAD BOQ CARD */}
              <ActionCard
                title="UPLOAD BOQ"
                iconText="BOQ"
                hint="High-Fidelity Extraction (Excel/PDF/Image)"
                formats="Supports Excel, PDF, PNG, JPG"
                accept=".xls,.xlsx,.xlsb,.pdf,.png,.jpg,.jpeg"
                disabled={uploading}
                onSelect={handleFileUpload}
              />

              {/* 2. UPLOAD PLAN (LAYOUT) CARD */}
              <ActionCard
                title="UPLOAD PLAN"
                iconText="PLAN"
                hint="Extract items from layout"
                formats="Supports PDF, PNG, JPG (Multiple files)"
                accept=".pdf,.png,.jpg,.jpeg"
                multiple={true}
                disabled={uploading}
                onSelect={handlePlanUpload}
              />

              {/* 3. NEW BOQ CARD */}
              <ActionCard
                title="NEW BOQ"
                iconText="NEW"
                hint="Start from scratch"
                disabled={uploading}
                onSelect={() => setMultiBudgetOpen(true)}
              />
            </div>
          )}

          {systemErrors.length > 0 && (
            <div className={styles.systemErrorBanner}>
              {systemErrors.map((err, idx) => (
                <div key={idx} className={styles.systemErrorItem}>
                  <span> {err}</span>
                  <button onClick={() => setSystemErrors(prev => prev.filter((_, i) => i !== idx))}>×</button>
                </div>
              ))}
            </div>
          )}

          {error && (
            <div className={styles.error}>
              {error}
            </div>
          )}

          {chunkProgress?.active && (
            <div
              role="status"
              aria-live="polite"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '14px',
                flexWrap: 'wrap',
                padding: '12px 18px',
                marginBottom: '12px',
                borderRadius: '12px',
                background: theme === 'light' ? '#f5f3ff' : 'rgba(124, 58, 237, 0.16)',
                border: `1px solid ${theme === 'light' ? '#c4b5fd' : 'rgba(167, 139, 250, 0.4)'}`,
                color: theme === 'light' ? '#4c1d95' : '#ede9fe',
                boxShadow: '0 4px 14px rgba(124, 58, 237, 0.12)'
              }}
            >
              <style>{`@keyframes boqChunkSpin { to { transform: rotate(360deg); } }`}</style>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: 1, minWidth: '240px' }}>
                <span
                  aria-hidden="true"
                  style={{
                    width: '20px',
                    height: '20px',
                    borderRadius: '50%',
                    border: `3px solid ${theme === 'light' ? '#ddd6fe' : 'rgba(255,255,255,0.2)'}`,
                    borderTopColor: '#7c3aed',
                    display: 'inline-block',
                    flexShrink: 0,
                    animation: 'boqChunkSpin 0.8s linear infinite'
                  }}
                />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: '0.88rem', fontWeight: 700 }}>
                    AI Vision loading pages {chunkProgress.currentRange} of {chunkProgress.totalPages} ({chunkProgress.rowsLoaded} rows loaded so far)
                  </div>
                  <div style={{
                    marginTop: '6px',
                    height: '5px',
                    width: '100%',
                    borderRadius: '999px',
                    background: theme === 'light' ? '#ddd6fe' : 'rgba(255,255,255,0.12)',
                    overflow: 'hidden'
                  }}>
                    <div style={{
                      height: '100%',
                      width: `${Math.min(100, Math.round((chunkProgress.pagesDone / Math.max(1, chunkProgress.totalPages)) * 100))}%`,
                      background: 'linear-gradient(90deg, #6366f1, #7c3aed)',
                      transition: 'width 0.3s ease'
                    }} />
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => { chunkCancelRef.current = true; }}
                style={{
                  padding: '6px 12px',
                  borderRadius: '8px',
                  border: `1px solid ${theme === 'light' ? '#c4b5fd' : 'rgba(196, 181, 253, 0.35)'}`,
                  background: theme === 'light' ? '#ffffff' : 'rgba(255,255,255,0.08)',
                  color: theme === 'light' ? '#5b21b6' : '#f5f3ff',
                  fontSize: '0.78rem',
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                Stop & Keep Loaded Rows
              </button>
            </div>
          )}

          {extractionFallbackNotice && (
            <div
              role="alert"
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                justifyContent: 'space-between',
                gap: '12px',
                padding: '12px 16px',
                marginBottom: '12px',
                borderRadius: '12px',
                background: theme === 'light' ? '#fffbeb' : 'rgba(245, 158, 11, 0.14)',
                border: `1px solid ${theme === 'light' ? '#fcd34d' : 'rgba(251, 191, 36, 0.45)'}`,
                color: theme === 'light' ? '#92400e' : '#fef3c7'
              }}
            >
              <div style={{ fontSize: '0.84rem', lineHeight: 1.45 }}>
                <strong style={{ display: 'block', marginBottom: '2px' }}>
                  {extractionFallbackNotice.type === 'partial'
                    ? 'AI Vision completed with some skipped page chunks'
                    : 'AI Vision failed — automatically fell back to Smart Document Parser'}
                </strong>
                <span>
                  Reason: {extractionFallbackNotice.reason}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setExtractionFallbackNotice(null)}
                aria-label="Dismiss fallback notice"
                style={{
                  background: 'transparent',
                  border: 'none',
                  color: 'inherit',
                  fontSize: '1.15rem',
                  lineHeight: 1,
                  cursor: 'pointer',
                  padding: '2px 6px',
                  opacity: 0.8
                }}
              >
                ×
              </button>
            </div>
          )}

          {extractedData && (
            <TableViewer
              data={extractedData}
              allBrands={allBrands}
              seededItems={seededPlanItems}
              initialTenderDomain={resolvePortalDomain(activeScannerLead?.source_url)}
              onUploadBoq={handleFileUpload}
              onUploadPlan={handlePlanUpload}
              planPreviewUrl={planPreviewUrl}
              planPreviewType={planPreviewType}
              planPreviewName={planPreviewName}
              onTablesChange={(source, tables) => setViewerTables({ source, tables })}
            />
          )}

          <MultiBudgetModal
            isOpen={isMultiBudgetOpen}
            onClose={() => setMultiBudgetOpen(false)}
            originalTables={mbTablesRef.current}
            onApplyFlow={handleMultiBudgetApply}
            seededItems={seededPlanItems}
            onUploadBoq={handleFileUpload}
            onUploadPlan={handlePlanUpload}
            planPreviewUrl={planPreviewUrl}
            planPreviewType={planPreviewType}
            planPreviewName={planPreviewName}
            onOpenValueEngineer={() => setValueEngineeredOpen(true)}
          />

          <PlanScopeModal
            isOpen={isPlanScopeOpen}
            onClose={() => {
              setIsPlanScopeOpen(false);
              setCurrentPlanFiles([]);
              setPlanPreviewUrl(null);
              setPlanPreviewType(null);
              setPlanPreviewName(null);
            }}
            onSelect={handlePlanAnalyze}
          />

          <PdfModelModal
            isOpen={isPdfModalOpen}
            fileName={
              pendingPdfFiles && pendingPdfFiles.length > 1
                ? `${pendingPdfFiles.length} PDF Documents (Batch)`
                : pendingPdfFile?.name
            }
            onClose={() => {
              setIsPdfModalOpen(false);
              setPendingPdfFile(null);
              setPendingPdfFiles(null);
            }}
            onExtract={(modelName, pipeline, options) => {
              const filesToProcess = pendingPdfFiles || (pendingPdfFile ? [pendingPdfFile] : []);
              setIsPdfModalOpen(false);
              setPendingPdfFile(null);
              setPendingPdfFiles(null);
              handleFileUpload(filesToProcess, modelName, pipeline, options);
            }}
          />
        </div>

        <ValueEngineeredModal
          isOpen={isValueEngineeredOpen}
          onClose={() => setValueEngineeredOpen(false)}
          allBrands={allBrands}
          originalTables={veTablesRef.current}
          seededItems={seededPlanItems}
          onUploadBoq={handleFileUpload}
          onUploadPlan={handlePlanUpload}
          planPreviewUrl={planPreviewUrl}
          planPreviewType={planPreviewType}
          planPreviewName={planPreviewName}
          onApply={(data) => {
            applyOfferToExtracted(data, 'value-engineering');
            setValueEngineeredOpen(false);
            setShowLanding(false);
          }}
        />

        <CostingModal
          isOpen={isCostingOpen}
          onClose={() => setIsCostingOpen(false)}
          onApply={(factors) => {
            if (pendingVeData) {
              setExtractedData({
                ...pendingVeData,
                costingFactors: factors
              });
              setPendingVeData(null);
              setShowLanding(false); // Ensure we leave landing if triggered from there
            }
            setIsCostingOpen(false);
          }}
        />

        <ProgressModal
          isOpen={uploading}
          progress={progress}
          stage={stage}
          stageDetail={stageDetail}
          planPreviewUrl={planPreviewUrl}
          planPreviewType={planPreviewType}
          planPreviewName={planPreviewName}
        />

        {scannerModalNode}
      </div>
    );
  }

  // Landing Page
  return (
    <div className={styles.landingPage}>
      {/* Sticky Glassmorphic Top Navbar */}
      <header className={styles.landingNavbar}>
        <div className={styles.landingNavInner}>
          <div className={styles.landingNavLeft}>
            <button className={styles.hamburgerBtn} onClick={onOpenSettings} title="Settings">
              <span className={styles.hamburgerLine}></span>
              <span className={styles.hamburgerLine}></span>
              <span className={styles.hamburgerLine}></span>
            </button>
            <div className={styles.landingNavBrand} onClick={() => window.location.reload()} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && window.location.reload()}>
              {(theme === 'dark' && logoWhite) || logoOriginal ? (
                <img
                  src={theme === 'dark' && logoWhite ? logoWhite : logoOriginal}
                  alt={companyName || 'BOQ FLOW'}
                  className={styles.landingNavLogoImg}
                />
              ) : (
                <>
                  <img src="/geared_q.png" alt="BOQ Flow" className={styles.landingNavMark} onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                  <div className={styles.landingNavBrandText}>
                    <span className={styles.logoTextSmall}>{companyName || 'BOQ FLOW'}</span>
                    <span className={styles.landingNavBrandBadge}>AI ESTIMATION SUITE</span>
                  </div>
                </>
              )}
            </div>
            <span className={styles.projectNavDivider} aria-hidden="true" />
            {projectNavButton}
          </div>

          <div className={styles.landingNavRight}>
            {radarNavButton}
            <AuthControls className={styles.extensionDownloadBtn} />
            <button
              type="button"
              onClick={onOpenSettings}
              className={`${styles.extensionDownloadBtn} ${styles.desktopOnlyBrandBtn}`}
              title="Upload your company logo, set brand colors, and configure AI models"
            >
              <i className="ri-building-2-line" style={{ fontSize: '14px' }} />
              <span className={styles.navBtnLabel}>{logoOriginal || logoWhite ? 'Company Branding' : 'Add Company Logo'}</span>
            </button>
            <a
              href="/extension.zip"
              download="AutoBrowserBridge-Extension.zip"
              className={`${styles.extensionDownloadBtn} ${styles.desktopOnlyExt}`}
              title="Download the Auto Browser Extension to enable silent Google Lens matching, Tender Board autofill, and portal automation"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              <span>Extension</span>
            </a>
            <AiModelSelector defaultGoogleModels={defaultGoogleModels} />
            <ThemeToggle />
          </div>
        </div>
      </header>

      <LandingShowcase
        theme={theme}
        logoWhite={logoWhite}
        logoOriginal={logoOriginal}
        companyName={companyName}
        boqInputRef={landingBoqInputRef}
        planInputRef={landingPlanInputRef}
        onBoqFiles={(files) => handleFileUpload(files)}
        onPlanFiles={(files) => {
          designBuild.rememberPlan(Array.from(files).find(isPdfFile));
          setCurrentPlanFiles(files);
          setUploadedPlanFile(files[0]);
          setIsPlanScopeOpen(true);
        }}
        onStartNew={handleStartNewBOQ}
        onOpenValueEngineer={() => setValueEngineeredOpen(true)}
        onOpenMultiBudget={() => setMultiBudgetOpen(true)}
        onOpenSettings={onOpenSettings}
        onOpenScanner={openScannerModal}
        onEstimateLead={handleEstimateLead}
        onScannerStats={(s) => s && setScannerStats(s)}
        brands={FEATURED_PARTNER_BRANDS}
        allBrands={allBrands}
        brandTotalCount={allBrands?.length || 0}
        getBrandLogo={getBrandLogo}
        getBrandLogoFallback={getBrandLogoFallback}
      />

      <MultiBudgetModal
        isOpen={isMultiBudgetOpen}
        onClose={() => setMultiBudgetOpen(false)}
        originalTables={mbTablesRef.current}
        onApplyFlow={handleMultiBudgetApply}
        seededItems={seededPlanItems}
        onUploadBoq={handleFileUpload}
        onUploadPlan={handlePlanUpload}
        planPreviewUrl={planPreviewUrl}
        planPreviewType={planPreviewType}
        planPreviewName={planPreviewName}
      />

      <PlanScopeModal
        isOpen={isPlanScopeOpen}
        onClose={() => {
          setIsPlanScopeOpen(false);
          setCurrentPlanFiles([]);
          setUploadedPlanFile(null);
          setPlanPreviewUrl(null);
          setPlanPreviewType(null);
          setPlanPreviewName(null);
        }}
        onSelect={handlePlanAnalyze}
      />

      <PdfModelModal
        isOpen={isPdfModalOpen}
        fileName={pendingPdfFile?.name}
        onClose={() => {
          setIsPdfModalOpen(false);
          setPendingPdfFile(null);
        }}
        onExtract={(model, pipeline, options) => {
          setIsPdfModalOpen(false);
          handleFileUpload(pendingPdfFiles || pendingPdfFile, model, pipeline, options);
          setPendingPdfFile(null);
          setPendingPdfFiles(null);
        }}
      />

      <ValueEngineeredModal
        isOpen={isValueEngineeredOpen}
        onClose={() => setValueEngineeredOpen(false)}
        originalTables={veTablesRef.current}
        allBrands={allBrands}
        seededItems={seededPlanItems}
        onUploadBoq={handleFileUpload}
        onUploadPlan={handlePlanUpload}
        planPreviewUrl={planPreviewUrl}
        planPreviewType={planPreviewType}
        planPreviewName={planPreviewName}
        onApply={(data) => {
          applyOfferToExtracted(data, 'value-engineering');
          setValueEngineeredOpen(false);
          setShowLanding(false);
        }}
      />

      <CostingModal
        isOpen={isCostingOpen}
        onClose={() => setIsCostingOpen(false)}
        onApply={(factors) => {
          if (pendingVeData) {
            setExtractedData({
              ...pendingVeData,
              costingFactors: factors
            });
            setPendingVeData(null);
            setShowLanding(false);
          }
          setIsCostingOpen(false);
        }}
      />

      <ProgressModal
        isOpen={uploading}
        progress={progress}
        stage={stage}
        stageDetail={stageDetail}
        planPreviewUrl={planPreviewUrl}
        planPreviewType={planPreviewType}
        planPreviewName={planPreviewName}
      />

  {
    isGlobalDragging && (
      <div className={styles.dragDropOverlay}>
        <div className={styles.dragDropIcon}></div>
        <h2 className={styles.dragDropTitle}>Drop BOQ Files Here</h2>
        <p className={styles.dragDropSub}>
          Drop one or multiple PDF / Excel BOQ documents to process and consolidate
        </p>
      </div>
    )
  }
      {scannerModalNode}
    </div >
  );
}

// Wrapper component that includes the setup modal
function AppWithSetup() {
  const { showSetupModal, setShowSetupModal, isLoading } = useCompanyProfile();

  if (isLoading) {
    return (
      <div className={styles.loadingScreen}>
        <div className={styles.loadingContent}>
          <h1 className={styles.loadingLogo}>BOQ FLOW</h1>
          <p className={styles.loadingText}>Loading...</p>
        </div>
      </div>
    );
  }

  return (
    <>
      <AppContent onOpenSettings={() => setShowSetupModal(true)} />
      {/* Mounted once, outside the page views, so the 3D model survives page changes. */}
      <DesignBuildDock />
      {/* Global portal-mounted Project Settings Drawer — accessible from navbar, modals, and BOQ views */}
      <ProjectSettingsPanel />
      {showSetupModal && (
        // Above the Design & Build modal too: its export suite opens the branding from there.
        <div style={{ position: 'relative', zIndex: 100010 }}>
          <CompanySettings
            isModal={true}
            onClose={() => setShowSetupModal(false)}
          />
        </div>
      )}
    </>
  );
}

// Main App component with all providers
// Note: CompanyProvider and ThemeProvider are supplied by main.jsx
function App() {
  return (
    <ScrapingProvider>
      <AppWithSetup />
    </ScrapingProvider>
  );
}

export default App;
