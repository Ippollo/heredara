/**
 * ConfigSection - Legacy Recipients and Archive configuration
 */

import { uploadErrorMessage } from '../../services/utils/uploadLimits';
import React, { useState, useEffect, useRef } from 'react';
import { JournalEntry, Recipient, LegacyConfig, UserVoiceSettings } from '../../types';
import { generateLegacyArchive } from '../../services/exportService';
import {
    saveLegacyDedicationAudio,
    getLegacyDedicationAudio,
    saveUserProfile,
    getUserProfile,
} from '../../services/dbService';
import { auth } from '../../services/firebaseConfig';
import {
    Heart,
    Download,
    Plus,
    MinusCircle,
    Mail,
    Play,
    Trash2,
    Square,
    Loader2,
    Mic,
    Edit2,
    Sparkles,
    Link,
    KeyRound,
    FileText,
} from 'lucide-react';
import AudioVisualizer from '../AudioVisualizer';
import { trackRecorder } from '../../services/activityTracker';
import { useRecordingProtection } from '../../hooks/useRecordingProtection';
import { useStatus } from '../StatusIndicator';
import { v4 as uuidv4 } from 'uuid';

interface ConfigSectionProps {
    entries: JournalEntry[];
    voiceSettings: UserVoiceSettings;
}

