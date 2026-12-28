import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { GlobalErrorBoundary } from '../../components/GlobalErrorBoundary';
import { page } from '../../services/loadView';

let failure: Error | null = null;
const View = () => {
    if (failure) throw failure;
    return <p>The view</p>;
};

describe('GlobalErrorBoundary', () => {
    beforeEach(() => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(page, 'reload').mockImplementation(() => {});
    });
    afterEach(() => vi.restoreAllMocks());

    it('offers a refresh when a build file could not be loaded', () => {
        failure = new TypeError('Failed to fetch dynamically imported module: https://x/a.js');
        render(
            <GlobalErrorBoundary>
                <View />
            </GlobalErrorBoundary>
        );
        expect(screen.getByRole('heading', { name: "This Page Didn't Load" })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Try Again' })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
        expect(page.reload).toHaveBeenCalledTimes(1);
    });

    it('tries again in place after any other error', () => {
        failure = new Error('a bug');
        render(
            <GlobalErrorBoundary>
                <View />
            </GlobalErrorBoundary>
        );
        expect(screen.getByRole('heading', { name: 'Something Went Wrong' })).toBeInTheDocument();
        failure = null;
        fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
        expect(screen.getByText('The view')).toBeInTheDocument();
        expect(page.reload).not.toHaveBeenCalled();
    });
});
