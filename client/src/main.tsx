import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/globals.css';
import './utils/appearance'; // applies text size, density and motion before the first paint
import App from './App';
import ErrorBoundary from './components/ui/ErrorBoundary';
import { installAutoHideScrollbars } from './utils/scrollbars';

installAutoHideScrollbars();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
);

// error reporting (docs/monitoring.md): only in builds with a DSN, loaded after the first paint
const sentryDsn = import.meta.env.VITE_SENTRY_DSN;
if (sentryDsn) void import('./services/errorReporting').then((m) => m.startErrorReporting(sentryDsn));
