/**
 * The Legacy dedication textarea saves on blur and on unmount, not per keystroke.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
    getUserProfile: vi.fn(),
    getLegacyDedicationAudio: vi.fn(),
    saveLegacyDedicationAudio: vi.fn(),
    saveUserProfile: vi.fn(),
    pushMessage: vi.fn(),
}));

vi.mock('../../services/dbService', () => ({
    getUserProfile: mocks.getUserProfile,
    getLegacyDedicationAudio: mocks.getLegacyDedicationAudio,
    saveLegacyDedicationAudio: mocks.saveLegacyDedicationAudio,
    saveUserProfile: mocks.saveUserProfile,
}));
vi.mock('../../services/firebaseConfig', () => ({ auth: { currentUser: { uid: 'u1' } } }));
vi.mock('../../services/exportService', () => ({ generateLegacyArchive: vi.fn() }));
vi.mock('../../components/StatusIndicator', () => ({
    useStatus: () => ({ pushMessage: mocks.pushMessage }),
}));

import ConfigSection from '../../components/legacy/ConfigSection';

const renderSection = () =>
    render(<ConfigSection entries={[]} voiceSettings={{ authorName: 'Ada Lovelace' } as any} />);

const findBox = async () => (await screen.findByDisplayValue('For you')) as HTMLTextAreaElement;

beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mocks.saveUserProfile.mockResolvedValue(undefined);
    mocks.getLegacyDedicationAudio.mockResolvedValue(null);
    mocks.getUserProfile.mockResolvedValue({
        legacyConfig: { recipients: [], dedicationMessage: 'For you' },
    });
});

describe('ConfigSection dedication saving', () => {
    it('does not save while typing, then saves once on blur with the full value', async () => {
        renderSection();
        const box = await findBox();

        for (const v of ['For you,', 'For you, Sam', 'For you, Sam.']) {
            fireEvent.change(box, { target: { value: v } });
        }
        expect(box.value).toBe('For you, Sam.');
        expect(mocks.saveUserProfile).not.toHaveBeenCalled();

        fireEvent.blur(box);
        expect(mocks.saveUserProfile).toHaveBeenCalledTimes(1);
        expect(mocks.saveUserProfile).toHaveBeenCalledWith({
            legacyConfig: { recipients: [], dedicationMessage: 'For you, Sam.' },
        });

        // Nothing changed since that save, so a second blur saves nothing more.
        fireEvent.blur(box);
        expect(mocks.saveUserProfile).toHaveBeenCalledTimes(1);
    });

    it('saves nothing on blur when the text was not changed', async () => {
        renderSection();
        const box = await findBox();
        fireEvent.blur(box);
        expect(mocks.saveUserProfile).not.toHaveBeenCalled();
    });

    it('saves an unsaved change once when unmounted', async () => {
        const { unmount } = renderSection();
        const box = await findBox();
        fireEvent.change(box, { target: { value: 'Changed' } });
        expect(mocks.saveUserProfile).not.toHaveBeenCalled();

        unmount();
        expect(mocks.saveUserProfile).toHaveBeenCalledTimes(1);
        expect(mocks.saveUserProfile).toHaveBeenCalledWith({
            legacyConfig: { recipients: [], dedicationMessage: 'Changed' },
        });
    });

    it('does not save again on unmount after the blur already saved it', async () => {
        const { unmount } = renderSection();
        const box = await findBox();
        fireEvent.change(box, { target: { value: 'Changed' } });
        fireEvent.blur(box);
        unmount();
        expect(mocks.saveUserProfile).toHaveBeenCalledTimes(1);
    });

    it('shows the same error message when the save fails', async () => {
        mocks.saveUserProfile.mockRejectedValue(new Error('offline'));
        renderSection();
        const box = await findBox();
        fireEvent.change(box, { target: { value: 'Changed' } });
        fireEvent.blur(box);
        await vi.waitFor(() =>
            expect(mocks.pushMessage).toHaveBeenCalledWith(
                'error',
                "Couldn't save your Legacy settings to your account. Check your connection and try again."
            )
        );
    });
});
