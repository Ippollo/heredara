// components/viewState.ts
// The app's views and how a history state or URL value maps onto one.

export const VIEWS = ['home', 'journal', 'insights', 'mentor'] as const;

/** 'home' is the Record screen. */
export type ViewState = (typeof VIEWS)[number];

/**
 * Reads a view from history state. Anything unknown, including views that no longer
 * exist (an old `/biographer` or `/legacy` history entry), lands on the Record screen.
 */
export const toViewState = (value: unknown): ViewState =>
    (VIEWS as readonly unknown[]).includes(value) ? (value as ViewState) : 'home';

/**
 * The view for a URL path ('/journal' is the Journal). The root, an unknown path or a
 * removed view (an old `/biographer` link) lands on the Record screen.
 */
export const viewFromPath = (pathname: string): ViewState =>
    toViewState(pathname.replace(/^\/+|\/+$/g, ''));
