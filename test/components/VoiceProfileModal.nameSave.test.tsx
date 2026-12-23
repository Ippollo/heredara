/**
 * The name inputs save on blur and on unmount, not per keystroke.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('../../services/dbService', () => ({
    getProfilePhoto: vi.fn().mockResolvedValue(null),
    replaceProfilePhoto: vi.fn(),
    removeProfilePhoto: vi.fn(),
    getUserProfile: vi.fn().mockResolvedValue(null),
}));
vi.mock('../../components/StatusIndicator', () => ({
    useStatus: () => ({ pushMessage: vi.fn() }),
}));
vi.mock('../../components/voice-profile', () => ({ WritingVoiceWizard: (): null => null }));

import VoiceProfileModal from '../../components/VoiceProfileModal';

const settings = { authorName: 'Ada Lovelace', firstName: 'Ada', lastName: 'Lovelace' } as any;
const onUpdate = vi.fn();

const renderModal = () =>
    render(<VoiceProfileModal settings={settings} onUpdateSettings={onUpdate} entries={[]} />);

beforeEach(() => {
    vi.clearAllMocks();
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
});

describe('VoiceProfileModal name saving', () => {
    it('does not save while typing, then saves once on blur with the full value', async () => {
        renderModal();
        const first = (await screen.findByPlaceholderText('First Name')) as HTMLInputElement;
        for (const v of ['Adaa', 'Adab', 'Augusta']) {
            fireEvent.change(first, { target: { value: v } });
        }
        expect(first.value).toBe('Augusta');
        expect(onUpdate).not.toHaveBeenCalled();

        fireEvent.blur(first);
        expect(onUpdate).toHaveBeenCalledTimes(1);
        expect(onUpdate).toHaveBeenCalledWith({
            ...settings,
            firstName: 'Augusta',
            lastName: 'Lovelace',
            authorName: 'Augusta Lovelace',
        });

        fireEvent.blur(first);
        expect(onUpdate).toHaveBeenCalledTimes(1);
    });

    it('shows a name that only the tour saved, and adding a last name keeps it', async () => {
        render(
            <VoiceProfileModal
                settings={{ authorName: 'Ada' }}
                onUpdateSettings={onUpdate}
                entries={[]}
            />
        );
        expect(await screen.findByPlaceholderText('First Name')).toHaveValue('Ada');
        const last = screen.getByPlaceholderText('Last Name');
        fireEvent.change(last, { target: { value: 'Lovelace' } });
        fireEvent.blur(last);
        expect(onUpdate).toHaveBeenCalledWith({
            firstName: 'Ada',
            lastName: 'Lovelace',
            authorName: 'Ada Lovelace',
        });
    });

    it('saves nothing on blur when the value is unchanged', async () => {
        renderModal();
        const last = await screen.findByPlaceholderText('Last Name');
        fireEvent.blur(last);
        expect(onUpdate).not.toHaveBeenCalled();
    });

    it('saves an unsaved change once when unmounted without a blur', async () => {
        const { unmount } = renderModal();
        const last = await screen.findByPlaceholderText('Last Name');
        fireEvent.change(last, { target: { value: 'King' } });
        expect(onUpdate).not.toHaveBeenCalled();

        unmount();
        expect(onUpdate).toHaveBeenCalledTimes(1);
        expect(onUpdate).toHaveBeenCalledWith({
            ...settings,
            firstName: 'Ada',
            lastName: 'King',
            authorName: 'Ada King',
        });
    });

    it('does not save again on unmount after a blur already saved it', async () => {
        const { unmount } = renderModal();
        const last = await screen.findByPlaceholderText('Last Name');
        fireEvent.change(last, { target: { value: 'King' } });
        fireEvent.blur(last);
        unmount();
        expect(onUpdate).toHaveBeenCalledTimes(1);
    });
});
