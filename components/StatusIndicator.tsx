/**
 * StatusIndicator - Visual feedback for background sync/error states.
 *
 * Displays a subtle toast or indicator when background operations fail.
 */

import React, { useState, useEffect, createContext, useContext, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Wifi, WifiOff, Check, X, AlertCircle, Loader2 } from 'lucide-react';
import { onStatusNotice } from '../services/statusNotice';

// --- Context for Global Status ---

type SyncStatus = 'idle' | 'syncing' | 'success' | 'error' | 'offline';

interface StatusMessage {
    id: string;
    type: SyncStatus;
    message: string;
    autoDismiss?: boolean;
}

interface StatusContextType {
    status: SyncStatus;
    messages: StatusMessage[];
    setStatus: (status: SyncStatus, message?: string) => void;
    pushMessage: (type: SyncStatus, message: string, autoDismiss?: boolean) => void;
    dismissMessage: (id: string) => void;
}

const StatusContext = createContext<StatusContextType | null>(null);

export const useStatus = () => {
    const ctx = useContext(StatusContext);
    if (!ctx) {
        // Return a no-op if used outside provider (for safety)
        return {
            status: 'idle' as SyncStatus,
            messages: [],
            setStatus: () => {},
            pushMessage: () => {},
            dismissMessage: () => {},
        };
    }
    return ctx;
};

// --- Provider ---

export const StatusProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [status, setStatusState] = useState<SyncStatus>('idle');
    const [messages, setMessages] = useState<StatusMessage[]>([]);

    // Online/Offline detection
    useEffect(() => {
        const handleOnline = () => setStatusState('idle');
        const handleOffline = () => setStatusState('offline');

        window.addEventListener('online', handleOnline);
        window.addEventListener('offline', handleOffline);

        // Initial check
        if (!navigator.onLine) setStatusState('offline');

        return () => {
            window.removeEventListener('online', handleOnline);
            window.removeEventListener('offline', handleOffline);
        };
    }, []);

    const dismissMessage = useCallback((id: string) => {
        setMessages((prev) => prev.filter((m) => m.id !== id));
    }, []);

    const pushMessage = useCallback(
        (type: SyncStatus, message: string, autoDismiss = true) => {
            const id = `${Date.now()}-${Math.random()}`;
            setMessages((prev) => [...prev, { id, type, message, autoDismiss }]);

            if (autoDismiss) {
                setTimeout(() => dismissMessage(id), 4000);
            }
        },
        [dismissMessage]
    );

    const setStatus = useCallback(
        (newStatus: SyncStatus, message?: string) => {
            setStatusState(newStatus);
            if (message) {
                pushMessage(newStatus, message, newStatus === 'success');
            }
        },
        [pushMessage]
    );

    // Lets services (e.g. the sign-out flow) show a toast without a hook.
    useEffect(() => onStatusNotice((type, message) => pushMessage(type, message)), [pushMessage]);

    return (
        <StatusContext.Provider
            value={{ status, messages, setStatus, pushMessage, dismissMessage }}
        >
            {children}
            <StatusToast messages={messages} onDismiss={dismissMessage} globalStatus={status} />
        </StatusContext.Provider>
    );
};

// --- Toast Component ---

interface StatusToastProps {
    messages: StatusMessage[];
    onDismiss: (id: string) => void;
    globalStatus: SyncStatus;
}

const StatusToast: React.FC<StatusToastProps> = ({ messages, onDismiss, globalStatus }) => {
    const getIcon = (type: SyncStatus) => {
        switch (type) {
            case 'syncing':
                return <Loader2 className="w-4 h-4 animate-spin" />;
            case 'success':
                return <Check className="w-4 h-4" />;
            case 'error':
                return <AlertCircle className="w-4 h-4" />;
            case 'offline':
                return <WifiOff className="w-4 h-4" />;
            default:
                return <Wifi className="w-4 h-4" />;
        }
    };

    const getColor = (type: SyncStatus) => {
        switch (type) {
            case 'syncing':
                return 'bg-blue-500';
            case 'success':
                return 'bg-green-500';
            case 'error':
                return 'bg-red-500';
            case 'offline':
                return 'bg-yellow-500';
            default:
                return 'bg-brand-500';
        }
    };

    // Above every overlay (Settings is z-70, ConfirmDialog z-100), so a message raised
    // from inside Settings or a dialog is not hidden behind it. The container ignores
    // pointer events, so it never blocks what is underneath.
    return (
        <div className="fixed bottom-20 md:bottom-6 right-4 z-110 flex flex-col gap-2 pointer-events-none">
            {/* Global Offline Indicator */}
            <AnimatePresence>
                {globalStatus === 'offline' && (
                    <motion.div
                        initial={{ opacity: 0, y: 20, scale: 0.9 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 20, scale: 0.9 }}
                        className="pointer-events-auto flex items-center gap-2 bg-yellow-100 text-yellow-800 px-4 py-2.5 rounded-xl shadow-lg border border-yellow-200"
                    >
                        <WifiOff className="w-4 h-4" />
                        <span className="text-sm font-medium">You're offline</span>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* Message Toasts */}
            <AnimatePresence>
                {messages.map((msg) => (
                    <motion.div
                        key={msg.id}
                        role={msg.type === 'error' ? 'alert' : 'status'}
                        initial={{ opacity: 0, y: 20, scale: 0.9 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 20, scale: 0.9, transition: { duration: 0.15 } }}
                        className="pointer-events-auto flex items-center gap-2 bg-white px-4 py-2.5 rounded-xl shadow-lg border border-brand-100"
                    >
                        <div className={`p-1 rounded-full text-white ${getColor(msg.type)}`}>
                            {getIcon(msg.type)}
                        </div>
                        <span className="text-sm font-medium text-brand-700">{msg.message}</span>
                        <button
                            aria-label="Dismiss message"
                            onClick={() => onDismiss(msg.id)}
                            className="ml-2 text-brand-600 hover:text-brand-800"
                        >
                            <X className="w-4 h-4" />
                        </button>
                    </motion.div>
                ))}
            </AnimatePresence>
        </div>
    );
};

export default StatusProvider;
