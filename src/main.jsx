import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { installAuthFetch } from './auth/authSession';

import { ThemeProvider } from './context/ThemeContext';
import { ProjectProvider } from './context/ProjectContext';
import { CompanyProvider } from './context/CompanyContext';

// every request to this app's API carries the signed-in user's token (server/authGuard.js)
installAuthFetch();

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ThemeProvider>
      <CompanyProvider>
        <ProjectProvider>
          <App />
        </ProjectProvider>
      </CompanyProvider>
    </ThemeProvider>
  </StrictMode>,
);
