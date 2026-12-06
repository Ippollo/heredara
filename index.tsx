import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';

// Initialize error logging FIRST (before any other code runs)
import { initLogging } from './services/loggingService';
initLogging();

import { AuthProvider } from './contexts/AuthContext';
import { JournalProvider } from './contexts/JournalContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { GlobalErrorBoundary } from './components/GlobalErrorBoundary';
import { StatusProvider } from './components/StatusIndicator';
import { registerServiceWorker } from './services/registerServiceWorker';

registerServiceWorker();

const rootElement = document.getElementById('root');
if (!rootElement) {
    throw new Error('Could not find root element to mount to');
}

const root = ReactDOM.createRoot(rootElement);
root.render(
    <React.StrictMode>
        <GlobalErrorBoundary>
            <ThemeProvider>
                <StatusProvider>
                    <AuthProvider>
                        <JournalProvider>
                            <App />
                        </JournalProvider>
                    </AuthProvider>
                </StatusProvider>
            </ThemeProvider>
        </GlobalErrorBoundary>
    </React.StrictMode>
);
