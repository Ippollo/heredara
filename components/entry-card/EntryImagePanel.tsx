/**
 * EntryImagePanel - Image display, Create image (with a style picker), upload, undo, delete
 */

import React, { useRef } from 'react';
import { JournalEntry, MemoryScapeMedium } from '../../types';
import { Palette, Upload, Trash2, Check, Undo2 } from 'lucide-react';
import { useAiAccess } from '../../hooks/useAiAccess';
import { getConfigBoolean } from '../../services/firebaseConfig';
import { EarthyDreamFlow } from '../ProcessingAnimations';
import MemoryScapeControls from '../MemoryScapeControls';

interface EntryImagePanelProps {
    entry: JournalEntry;
    imageUrl: string | null;
    isGeneratingArt: boolean;
    medium: MemoryScapeMedium;
    confirmImageDelete: boolean;
    previousImageBlob: Blob | null;
    onSetMedium: (medium: MemoryScapeMedium) => void;
    onGenerateArt: () => void;
    onUploadImage: (e: React.ChangeEvent<HTMLInputElement>) => void;
    onDeleteImage: (e: React.MouseEvent) => void;
    onUndoImage: () => void;
    onImageError: () => void;
    onLightboxOpen: () => void;
}

const EntryImagePanel: React.FC<EntryImagePanelProps> = ({
    imageUrl,
    isGeneratingArt,
    medium,
    confirmImageDelete,
    previousImageBlob,
    onSetMedium,
    onGenerateArt,
    onUploadImage,
    onDeleteImage,
    onUndoImage,
    onImageError,
    onLightboxOpen,
}) => {
    const fileInputRef = useRef<HTMLInputElement>(null);
    const canCreateImage = getConfigBoolean('feature_memory_scape_enabled');
    // Only a definite "no" counts; while loading or unknown the button works as usual.
    const waitlisted = useAiAccess().allowed === false;

    return (
        <div className="md:w-[280px] shrink-0 flex flex-col gap-4">
            <div className="w-full flex flex-col gap-2">
                <div className="w-full h-48 bg-paper-50 rounded-xl overflow-hidden border border-paper-200 relative group/image shadow-sm">
                    {isGeneratingArt ? (
                        <div className="absolute inset-0 z-20">
                            <EarthyDreamFlow className="absolute inset-0">
                                <span className="text-xs font-bold text-slate-600">Weaving...</span>
                            </EarthyDreamFlow>
                        </div>
                    ) : imageUrl ? (
                        <img
                            src={imageUrl}
                            alt="Memory"
                            className="w-full h-full object-cover cursor-pointer hover:opacity-90 transition-opacity"
                            onClick={onLightboxOpen}
                            onError={onImageError}
                        />
                    ) : (
                        <div className="absolute inset-0 flex flex-col items-center justify-center text-brand-600 gap-2">
                            <div className="p-3 bg-white rounded-full shadow-sm">
                                <Palette className="w-6 h-6 text-brand-400" />
                            </div>
                            <span className="text-[10px] font-bold uppercase tracking-wide">
                                No image yet
                            </span>
                            <button
                                onClick={() => fileInputRef.current?.click()}
                                className="mt-1 px-3 py-1.5 bg-white border border-paper-200 rounded-lg text-[10px] font-bold uppercase tracking-wider text-brand-600 hover:border-brand-400 hover:text-brand-800 transition-colors flex items-center gap-1.5"
                                title="Upload a photo"
                            >
                                <Upload className="w-3.5 h-3.5" />
                                Upload a photo
                            </button>
                        </div>
                    )}
                </div>
                {imageUrl && (
                    <div className="flex items-center justify-between bg-paper-50/50 p-2 rounded-lg border border-paper-200">
                        <div className="flex gap-2">
                            {canCreateImage && previousImageBlob && (
                                <button
                                    aria-label="Undo AI changes to the picture"
                                    onClick={onUndoImage}
                                    className="p-1.5 hover:bg-white text-amber-500 rounded-md transition-colors"
                                    title="Undo AI Changes"
                                >
                                    <Undo2 className="w-4 h-4" />
                                </button>
                            )}
                            <button
                                aria-label="Upload a photo"
                                onClick={() => fileInputRef.current?.click()}
                                className="p-1.5 hover:bg-white text-brand-600 rounded-md transition-colors"
                                title="Upload a photo"
                            >
                                <Upload className="w-4 h-4" />
                            </button>
                        </div>
                        <button
                            aria-label={
                                confirmImageDelete ? 'Confirm remove picture' : 'Remove picture'
                            }
                            type="button"
                            onClick={onDeleteImage}
                            className={`p-1.5 rounded-md transition-colors ${confirmImageDelete ? 'bg-red-500 text-white hover:bg-red-600' : 'hover:bg-red-50 text-brand-600 hover:text-red-500'}`}
                            title={confirmImageDelete ? 'Confirm Remove' : 'Remove Image'}
                        >
                            {confirmImageDelete ? (
                                <Check className="w-4 h-4" />
                            ) : (
                                <Trash2 className="w-4 h-4" />
                            )}
                        </button>
                    </div>
                )}
            </div>
            {/* Create image: style picker and one button */}
            {canCreateImage && (
                <div className="space-y-2">
                    <MemoryScapeControls
                        medium={medium}
                        onChange={onSetMedium}
                        disabled={isGeneratingArt || waitlisted}
                    />
                    <button
                        onClick={onGenerateArt}
                        disabled={isGeneratingArt || waitlisted}
                        className="w-full py-2 bg-brand-600 text-white text-xs font-bold uppercase tracking-wider rounded-lg hover:bg-brand-700 transition-colors disabled:opacity-50"
                    >
                        {isGeneratingArt
                            ? 'Creating...'
                            : imageUrl
                              ? 'Regenerate image'
                              : 'Create image'}
                    </button>
                    {isGeneratingArt && (
                        <p role="status" className="text-xs text-brand-600 text-center">
                            Keep Heredara open until your image is ready.
                        </p>
                    )}
                    {waitlisted && (
                        <p className="text-xs text-brand-600 text-center">
                            Image creation turns on when you&rsquo;re invited to the AI features.
                            You can still upload a photo.
                        </p>
                    )}
                </div>
            )}
            <input
                type="file"
                ref={fileInputRef}
                onChange={onUploadImage}
                className="hidden"
                accept="image/*"
                title="Upload image"
            />
        </div>
    );
};

export default EntryImagePanel;
