/**
 * ImageLightbox - Full-screen image viewer overlay
 */

import React, { useRef } from 'react';
import { X } from 'lucide-react';
import { useBackToClose } from '../../hooks/useBackToClose';
import { useFocusTrap } from '../../hooks/useFocusTrap';

interface ImageLightboxProps {
    imageUrl: string;
    onClose: () => void;
    onImageError: () => void;
}

const ImageLightbox: React.FC<ImageLightboxProps> = ({ imageUrl, onClose, onImageError }) => {
    useBackToClose(true, onClose);
    const dialogRef = useRef<HTMLDivElement>(null);
    useFocusTrap(dialogRef, { onEscape: onClose });
    return (
        <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Picture"
            tabIndex={-1}
            className="fixed inset-0 z-100 bg-black/95 flex items-center justify-center p-4 animate-in fade-in duration-200 outline-none"
            onClick={onClose}
        >
            <button
                aria-label="Close picture"
                onClick={onClose}
                className="absolute top-4 right-4 text-white/50 hover:text-white p-2"
                title="Close"
            >
                <X className="w-8 h-8" />
            </button>
            <img
                src={imageUrl}
                alt="Full size"
                className="max-w-full max-h-full object-contain rounded-sm shadow-2xl"
                onClick={(e) => e.stopPropagation()}
                onError={onImageError}
            />
        </div>
    );
};

export default ImageLightbox;
