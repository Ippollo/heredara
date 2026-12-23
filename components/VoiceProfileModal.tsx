/**
 * VoiceProfileModal - Voice and Visual Identity settings
 *
 * Refactored to use extracted sub-components.
 * Original: 512 lines → Refactored: ~280 lines
 */

import { checkUploadSize, uploadErrorMessage } from '../services/utils/uploadLimits';
import { nameParts } from '../services/utils/authorName';
import React, { useState, useRef, useEffect } from 'react';
import { Image as ImageIcon, Upload, PenTool, Trash2 } from 'lucide-react';
import { UserVoiceSettings, JournalEntry, WritingVoiceProfile } from '../types';
import {
    getProfilePhoto,
    replaceProfilePhoto,
    removeProfilePhoto,
    getUserProfile,
} from '../services/dbService';
import { useStatus } from './StatusIndicator';
import { WritingVoiceWizard } from './voice-profile';

interface VoiceProfileSettingsProps {
    settings: UserVoiceSettings;
    onUpdateSettings: (settings: UserVoiceSettings) => void;
    entries: JournalEntry[];
}

const VoiceProfileSettings: React.FC<VoiceProfileSettingsProps> = ({
    settings,
    onUpdateSettings,
    entries,
}) => {
    const [activeTab, setActiveTab] = useState<'visual' | 'writing'>('visual');
    const { pushMessage } = useStatus();
    const [firstName, setFirstName] = useState(() => nameParts(settings).first);
    const [lastName, setLastName] = useState(() => nameParts(settings).last);

    const [writingVoiceProfile, setWritingVoiceProfile] = useState<WritingVoiceProfile | null>(
        null
    );

    // The one profile photo image generation uses
    const [photoUrl, setPhotoUrl] = useState<string | null>(null);
    const [isLoadingPhoto, setIsLoadingPhoto] = useState(true);
    const [isSavingPhoto, setIsSavingPhoto] = useState(false);
    const [confirmRemove, setConfirmRemove] = useState(false);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const photoUrlRef = useRef<string | null>(null);

    // The name is saved on blur and on unmount, not per keystroke. Refs hold the latest
    // typed values and what was last saved, so the unmount flush is never stale.
    const nameRef = useRef({ first: firstName, last: lastName });
    const savedNameRef = useRef({ first: firstName, last: lastName });
    const settingsRef = useRef(settings);
    const onUpdateSettingsRef = useRef(onUpdateSettings);
    settingsRef.current = settings;
    onUpdateSettingsRef.current = onUpdateSettings;

    // Sync settings changes
    useEffect(() => {
        const { first, last } = nameParts(settings);
        setFirstName(first);
        setLastName(last);
        nameRef.current = { first, last };
        savedNameRef.current = { first, last };
    }, [settings]);

    const saveNameIfChanged = () => {
        const { first, last } = nameRef.current;
        if (first === savedNameRef.current.first && last === savedNameRef.current.last) return;
        savedNameRef.current = { first, last };
        onUpdateSettingsRef.current({
            ...settingsRef.current,
            firstName: first,
            lastName: last,
            authorName: `${first} ${last}`.trim(),
        });
    };

    // Closing the modal (Escape, backdrop) without blurring an input must not lose the edit.
    useEffect(() => saveNameIfChanged, []);

    // Load the profile photo and writing voice profile on mount
    useEffect(() => {
        loadPhoto();
        getUserProfile()
            .then((profile) => {
                if (profile?.writingVoiceProfile) {
                    setWritingVoiceProfile(profile.writingVoiceProfile);
                }
            })
            .catch((e) => console.warn('Failed to load writing voice profile:', e));
        return () => {
            if (photoUrlRef.current) URL.revokeObjectURL(photoUrlRef.current);
        };
        // Run once on mount; loadPhoto is recreated every render, so listing it would refetch the photo each render.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const showPhoto = (blob: Blob | null) => {
        if (photoUrlRef.current) URL.revokeObjectURL(photoUrlRef.current);
        const url = blob ? URL.createObjectURL(blob) : null;
        photoUrlRef.current = url;
        setPhotoUrl(url);
    };

    const loadPhoto = async () => {
        setIsLoadingPhoto(true);
        try {
            const photo = await getProfilePhoto();
            showPhoto(photo?.blob ?? null);
        } catch (err) {
            console.error('Failed to load profile photo', err);
        } finally {
            setIsLoadingPhoto(false);
        }
    };

    const handleFirstNameChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        nameRef.current = { ...nameRef.current, first: e.target.value };
        setFirstName(e.target.value);
    };

    const handleLastNameChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        nameRef.current = { ...nameRef.current, last: e.target.value };
        setLastName(e.target.value);
    };

    const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        const sizeError = file ? checkUploadSize(file, 'image') : null;
        if (sizeError) pushMessage('error', sizeError);
        if (file && !sizeError) {
            setIsSavingPhoto(true);
            try {
                await replaceProfilePhoto(file);
                showPhoto(file);
            } catch (err) {
                pushMessage('error', uploadErrorMessage(err) ?? 'Failed to upload profile picture');
            } finally {
                setIsSavingPhoto(false);
            }
        }
        if (fileInputRef.current) fileInputRef.current.value = '';
    };

    const handleRemovePhoto = async () => {
        if (!confirmRemove) {
            setConfirmRemove(true);
            setTimeout(() => setConfirmRemove(false), 3000);
            return;
        }
        setConfirmRemove(false);
        setIsSavingPhoto(true);
        try {
            await removeProfilePhoto();
            showPhoto(null);
        } catch {
            pushMessage('error', 'Failed to remove profile picture');
        } finally {
            setIsSavingPhoto(false);
        }
    };

    return (
        <div className="flex flex-col h-full bg-white">
            {/* Tab Header */}
            <div className="flex border-b border-paper-300 mb-6">
                <button
                    onClick={() => setActiveTab('visual')}
                    className={`flex-1 py-3 text-xs font-bold uppercase tracking-wider transition-colors flex items-center justify-center gap-2 ${
                        activeTab === 'visual'
                            ? 'text-brand-600 border-b-2 border-brand-600 bg-paper-50'
                            : 'text-gray-600 hover:text-gray-800'
                    }`}
                >
                    <ImageIcon className="w-4 h-4" /> Visual
                </button>
                <button
                    onClick={() => setActiveTab('writing')}
                    className={`flex-1 py-3 text-xs font-bold uppercase tracking-wider transition-colors flex items-center justify-center gap-2 ${
                        activeTab === 'writing'
                            ? 'text-brand-600 border-b-2 border-brand-600 bg-paper-50'
                            : 'text-gray-600 hover:text-gray-800'
                    }`}
                >
                    <PenTool className="w-4 h-4" /> Writing
                </button>
            </div>

            <div className="flex-1 overflow-y-auto px-1">
                {/* Visual Identity Tab */}
                {activeTab === 'visual' && (
                    <div className="space-y-6 animate-in fade-in slide-in-from-right-4 duration-500">
                        {/* Name Input */}
                        <div>
                            <label className="block text-xs font-bold text-brand-600 uppercase tracking-widest mb-2">
                                Your Name
                            </label>
                            <div className="grid grid-cols-2 gap-3">
                                <input
                                    type="text"
                                    value={firstName}
                                    onChange={handleFirstNameChange}
                                    onBlur={saveNameIfChanged}
                                    placeholder="First Name"
                                    className="w-full px-4 py-3 rounded-xl border border-paper-300 focus:border-brand-500 focus:ring-2 focus:ring-brand-200 outline-none transition-all bg-white text-brand-900 placeholder-brand-300"
                                />
                                <input
                                    type="text"
                                    value={lastName}
                                    onChange={handleLastNameChange}
                                    onBlur={saveNameIfChanged}
                                    placeholder="Last Name"
                                    className="w-full px-4 py-3 rounded-xl border border-paper-300 focus:border-brand-500 focus:ring-2 focus:ring-brand-200 outline-none transition-all bg-white text-brand-900 placeholder-brand-300"
                                />
                            </div>
                        </div>

                        {/* Profile Photo Section */}
                        <div className="border-t border-paper-200 pt-6">
                            <div className="text-center mb-4">
                                <h3 className="font-serif font-bold text-gray-800 text-lg mb-2">
                                    Profile Photo
                                </h3>
                                <p className="text-sm text-gray-500 leading-relaxed">
                                    When you add a photo, the images made for your entries can
                                    include you.
                                </p>
                            </div>

                            <div className="flex flex-col items-center gap-3">
                                <div className="w-40 h-40 rounded-xl overflow-hidden border border-paper-200 bg-paper-50 flex items-center justify-center">
                                    {isLoadingPhoto ? (
                                        <div className="w-8 h-8 border-2 border-brand-300 border-t-brand-600 rounded-full animate-spin" />
                                    ) : photoUrl ? (
                                        <img
                                            src={photoUrl}
                                            alt="Your profile photo"
                                            className="w-full h-full object-cover"
                                        />
                                    ) : (
                                        <ImageIcon className="w-10 h-10 text-gray-300" />
                                    )}
                                </div>

                                <div className="flex gap-3 w-full max-w-xs">
                                    <button
                                        onClick={() => fileInputRef.current?.click()}
                                        disabled={isSavingPhoto || isLoadingPhoto}
                                        className="flex-1 py-2.5 rounded-lg bg-brand-600 text-white hover:bg-brand-700 text-xs font-bold shadow-sm flex items-center justify-center gap-2 disabled:opacity-50"
                                    >
                                        <Upload className="w-3.5 h-3.5" />
                                        {photoUrl ? 'Replace photo' : 'Upload photo'}
                                    </button>
                                    {photoUrl && (
                                        <button
                                            onClick={handleRemovePhoto}
                                            disabled={isSavingPhoto}
                                            className={`flex-1 py-2.5 rounded-lg border text-xs font-bold flex items-center justify-center gap-2 disabled:opacity-50 ${
                                                confirmRemove
                                                    ? 'bg-red-500 text-white border-red-500 hover:bg-red-600'
                                                    : 'border-brand-200 text-brand-700 hover:bg-paper-50'
                                            }`}
                                        >
                                            <Trash2 className="w-3.5 h-3.5" />
                                            {confirmRemove ? 'Confirm remove' : 'Remove photo'}
                                        </button>
                                    )}
                                </div>
                                <input
                                    type="file"
                                    ref={fileInputRef}
                                    onChange={handleFileUpload}
                                    accept="image/*"
                                    className="hidden"
                                    title="Upload profile image"
                                />
                            </div>
                        </div>
                    </div>
                )}

                {/* Writing Voice Tab */}
                {activeTab === 'writing' && (
                    <div className="space-y-6 animate-in fade-in slide-in-from-right-4 duration-500">
                        <WritingVoiceWizard
                            entries={entries}
                            existingProfile={writingVoiceProfile}
                            onProfileSaved={(profile) => setWritingVoiceProfile(profile)}
                        />
                    </div>
                )}
            </div>
        </div>
    );
};

export default VoiceProfileSettings;
