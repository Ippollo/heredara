import React, {
    createContext,
    useContext,
    useState,
    useEffect,
    useCallback,
    useMemo,
    useRef,
} from 'react';
import { useAuth } from './AuthContext';
import { JournalEntry, UserVoiceSettings, BiographerResponse, LifeThemes } from '../types';
import { profileToLifeThemes } from '../services/utils/lifeThemes';
import {
    getAllEntries,
    saveEntry,
    getCoreProfile,
    getUserProfile,
    saveUserProfile,
} from '../services/dbService';
import { fetchRemoteConfig } from '../services/firebaseConfig';
import { useStatus } from '../components/StatusIndicator';
import { logWarning } from '../services/loggingService';
import { normalizeVoiceSettings } from '../services/voiceSettings';
import { useTimeBasedCache } from '../hooks/useTimeBasedCache';
import { useEntryBacklog, type EntryBacklog } from '../hooks/useEntryBacklog';
import {
    processNewEntry as processNewEntryService,
    toFailedEntry,
    clearPendingResults,
} from '../services/entryProcessor';

interface JournalContextType {
    // Entries
    entries: JournalEntry[];
    isProcessing: boolean;
    processingEntry: JournalEntry | undefined;
    totalRecordingSeconds: number;
    /** Loads the journal. Never throws: a failure sets entriesLoadFailed. */
    loadEntries: () => Promise<void>;
    /** The last load failed. The entries list is then not the whole journal. */
    entriesLoadFailed: boolean;
    /** The journal has loaded at least once since sign-in, so an empty list means no entries. */
    entriesLoaded: boolean;
    processNewEntry: (
        input: Blob | string,
        duration: number,
        promptText?: string,
        onCreated?: (id: string) => void
    ) => Promise<string>;
    deleteEntryState: (id: string) => void;
    updateEntryState: (entry: JournalEntry, options?: { alreadySaved?: boolean }) => Promise<void>;
    addEntryState: (entry: JournalEntry) => Promise<void>;
    /** Saved entries still waiting for their AI step, and the run that processes them. */
    entryBacklog: EntryBacklog;
    clearEntries: () => void;

    // Settings
    selectedInputId: string;
    setSelectedInputId: (id: string) => void;
    voiceSettings: UserVoiceSettings;
    updateVoiceSettings: (settings: UserVoiceSettings) => Promise<void>;
    clearUserSettings: () => void;

    // Caches & UI State
    biographerCache: BiographerResponse | null;
    setBiographerCache: (response: BiographerResponse | null) => void;
    galleryImageCache: Map<string, string> | null;
    setGalleryImageCache: (cache: Map<string, string> | null) => void;
    lifeThemesCache: LifeThemes | null;
    setLifeThemesCache: (themes: LifeThemes | null) => void;
    /** Re-reads the stored core profile (no AI call); the server rebuilds it in the background. */
    reloadCoreProfile: () => Promise<void>;

    // Onboarding
    showOnboarding: boolean;
    setShowOnboarding: (show: boolean) => void;
    completeOnboarding: () => Promise<void>;
}

const DEFAULT_VOICE_SETTINGS: UserVoiceSettings = {
    authorName: '',
};

const JournalContext = createContext<JournalContextType | undefined>(undefined);

export const useJournal = () => {
    const context = useContext(JournalContext);
    if (!context) {
        throw new Error('useJournal must be used within a JournalProvider');
    }
    return context;
};