const ConfigSection: React.FC<ConfigSectionProps> = ({ entries, voiceSettings }) => {
    const { pushMessage } = useStatus();
    const [config, setConfig] = useState<LegacyConfig>({
        recipients: [],
        dedicationMessage:
            "I wanted to leave these thoughts for you, so you'd always know what was in my heart.",
    });
    const [newRecipient, setNewRecipient] = useState<{
        name: string;
        email: string;
        relationship: string;
    }>({
        name: '',
        email: '',
        relationship: '',
    });
    const [isAddingRecipient, setIsAddingRecipient] = useState(false);
    const [editingRecipientId, setEditingRecipientId] = useState<string | null>(null);
    const [dedicationAudio, setDedicationAudio] = useState<Blob | null>(null);
    const [isRecording, setIsRecording] = useState(false);
    const [isPlaying, setIsPlaying] = useState(false);
    const [timer, setTimer] = useState(0);
    const [isGenerating, setIsGenerating] = useState(false);
    const [downloadProgress, setDownloadProgress] = useState(0);

    // Refs for audio
    const mediaRecorderRef = useRef<MediaRecorder | null>(null);
    const audioContextRef = useRef<AudioContext | null>(null);
    const analyserRef = useRef<AnalyserNode | null>(null);
    const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
    const playbackSourceRef = useRef<AudioBufferSourceNode | null>(null);
    const timerIntervalRef = useRef<number | null>(null);
    const streamRef = useRef<MediaStream | null>(null);
    // Set when the section is left mid-recording: the partial take is dropped, not saved.
    const discardRecordingRef = useRef(false);
    const isMountedRef = useRef(true);

    // Screen stays awake and closing the tab asks first while recording.
    useRecordingProtection(isRecording);

    useEffect(() => {
        isMountedRef.current = true;
        const load = async () => {
            // Get current user ID for user-scoped localStorage
            const userId = auth.currentUser?.uid;
            const storageKey = userId ? `vocal_journal_legacy_config_${userId}` : null;

            // Fetch from Firestore first (source of truth)
            try {
                const profile = await getUserProfile();
                if (profile?.legacyConfig) {
                    setConfig(profile.legacyConfig);
                    // Update localStorage cache (only if we have a user ID)
                    if (storageKey) {
                        localStorage.setItem(storageKey, JSON.stringify(profile.legacyConfig));
                    }
                } else if (storageKey) {
                    // Fallback to user-specific localStorage if Firestore doesn't have data
                    const saved = localStorage.getItem(storageKey);
                    if (saved) setConfig(JSON.parse(saved));
                }
            } catch (e) {
                console.error(
                    'Failed to load legacy config from cloud, falling back to localStorage',
                    e
                );
                // Fallback to user-specific localStorage on error
                if (storageKey) {
                    const saved = localStorage.getItem(storageKey);
                    if (saved) setConfig(JSON.parse(saved));
                }
            }

            // Fetch audio from cloud
            try {
                const audioBlob = await getLegacyDedicationAudio();
                if (audioBlob) setDedicationAudio(audioBlob);
            } catch (e) {
                console.error('Failed to load dedication audio', e);
            }
        };
        load();

        return () => {
            // Leaving the tab (or closing Settings) mid-recording stops the recorder
            // and releases the microphone.
            isMountedRef.current = false;
            discardRecordingRef.current = true;
            const recorder = mediaRecorderRef.current;
            if (recorder && recorder.state !== 'inactive') {
                try {
                    recorder.stop();
                } catch {
                    // already stopped
                }
            }
            streamRef.current?.getTracks().forEach((t) => t.stop());
            streamRef.current = null;
            cleanupAudio();
        };
    }, []);

    const cleanupAudio = () => {
        if (sourceRef.current) sourceRef.current.disconnect();
        if (playbackSourceRef.current) playbackSourceRef.current.stop();
        if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
            audioContextRef.current.close();
        }
        if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
    };

    // The dedication textarea updates state per keystroke but saves on blur and on
    // unmount. Refs keep the latest config and whether it is unsaved, so the unmount
    // flush is not stale.
    const configRef = useRef(config);
    configRef.current = config;
    const dedicationDirtyRef = useRef(false);

    const persistConfig = (newConfig: LegacyConfig) => {
        dedicationDirtyRef.current = false;
        // Use user-specific localStorage key
        const userId = auth.currentUser?.uid;
        if (userId) {
            localStorage.setItem(
                `vocal_journal_legacy_config_${userId}`,
                JSON.stringify(newConfig)
            );
        }
        // The portal reads the saved config, so tell the user when the account save fails.
        saveUserProfile({ legacyConfig: newConfig }).catch(() => {
            pushMessage(
                'error',
                "Couldn't save your Legacy settings to your account. Check your connection and try again."
            );
        });
    };

    const updateConfig = (newConfig: LegacyConfig) => {
        setConfig(newConfig);
        persistConfig(newConfig);
    };

    const handleDedicationChange = (value: string) => {
        const next = { ...configRef.current, dedicationMessage: value };
        configRef.current = next;
        dedicationDirtyRef.current = true;
        setConfig(next);
    };

    const flushDedication = () => {
        if (dedicationDirtyRef.current) persistConfig(configRef.current);
    };
    const flushDedicationRef = useRef(flushDedication);
    flushDedicationRef.current = flushDedication;
    useEffect(() => () => flushDedicationRef.current(), []);

    // Recipient handlers
    const handleAddRecipient = () => {
        if (!newRecipient.name || !newRecipient.email) return;

        if (editingRecipientId) {
            updateConfig({
                ...config,
                recipients: config.recipients.map((r) =>
                    r.id === editingRecipientId ? { ...r, ...newRecipient } : r
                ),
            });
        } else {
            const r: Recipient = { id: uuidv4(), ...newRecipient };
            updateConfig({ ...config, recipients: [...config.recipients, r] });
        }

        setNewRecipient({ name: '', email: '', relationship: '' });
        setIsAddingRecipient(false);
        setEditingRecipientId(null);
    };

    const handleEditRecipient = (r: Recipient) => {
        setNewRecipient({ name: r.name, email: r.email, relationship: r.relationship });
        setEditingRecipientId(r.id);
        setIsAddingRecipient(true);
    };

    const handleCancelRecipient = () => {
        setIsAddingRecipient(false);
        setEditingRecipientId(null);
        setNewRecipient({ name: '', email: '', relationship: '' });
    };

    const handleRemoveRecipient = (id: string) => {
        updateConfig({ ...config, recipients: config.recipients.filter((x) => x.id !== id) });
    };

    // Audio handlers
    const startRecording = async () => {
        try {
            const stream = await navigator.mediaDevices.getUserMedia({
                // No deviceId: the microphone follows the browser default, and some browsers
                // have no 'default' device id to match exactly.
                audio: {
                    echoCancellation: true,
                    noiseSuppression: true,
                    autoGainControl: true,
                },
            });
            if (!isMountedRef.current) {
                // Left the tab while the permission prompt was open.
                stream.getTracks().forEach((t) => t.stop());
                return;
            }
            streamRef.current = stream;
            discardRecordingRef.current = false;

            const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
            const analyser = ctx.createAnalyser();
            const source = ctx.createMediaStreamSource(stream);
            source.connect(analyser);

            audioContextRef.current = ctx;
            analyserRef.current = analyser;
            sourceRef.current = source;

            const mediaRecorder = new MediaRecorder(stream);
            mediaRecorderRef.current = mediaRecorder;
            const chunks: Blob[] = [];

            mediaRecorder.ondataavailable = (e) => chunks.push(e.data);
            mediaRecorder.onstop = async () => {
                stream.getTracks().forEach((t) => t.stop());
                if (streamRef.current === stream) streamRef.current = null;
                cleanupAudio();
                if (discardRecordingRef.current) return;
                const blob = new Blob(chunks, {
                    type: mediaRecorder.mimeType || chunks[0]?.type || 'audio/webm',
                });
                setDedicationAudio(blob);

                try {
                    await saveLegacyDedicationAudio(blob);
                } catch (e) {
                    pushMessage('error', uploadErrorMessage(e) ?? 'Failed to save audio to cloud');
                }
            };

            mediaRecorder.start();
            trackRecorder(mediaRecorder); // no auto-lock while recording
            setIsRecording(true);
            setTimer(0);
            timerIntervalRef.current = window.setInterval(() => setTimer((t) => t + 1), 1000);
        } catch {
            pushMessage(
                'error',
                "Couldn't start the microphone. Allow microphone access in your browser and try again."
            );
        }
    };

    const stopRecording = () => {
        mediaRecorderRef.current?.stop();
        setIsRecording(false);
        if (timerIntervalRef.current) clearInterval(timerIntervalRef.current);
    };

    const playAudio = async () => {
        if (!dedicationAudio) return;

        setIsPlaying(true);
        const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
        audioContextRef.current = ctx;

        const analyser = ctx.createAnalyser();
        analyserRef.current = analyser;

        const buffer = await dedicationAudio.arrayBuffer();
        const decoded = await ctx.decodeAudioData(buffer);
        const source = ctx.createBufferSource();
        source.buffer = decoded;
        source.connect(analyser);
        analyser.connect(ctx.destination);
        source.onended = () => {
            setIsPlaying(false);
            cleanupAudio();
        };
        playbackSourceRef.current = source;
        source.start();
    };

    const handleExport = async () => {
        if (!voiceSettings.authorName) {
            pushMessage('error', 'Please set your name in settings first.');
            return;
        }

        setIsGenerating(true);
        setDownloadProgress(0);

        try {
            await generateLegacyArchive(
                entries,
                config,
                voiceSettings.authorName,
                dedicationAudio || undefined,
                (progress) => setDownloadProgress(progress)
            );
        } catch {
            pushMessage('error', 'Export failed.');
        } finally {
            setIsGenerating(false);
            setDownloadProgress(0);
        }
    };

    const formatTimer = (seconds: number) => {
        return new Date(seconds * 1000).toISOString().substr(14, 5);
    };

    return (
        <div className="space-y-8 animate-in fade-in max-w-2xl mx-auto">
            {/* Recipients Section */}
            <div className="bg-white rounded-2xl p-6 border border-paper-300 shadow-sm">
                <div className="flex justify-between items-center mb-4">
                    <h3 className="font-bold text-brand-800 flex items-center gap-2">
                        <Mail className="w-5 h-5 text-brand-500" /> Recipients
                    </h3>
                    {!isAddingRecipient && (
                        <button
                            onClick={() => {
                                setIsAddingRecipient(true);
                                setEditingRecipientId(null);
                                setNewRecipient({ name: '', email: '', relationship: '' });
                            }}
                            className="text-xs font-bold text-brand-600 flex items-center gap-1 hover:text-brand-800"
                        >
                            <Plus className="w-3 h-3" /> Add New
                        </button>
                    )}
                </div>

                <div className="space-y-3">
                    {config.recipients.map((r) => (
                        <div
                            key={r.id}
                            className="flex justify-between items-center p-3 bg-paper-50 rounded-lg border border-paper-200"
                        >
                            <div>
                                <p className="font-bold text-sm text-brand-900">{r.name}</p>
                                <p className="text-xs text-brand-600">
                                    {r.relationship} • {r.email}
                                </p>
                            </div>
                            <div className="flex items-center gap-2">
                                <button
                                    aria-label="Edit recipient"
                                    onClick={() => handleEditRecipient(r)}
                                    title="Edit recipient"
                                    className="text-brand-600 hover:text-brand-800 transition-colors"
                                >
                                    <Edit2 className="w-4 h-4" />
                                </button>
                                <button
                                    aria-label="Remove recipient"
                                    onClick={() => handleRemoveRecipient(r.id)}
                                    title="Remove recipient"
                                    className="text-brand-600 hover:text-red-500 transition-colors"
                                >
                                    <MinusCircle className="w-4 h-4" />
                                </button>
                            </div>
                        </div>
                    ))}

                    {config.recipients.length === 0 && !isAddingRecipient && (
                        <p className="text-sm text-brand-600 italic text-center py-4">
                            No recipients added yet.
                        </p>
                    )}

                    {isAddingRecipient && (
                        <div className="bg-paper-50 p-4 rounded-lg border border-paper-200 space-y-3 animate-in fade-in">
                            <div className="grid grid-cols-2 gap-3">
                                <input
                                    value={newRecipient.name}
                                    onChange={(e) =>
                                        setNewRecipient({ ...newRecipient, name: e.target.value })
                                    }
                                    placeholder="Name"
                                    className="p-2 rounded text-sm bg-white text-brand-900 border border-paper-300 outline-none focus:ring-1 focus:ring-brand-400 placeholder-brand-600"
                                />
                                <input
                                    value={newRecipient.relationship}
                                    onChange={(e) =>
                                        setNewRecipient({
                                            ...newRecipient,
                                            relationship: e.target.value,
                                        })
                                    }
                                    placeholder="Relation"
                                    className="p-2 rounded text-sm bg-white text-brand-900 border border-paper-300 outline-none focus:ring-1 focus:ring-brand-400 placeholder-brand-600"
                                />
                            </div>
                            <input
                                value={newRecipient.email}
                                onChange={(e) =>
                                    setNewRecipient({ ...newRecipient, email: e.target.value })
                                }
                                placeholder="Email"
                                className="w-full p-2 rounded text-sm bg-white text-brand-900 border border-paper-300 outline-none focus:ring-1 focus:ring-brand-400 placeholder-brand-600"
                            />
                            <div className="flex justify-end gap-2">
                                <button
                                    onClick={handleCancelRecipient}
                                    className="px-3 py-1 text-xs font-bold text-gray-500 hover:text-gray-700"
                                >
                                    Cancel
                                </button>
                                <button
                                    onClick={handleAddRecipient}
                                    className="px-3 py-1 bg-brand-600 text-white rounded text-xs font-bold hover:bg-brand-700"
                                >
                                    {editingRecipientId ? 'Update' : 'Save'}
                                </button>
                            </div>
                        </div>
                    )}
                </div>
            </div>

            {/* Dedication Section */}
            <div className="bg-white rounded-2xl p-6 border border-paper-300 shadow-sm">
                <h3 className="font-bold text-brand-800 flex items-center gap-2 mb-4">
                    <Heart className="w-5 h-5 text-brand-500" /> Dedication
                </h3>
                <textarea
                    value={config.dedicationMessage}
                    onChange={(e) => handleDedicationChange(e.target.value)}
                    onBlur={flushDedication}
                    className="w-full p-3 bg-paper-50 rounded-lg border border-paper-200 text-sm text-brand-800 placeholder-brand-600 focus:ring-1 focus:ring-brand-400 outline-none resize-none mb-4"
                    rows={3}
                    placeholder="Write a heartfelt message..."
                />

                {/* Voice Note Recorder */}
                <div className="flex items-center justify-between bg-paper-50 p-3 rounded-lg border border-paper-200 relative overflow-hidden h-14">
                    <div className="flex items-center gap-3 z-10">
                        <div
                            className={`p-2 rounded-full ${isRecording ? 'bg-red-100 text-red-500 animate-pulse' : 'bg-brand-200 text-brand-600'}`}
                        >
                            <Mic className="w-4 h-4" />
                        </div>
                        <span className="text-xs font-bold text-brand-600">
                            {isRecording
                                ? `Recording ${formatTimer(timer)}`
                                : dedicationAudio
                                  ? 'Voice Note Recorded'
                                  : 'Record Voice Note'}
                        </span>
                    </div>

                    {(isRecording || isPlaying) && (
                        <div className="absolute inset-0 left-32 right-32 opacity-20 pointer-events-none">
                            <AudioVisualizer
                                isRecording={true}
                                analyser={analyserRef.current}
                                strokeColor={isRecording ? '#ef4444' : '#22c5e0'}
                            />
                        </div>
                    )}

                    <div className="flex items-center gap-2 z-10">
                        {isRecording ? (
                            <button
                                aria-label="Stop recording"
                                onClick={stopRecording}
                                title="Stop Recording"
                                className="p-1.5 bg-red-500 text-white rounded-full hover:bg-red-600"
                            >
                                <Square className="w-3 h-3 fill-current" />
                            </button>
                        ) : dedicationAudio ? (
                            <>
                                <button
                                    aria-label="Play recording"
                                    onClick={playAudio}
                                    disabled={isPlaying}
                                    title="Play Recording"
                                    className="p-1.5 bg-brand-600 text-white rounded-full hover:bg-brand-700"
                                >
                                    <Play className="w-3 h-3 fill-current" />
                                </button>
                                <button
                                    aria-label="Delete recording"
                                    onClick={() => setDedicationAudio(null)}
                                    title="Delete Recording"
                                    className="p-1.5 text-red-400 hover:text-red-600"
                                >
                                    <Trash2 className="w-3 h-3" />
                                </button>
                            </>
                        ) : (
                            <button
                                onClick={startRecording}
                                className="px-3 py-1 bg-white border border-paper-300 text-brand-600 text-xs font-bold rounded hover:bg-paper-100"
                            >
                                Record
                            </button>
                        )}
                    </div>
                </div>
            </div>

            {/* Live Portal Section */}
            <div className="bg-linear-to-br from-amber-50 to-orange-50 rounded-2xl p-6 border border-amber-200 shadow-sm relative overflow-hidden">
                <div className="absolute top-0 right-0 w-32 h-32 bg-linear-to-bl from-amber-200/30 to-transparent rounded-bl-full" />
                <h3 className="font-bold text-amber-900 flex items-center gap-2 mb-2 relative z-10">
                    <Sparkles className="w-5 h-5 text-amber-500" /> Live Legacy Portal
                </h3>
                <p className="text-sm text-amber-700 mb-4 relative z-10">
                    Give your recipients a living, interactive experience with your Digital Clone.
                </p>

                <div className="space-y-3 relative z-10">
                    {config.recipients.length === 0 ? (
                        <p className="text-sm text-amber-600 italic">
                            Add recipients above to enable portal access.
                        </p>
                    ) : (
                        config.recipients.map((r) => (
                            <div
                                key={r.id}
                                className="flex justify-between items-center p-3 bg-white/70 rounded-lg border border-amber-200"
                            >
                                <div>
                                    <p className="font-bold text-sm text-amber-900">{r.name}</p>
                                    <p className="text-xs text-amber-600">
                                        {r.portalEnabled ? 'Portal Active' : 'Portal Not Enabled'}
                                    </p>
                                    {r.portalEnabled && r.legacyKey && (
                                        <p className="text-xs text-amber-700 mt-1 font-mono">
                                            Key: {r.legacyKey.substring(0, 8)}...
                                        </p>
                                    )}
                                </div>
                                <div className="flex items-center gap-2">
                                    {r.portalEnabled && r.accessKey && (
                                        <button
                                            aria-label="Copy portal link"
                                            onClick={() => {
                                                const link = `${window.location.origin}/legacy/${r.accessKey}`;
                                                navigator.clipboard.writeText(link);
                                                pushMessage('success', 'Portal link copied!');
                                            }}
                                            title="Copy portal link"
                                            className="p-1.5 bg-amber-100 text-amber-700 rounded-lg hover:bg-amber-200 transition-colors"
                                        >
                                            <Link className="w-4 h-4" />
                                        </button>
                                    )}
                                    {r.portalEnabled && r.legacyKey && (
                                        <>
                                            <button
                                                aria-label="Copy legacy key"
                                                onClick={() => {
                                                    navigator.clipboard.writeText(r.legacyKey!);
                                                    pushMessage(
                                                        'success',
                                                        `Legacy Key copied! Give this to ${r.name} along with the portal link.`
                                                    );
                                                }}
                                                title="Copy legacy key"
                                                className="p-1.5 bg-amber-100 text-amber-700 rounded-lg hover:bg-amber-200 transition-colors"
                                            >
                                                <KeyRound className="w-4 h-4" />
                                            </button>
                                            <button
                                                aria-label="Download key document"
                                                onClick={async () => {
                                                    if (!r.legacyKey || !r.accessKey) return;
                                                    const link = `${window.location.origin}/legacy/${r.accessKey}`;
                                                    const { generateLegacyKeyDocument } =
                                                        await import('../../services/pdfService');
                                                    generateLegacyKeyDocument(
                                                        r.name,
                                                        voiceSettings.authorName || 'The Author',
                                                        link,
                                                        r.legacyKey
                                                    );
                                                }}
                                                title="Download Key Document"
                                                className="p-1.5 bg-amber-100 text-amber-700 rounded-lg hover:bg-amber-200 transition-colors"
                                            >
                                                <FileText className="w-4 h-4" />
                                            </button>
                                        </>
                                    )}
                                    <button
                                        onClick={() => {
                                            const newAccessKey = r.accessKey || uuidv4();
                                            const newLegacyKey = r.legacyKey || uuidv4();
                                            updateConfig({
                                                ...config,
                                                recipients: config.recipients.map((rec) =>
                                                    rec.id === r.id
                                                        ? {
                                                              ...rec,
                                                              portalEnabled: !rec.portalEnabled,
                                                              accessKey: newAccessKey,
                                                              legacyKey: newLegacyKey,
                                                          }
                                                        : rec
                                                ),
                                            });
                                        }}
                                        className={`px-3 py-1 text-xs font-bold rounded-lg transition-all ${
                                            r.portalEnabled
                                                ? 'bg-amber-600 text-white hover:bg-amber-700'
                                                : 'bg-white border border-amber-300 text-amber-700 hover:bg-amber-50'
                                        }`}
                                    >
                                        {r.portalEnabled ? 'Disable' : 'Enable'}
                                    </button>
                                </div>
                            </div>
                        ))
                    )}
                </div>
            </div>

            {/* Export Button */}
            <div className="pt-4 border-t border-paper-300">
                <button
                    onClick={handleExport}
                    disabled={isGenerating}
                    className="w-full py-4 bg-brand-800 text-white rounded-xl shadow-lg hover:bg-brand-900 transition-all font-bold flex items-center justify-center gap-2 disabled:opacity-70"
                >
                    {isGenerating ? (
                        <Loader2 className="w-5 h-5 animate-spin" />
                    ) : (
                        <Download className="w-5 h-5" />
                    )}
                    {isGenerating
                        ? `Preparing Archive... ${downloadProgress}%`
                        : 'Download Legacy Archive'}
                </button>

                {isGenerating && (
                    <div className="mt-3 h-1.5 bg-paper-200 rounded-full overflow-hidden">
                        <div
                            className="h-full bg-brand-600 transition-all duration-300"
                            style={{ width: `${downloadProgress}%` }}
                        />
                    </div>
                )}

                <p className="text-center text-xs text-brand-600 mt-3">
                    Generates a self-contained website with all your memories, insights, and voice
                    recordings.
                </p>
            </div>
        </div>
    );
};

export default ConfigSection;
