// components/AppLayout.tsx
// Extracted from App.tsx to handle the responsive navigation shell

import React from 'react';
import { Sidebar } from './Sidebar';
import { MobileHeader, MobileFooter } from './MobileNavigation';
import type { ViewState } from './viewState';

interface AppLayoutProps {
    view: ViewState;
    setView: (view: ViewState) => void;
    onOpenSettings: () => void;
    onLock: () => void;
    hasSecurity: boolean;
    children: React.ReactNode;
}

export function AppLayout({
    view,
    setView,
    onOpenSettings,
    onLock,
    hasSecurity,
    children,
}: AppLayoutProps) {
    return (
        <div className="flex h-screen bg-brand-50/30 text-brand-900 font-sans overflow-hidden">
            <Sidebar
                view={view}
                setView={setView}
                onOpenSettings={onOpenSettings}
                onLock={onLock}
                hasSecurity={hasSecurity}
            />

            <MobileHeader
                setView={setView}
                hasSecurity={hasSecurity}
                onLock={onLock}
                onOpenSettings={onOpenSettings}
            />

            <main className="flex-1 flex flex-col h-full overflow-hidden relative pt-16 md:pt-0 bg-brand-50/30">
                <div className="flex-1 flex flex-col h-full overflow-hidden relative transition-all duration-500">
                    {children}
                </div>
            </main>

            <MobileFooter view={view} setView={setView} onOpenSettings={onOpenSettings} />
        </div>
    );
}