export const JournalProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const { user } = useAuth();
    const { pushMessage } = useStatus();

    // 1. Entries State
    const [entries, setEntries] = useState<JournalEntry[]>([]);
    const [entriesLoadFailed, setEntriesLoadFailed] = useState(false);
    const [entriesLoaded, setEntriesLoaded] = useState(false);
    const [isProcessing, setIsProcessing] = useState(false);

    // 2. Settings State
    const [selectedInputId, setSelectedInputIdState] = useState('default');
    const [voiceSettings, setVoiceSettings] = useState<UserVoiceSettings>(DEFAULT_VOICE_SETTINGS);

    // 3. Caches
    const [biographerCache, setBiographerCache] = useTimeBasedCache<BiographerResponse>(
        'heredara_biographer_cache_v1',
        1440
    );
    const [galleryImageCache, setGalleryImageCache] = useState<Map<string, string> | null>(null);
    const [lifeThemesCache, setLifeThemesCache] = useState<LifeThemes | null>(null);
    const [showOnboarding, setShowOnboarding] = useState(false);

    // --- Load Data ---

    const loadEntries = useCallback(async () => {
        try {
            const loadedEntries = await getAllEntries();
            setEntriesLoadFailed(false);
            const now = Date.now();
            const recoveredEntries = await Promise.all(
                loadedEntries.map(async (entry) => {
                    if (entry.isProcessing && now - entry.createdAt > 5 * 60 * 1000) {
                        // Stuck mid-processing: mark it failed so it shows Try again.
                        // Existing content is kept; only the placeholders are cleared.
                        const recovered = toFailedEntry(
                            entry,
                            'Processing was interrupted. Tap Try again.'
                        );
                        try {
                            await saveEntry(recovered);
                        } catch (e) {
                            // Not saved: it is marked failed here and recovered again on the
                            // next load. The user's Try again saves it.
                            logWarning('Could not save a recovered entry', {
                                message: e instanceof Error ? e.message : 'unknown',
                            });
                        }
                        return recovered;
                    }
                    return entry;
                })
            );
            setEntries(recoveredEntries);
            setEntriesLoaded(true);
        } catch (error) {
            // getAllEntries has already reported it. Keep any entries already shown.
            console.error('Failed to load entries', error);
            setEntriesLoadFailed(true);
        } finally {
            setIsProcessing(false);
        }
    }, []);

    // Session Caches & Remote Config
    useEffect(() => {
        fetchRemoteConfig().catch((err) => console.error('Remote Config fetch failed:', err));
    }, []);

    // Load Core Profile (at sign-in, and again when Insights opens)
    const reloadCoreProfile = useCallback(async () => {
        if (!user) return;
        try {
            const profile = await getCoreProfile();
            if (profile) setLifeThemesCache(profileToLifeThemes(profile));
        } catch (err) {
            console.warn('Core Profile fetch failed:', err);
        }
    }, [user]);

    useEffect(() => {
        reloadCoreProfile();
    }, [reloadCoreProfile]);

    // Onboarding & Settings sync
    useEffect(() => {
        const loadUserStates = async () => {
            if (!user) return;

            // The microphone picked on this device. An id saved by the old Settings picker is
            // dropped, not carried over: that microphone may be long gone.
            localStorage.removeItem(`vocal_journal_selected_input_${user.uid}`);
            setSelectedInputIdState(
                localStorage.getItem(`heredara_microphone_${user.uid}`) || 'default'
            );

            // Voice settings (Local)
            const savedVoice = localStorage.getItem(`vocal_journal_voice_settings_${user.uid}`);
            if (savedVoice) setVoiceSettings(normalizeVoiceSettings(JSON.parse(savedVoice)));

            // Onboarding state (Local)
            const localOnboarded = localStorage.getItem(
                `vocal_journal_onboarding_completed_${user.uid}`
            );
            if (!localOnboarded) setShowOnboarding(true);

            // Fetch Profile from Cloud
            try {
                const profile = await getUserProfile();
                if (profile) {
                    if (profile.voiceSettings) {
                        const cleaned = normalizeVoiceSettings(profile.voiceSettings);
                        setVoiceSettings(cleaned);
                        localStorage.setItem(
                            `vocal_journal_voice_settings_${user.uid}`,
                            JSON.stringify(cleaned)
                        );
                    }
                    if (profile.onboardingCompleted !== undefined) {
                        if (profile.onboardingCompleted) {
                            localStorage.setItem(
                                `vocal_journal_onboarding_completed_${user.uid}`,
                                'true'
                            );
                            setShowOnboarding(false);
                        } else {
                            setShowOnboarding(true);
                        }
                    }
                }
            } catch (e) {
                console.warn('Sync failed', e);
            }
        };
        loadUserStates();
    }, [user]);

    // --- Actions ---

    const processNewEntry = useCallback(
        async (
            input: Blob | string,
            duration: number,
            promptText?: string,
            onCreated?: (id: string) => void
        ) => {
            setIsProcessing(true);
            return processNewEntryService(
                input,
                duration,
                {
                    setEntries,
                    onProcessingComplete: () => setIsProcessing(false),
                },
                {
                    promptText,
                    onCreated,
                }
            );
        },
        []
    );

    // The Gallery keeps one image URL per entry for the session. When an entry changes or
    // goes, its URL is dropped (never kept: EntryCard revokes the old URL when it replaces
    // or removes an image). The Gallery loads just the missing entries on its next visit.
    const dropGalleryImage = useCallback(
        (id: string) =>
            setGalleryImageCache((prev) => {
                if (!prev?.has(id)) return prev;
                const next = new Map(prev);
                next.delete(id);
                return next;
            }),
        []
    );

    const deleteEntryState = useCallback(
        (id: string) => {
            setEntries((prev) => prev.filter((e) => e.id !== id));
            dropGalleryImage(id);
        },
        [dropGalleryImage]
    );

    // The list updates at once; if the save fails the previous entry is put back and the
    // error is thrown, so the caller can tell the user. With `alreadySaved` the caller
    // wrote the entry itself (a retry saves with backoff): only the list is updated.
    const entriesRef = useRef(entries);
    useEffect(() => {
        entriesRef.current = entries;
    }, [entries]);

    const updateEntryState = useCallback(
        async (updatedEntry: JournalEntry, options?: { alreadySaved?: boolean }) => {
            const previous = entriesRef.current.find((e) => e.id === updatedEntry.id);
            setEntries((prev) => prev.map((e) => (e.id === updatedEntry.id ? updatedEntry : e)));
            // Any update may have added, replaced or removed the image (the in-memory flags
            // are not reliable), so the Gallery reloads this one entry's image next time.
            dropGalleryImage(updatedEntry.id);
            if (options?.alreadySaved) return;

            try {
                await saveEntry(updatedEntry);
            } catch (e) {
                if (previous) {
                    setEntries((prev) => prev.map((x) => (x.id === previous.id ? previous : x)));
                }
                throw e;
            }
        },
        [dropGalleryImage]
    );

    const { backlog: entryBacklog, cancelBacklog } = useEntryBacklog(entries, updateEntryState);

    const addEntryState = useCallback(async (entry: JournalEntry) => {
        setEntries((prev) => [entry, ...prev]);
        try {
            await saveEntry(entry);
        } catch (e) {
            setEntries((prev) => prev.filter((x) => x.id !== entry.id));
            throw e;
        }
    }, []);

    // Saved locally first. If the account save fails the previous settings come back and
    // the user is told; this does not throw, because some callers cannot handle it.
    const voiceSettingsRef = useRef(voiceSettings);
    useEffect(() => {
        voiceSettingsRef.current = voiceSettings;
    }, [voiceSettings]);

    const updateVoiceSettings = useCallback(
        async (newSettings: UserVoiceSettings) => {
            const previous = voiceSettingsRef.current;
            const key = user ? `vocal_journal_voice_settings_${user.uid}` : null;
            setVoiceSettings(newSettings);
            if (key) localStorage.setItem(key, JSON.stringify(newSettings));
            try {
                await saveUserProfile({ voiceSettings: newSettings });
            } catch {
                setVoiceSettings(previous);
                if (key) localStorage.setItem(key, JSON.stringify(previous));
                pushMessage(
                    'error',
                    "Couldn't save your settings. Check your connection and try again."
                );
            }
        },
        [user, pushMessage]
    );

    // The tour stays closed locally even if the account save fails, so it does not
    // reappear; the user is told the account was not updated.
    const completeOnboarding = useCallback(async () => {
        if (user) localStorage.setItem(`vocal_journal_onboarding_completed_${user.uid}`, 'true');
        setShowOnboarding(false);
        try {
            await saveUserProfile({ onboardingCompleted: true });
        } catch {
            pushMessage(
                'error',
                "Couldn't save your progress to your account. It may show the tour again on another device."
            );
        }
    }, [user, pushMessage]);

    const clearEntries = useCallback(() => {
        setEntries([]);
        setEntriesLoaded(false);
        clearPendingResults();
        cancelBacklog();
    }, [cancelBacklog]);

    // Remembered per device: a microphone id means nothing on another one.
    const setSelectedInputId = useCallback(
        (id: string) => {
            setSelectedInputIdState(id);
            if (user) localStorage.setItem(`heredara_microphone_${user.uid}`, id);
        },
        [user]
    );

    const clearUserSettings = useCallback(() => {
        setVoiceSettings(DEFAULT_VOICE_SETTINGS);
        setSelectedInputIdState('default');
        if (user) {
            localStorage.removeItem(`vocal_journal_voice_settings_${user.uid}`);
            // Key of the removed processing settings; cleared for users who still have it.
            localStorage.removeItem(`heredara_processing_settings_${user.uid}`);
            localStorage.removeItem(`vocal_journal_selected_input_${user.uid}`);
            localStorage.removeItem(`vocal_journal_selected_output_${user.uid}`);
        }
    }, [user]);

    const totalRecordingSeconds = useMemo(() => {
        return entries.reduce((acc, curr) => acc + (curr.duration || 0), 0);
    }, [entries]);

    const processingEntry = useMemo(() => entries.find((e) => e.isProcessing), [entries]);

    const value = useMemo<JournalContextType>(
        () => ({
            entries,
            isProcessing,
            processingEntry,
            totalRecordingSeconds,
            loadEntries,
            entriesLoadFailed,
            entriesLoaded,
            processNewEntry,
            deleteEntryState,
            updateEntryState,
            addEntryState,
            entryBacklog,
            clearEntries,
            selectedInputId,
            setSelectedInputId,
            voiceSettings,
            updateVoiceSettings,
            clearUserSettings,
            biographerCache,
            setBiographerCache,
            galleryImageCache,
            setGalleryImageCache,
            lifeThemesCache,
            setLifeThemesCache,
            reloadCoreProfile,
            showOnboarding,
            setShowOnboarding,
            completeOnboarding,
        }),
        [
            entries,
            isProcessing,
            processingEntry,
            totalRecordingSeconds,
            loadEntries,
            entriesLoadFailed,
            entriesLoaded,
            processNewEntry,
            deleteEntryState,
            updateEntryState,
            addEntryState,
            entryBacklog,
            clearEntries,
            selectedInputId,
            setSelectedInputId,
            voiceSettings,
            updateVoiceSettings,
            clearUserSettings,
            biographerCache,
            setBiographerCache,
            galleryImageCache,
            setGalleryImageCache,
            lifeThemesCache,
            setLifeThemesCache,
            reloadCoreProfile,
            showOnboarding,
            setShowOnboarding,
            completeOnboarding,
        ]
    );

    return <JournalContext.Provider value={value}>{children}</JournalContext.Provider>;
};
