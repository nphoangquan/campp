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
