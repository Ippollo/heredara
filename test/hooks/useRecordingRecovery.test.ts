import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useRecordingRecovery } from '../../hooks/useRecordingRecovery';
import { entryExists } from '../../services/dbService';
import { useRecordingLeaveGuard } from '../../hooks/useRecordingLeaveGuard';
import {
    appendSessionChunk,
    beginSession,
    createMemoryBackend,
    handleAudioSaved,
    markSessionAbandoned,
    setRecordingSessionBackend,
    type RecordingSessionBackend,
} from '../../services/recordingSessionStore';
import {
    setActiveRecordingControls,
    clearActiveRecordingControls,
    type RecordingControls,
} from '../../services/recordingGuard';

vi.mock('../../services/dbService', () => ({ entryExists: vi.fn() }));

async function leftOver(id: string, uid: string, durationMs = 65000) {
    await beginSession({ id, uid, mimeType: 'audio/webm', startedAt: 1700000000000 });
    await appendSessionChunk(id, 0, new Blob(['part1']), durationMs / 2);
    await appendSessionChunk(id, 1, new Blob(['part2']), durationMs);
    markSessionAbandoned(id);
}

describe('useRecordingRecovery', () => {
    let backend: RecordingSessionBackend;

    beforeEach(() => {
        vi.mocked(entryExists).mockReset();
        backend = createMemoryBackend();
        setRecordingSessionBackend(backend);
    });

    afterEach(() => {
        setRecordingSessionBackend(undefined);
        vi.restoreAllMocks();
    });

    it("offers only the signed-in user's unfinished recording", async () => {
        await leftOver('mine', 'user-a');
        await leftOver('theirs', 'user-b');

        const { result, rerender } = renderHook(({ uid }) => useRecordingRecovery(uid, vi.fn()), {
            initialProps: { uid: 'user-a' as string | null },
        });
        await waitFor(() => expect(result.current.session?.id).toBe('mine'));

        rerender({ uid: 'user-b' });
        await waitFor(() => expect(result.current.session?.id).toBe('theirs'));

        rerender({ uid: null });
        await waitFor(() => expect(result.current.session).toBeNull());
    });

    it('saves through the pipeline with the reassembled blob and tracked duration', async () => {
        await leftOver('s1', 'user-a', 65000);
        const onSave = vi.fn().mockResolvedValue(undefined);
        const { result } = renderHook(() => useRecordingRecovery('user-a', onSave));
        await waitFor(() => expect(result.current.session).not.toBeNull());

        await act(async () => {
            await result.current.save();
        });

        expect(onSave).toHaveBeenCalledTimes(1);
        const [blob, duration] = onSave.mock.calls[0];
        expect(new TextDecoder().decode(await (blob as Blob).arrayBuffer())).toBe('part1part2');
        expect((blob as Blob).type).toBe('audio/webm');
        expect(duration).toBe(65);
        expect(result.current.session).toBeNull();

        // Still stored until the entry is saved...
        expect(await backend.getSession('s1')).not.toBeNull();
        // ...then cleared by dbService's success signal.
        handleAudioSaved(blob as Blob);
        await waitFor(async () => expect(await backend.getSession('s1')).toBeNull());
    });

    it('passes the session prompt to onSave, and undefined when it has none', async () => {
        await leftOver('with', 'user-a');
        await backend.updateSession('with', { promptText: 'What did you learn?' });
        const onSave = vi.fn().mockResolvedValue(undefined);
        const first = renderHook(() => useRecordingRecovery('user-a', onSave));
        await waitFor(() => expect(first.result.current.session?.id).toBe('with'));
        await act(async () => {
            await first.result.current.save();
        });
        expect(onSave.mock.calls[0][2]).toBe('What did you learn?');
        first.unmount();

        await backend.deleteSession('with');
        await leftOver('without', 'user-a');
        const onSave2 = vi.fn().mockResolvedValue(undefined);
        const second = renderHook(() => useRecordingRecovery('user-a', onSave2));
        await waitFor(() => expect(second.result.current.session?.id).toBe('without'));
        await act(async () => {
            await second.result.current.save();
        });
        expect(onSave2.mock.calls[0][2]).toBeUndefined();
    });

    it('keeps the recording when the save fails', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        await leftOver('s1', 'user-a');
        const onSave = vi.fn().mockRejectedValue(new Error('offline'));
        const { result } = renderHook(() => useRecordingRecovery('user-a', onSave));
        await waitFor(() => expect(result.current.session).not.toBeNull());

        await act(async () => {
            await result.current.save();
        });

        expect(await backend.getSession('s1')).not.toBeNull();
        // A fresh page load offers it again.
        setRecordingSessionBackend(backend);
        const next = renderHook(() => useRecordingRecovery('user-a', vi.fn()));
        await waitFor(() => expect(next.result.current.session?.id).toBe('s1'));
    });

    it('discard deletes the recording', async () => {
        await leftOver('s1', 'user-a');
        const { result } = renderHook(() => useRecordingRecovery('user-a', vi.fn()));
        await waitFor(() => expect(result.current.session).not.toBeNull());

        await act(async () => {
            await result.current.discard();
        });
        expect(result.current.session).toBeNull();
        expect(await backend.getSession('s1')).toBeNull();
    });

    describe('a session that knows its entry id', () => {
        const withEntryId = async (id: string, entryId?: string) => {
            await leftOver(id, 'user-a');
            if (entryId) await backend.updateSession(id, { entryId });
        };

        it('is skipped and deleted when the entry already exists', async () => {
            await withEntryId('synced', 'entry-1');
            vi.mocked(entryExists).mockResolvedValue(true);

            const { result } = renderHook(() => useRecordingRecovery('user-a', vi.fn()));
            await waitFor(async () => expect(await backend.getSession('synced')).toBeNull());

            expect(entryExists).toHaveBeenCalledWith('user-a', 'entry-1');
            expect(result.current.session).toBeNull();
        });

        it('is offered when the entry does not exist', async () => {
            await withEntryId('unsynced', 'entry-1');
            vi.mocked(entryExists).mockResolvedValue(false);

            const { result } = renderHook(() => useRecordingRecovery('user-a', vi.fn()));
            await waitFor(() => expect(result.current.session?.id).toBe('unsynced'));
            expect(await backend.getSession('unsynced')).not.toBeNull();
        });

        it('is still offered, and kept, when the check throws', async () => {
            vi.spyOn(console, 'warn').mockImplementation(() => {});
            await withEntryId('offline', 'entry-1');
            vi.mocked(entryExists).mockRejectedValue(new Error('client is offline'));

            const { result } = renderHook(() => useRecordingRecovery('user-a', vi.fn()));
            await waitFor(() => expect(result.current.session?.id).toBe('offline'));
            expect(await backend.getSession('offline')).not.toBeNull();
        });

        it('lets an older session after a synced one be offered', async () => {
            await leftOver('old', 'user-a');
            await backend.updateSession('old', { startedAt: 1 });
            await withEntryId('newer-synced', 'entry-1');
            vi.mocked(entryExists).mockResolvedValue(true);

            const { result } = renderHook(() => useRecordingRecovery('user-a', vi.fn()));
            await waitFor(() => expect(result.current.session?.id).toBe('old'));
            expect(await backend.getSession('newer-synced')).toBeNull();
        });
    });

    it('offers an old session without an entry id, with no check', async () => {
        await leftOver('legacy', 'user-a');

        const { result } = renderHook(() => useRecordingRecovery('user-a', vi.fn()));
        await waitFor(() => expect(result.current.session?.id).toBe('legacy'));
        expect(entryExists).not.toHaveBeenCalled();
    });

    it('picks up a recording abandoned while the app is open', async () => {
        const { result } = renderHook(() => useRecordingRecovery('user-a', vi.fn()));
        await waitFor(() => expect(result.current.session).toBeNull());
        await act(async () => {
            await leftOver('later', 'user-a');
        });
        await waitFor(() => expect(result.current.session?.id).toBe('later'));
    });
});

describe('useRecordingLeaveGuard', () => {
    let controls: RecordingControls;

    beforeEach(() => {
        controls = { stopAndSave: vi.fn(), discard: vi.fn() };
    });

    afterEach(() => {
        clearActiveRecordingControls(controls);
        vi.restoreAllMocks();
    });

    const renderGuard = () => {
        const setView = vi.fn();
        const hook = renderHook(() => useRecordingLeaveGuard<string>('home', setView));
        return { setView, hook };
    };

    it('navigates straight away when nothing is recording', () => {
        const { setView, hook } = renderGuard();
        act(() => hook.result.current.guardedSetView('journal'));
        expect(setView).toHaveBeenCalledWith('journal');
        expect(hook.result.current.leaveDialog).toBeNull();
    });

    it('holds navigation while recording; Keep recording stays put', () => {
        setActiveRecordingControls(controls);
        const { setView, hook } = renderGuard();
        act(() => hook.result.current.guardedSetView('journal'));
        expect(setView).not.toHaveBeenCalled();
        expect(hook.result.current.leaveDialog?.canSave).toBe(true);

        act(() => hook.result.current.leaveDialog!.keepRecording());
        expect(hook.result.current.leaveDialog).toBeNull();
        expect(setView).not.toHaveBeenCalled();
        expect(controls.stopAndSave).not.toHaveBeenCalled();
        expect(controls.discard).not.toHaveBeenCalled();
    });

    it('Discard throws the recording away and then navigates', () => {
        setActiveRecordingControls(controls);
        const { setView, hook } = renderGuard();
        act(() => hook.result.current.guardedSetView('mentor'));
        act(() => hook.result.current.leaveDialog!.discard());
        expect(controls.discard).toHaveBeenCalled();
        expect(setView).toHaveBeenCalledWith('mentor');
    });

    it('Stop and save hands over to the normal save pipeline', () => {
        setActiveRecordingControls(controls);
        const { setView, hook } = renderGuard();
        act(() => hook.result.current.guardedSetView('mentor'));
        act(() => hook.result.current.leaveDialog!.stopAndSave());
        expect(controls.stopAndSave).toHaveBeenCalled();
        // The pipeline itself moves to the Journal.
        expect(setView).not.toHaveBeenCalled();
        expect(hook.result.current.leaveDialog).toBeNull();
    });

    it('guards other actions such as opening Settings', () => {
        setActiveRecordingControls(controls);
        const { hook } = renderGuard();
        const openSettings = vi.fn();
        act(() => hook.result.current.requestLeave(openSettings));
        expect(openSettings).not.toHaveBeenCalled();
        act(() => hook.result.current.leaveDialog!.discard());
        expect(openSettings).toHaveBeenCalled();
    });

    it('restores the history entry on Back while recording, and asks', () => {
        setActiveRecordingControls(controls);
        const pushState = vi.spyOn(window.history, 'pushState');
        const { setView, hook } = renderGuard();

        let held = false;
        act(() => {
            held = hook.result.current.interceptHistoryNavigation('journal');
        });
        expect(held).toBe(true);
        expect(pushState).toHaveBeenCalledWith({ view: 'home' }, '', '/');
        expect(setView).not.toHaveBeenCalled();
        expect(hook.result.current.leaveDialog).not.toBeNull();
    });

    it('lets Back through when nothing is recording', () => {
        const pushState = vi.spyOn(window.history, 'pushState');
        const { hook } = renderGuard();
        expect(hook.result.current.interceptHistoryNavigation('journal')).toBe(false);
        expect(pushState).not.toHaveBeenCalled();
    });
});
