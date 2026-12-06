import React, { useState, useEffect, useRef } from 'react';

interface EditableTextProps {
    value: string;
    onSave: (val: string) => void;
    className?: string;
    placeholder?: string;
    multiline?: boolean;
    as?: 'h3' | 'p' | 'div' | 'span';
    inputType?: string;
}

const EditableText: React.FC<EditableTextProps> = ({
    value,
    onSave,
    className,
    placeholder,
    multiline,
    as = 'p',
    inputType = 'text',
}) => {
    const [isEditing, setIsEditing] = useState(false);
    const [localValue, setLocalValue] = useState(value);
    const textareaRef = useRef<HTMLTextAreaElement>(null);

    useEffect(() => {
        setLocalValue(value);
    }, [value]);

    // Auto-resize for textarea
    useEffect(() => {
        if (isEditing && textareaRef.current) {
            textareaRef.current.style.height = 'auto';
            textareaRef.current.style.height = textareaRef.current.scrollHeight + 'px';
        }
    }, [localValue, isEditing]);

    const handleBlur = () => {
        setTimeout(() => {
            setIsEditing(false);
            if (localValue !== value) onSave(localValue);
        }, 200);
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (!multiline && e.key === 'Enter') {
            e.preventDefault();
            setIsEditing(false);
            if (localValue !== value) onSave(localValue);
        }
    };

    if (isEditing) {
        return (
            <div className="w-full relative">
                {multiline ? (
                    <textarea
                        ref={textareaRef}
                        value={localValue}
                        onChange={(e) => setLocalValue(e.target.value)}
                        onBlur={handleBlur}
                        autoFocus
                        placeholder={placeholder}
                        className={`w-full bg-white border border-paper-300 rounded-lg p-3 focus:ring-2 focus:ring-brand-200 outline-none resize-none shadow-sm text-brand-900 min-h-editor ${className}`}
                    />
                ) : (
                    <input
                        type={inputType}
                        value={localValue}
                        onChange={(e) => setLocalValue(e.target.value)}
                        onBlur={handleBlur}
                        onKeyDown={handleKeyDown}
                        autoFocus
                        placeholder={placeholder}
                        className={`w-full bg-white border border-paper-300 rounded px-2 py-1 focus:ring-2 focus:ring-brand-200 outline-none shadow-sm text-brand-900 light-scheme ${inputType === 'datetime-local' ? '[&::-webkit-calendar-picker-indicator]:cursor-pointer [&::-webkit-calendar-picker-indicator]:opacity-60 hover:[&::-webkit-calendar-picker-indicator]:opacity-100' : ''} ${className}`}
                    />
                )}
            </div>
        );
    }

    const TagName = as as any;
    let displayContent: React.ReactNode = value || (
        <span className="text-gray-500 italic select-none">{placeholder}</span>
    );
    if (inputType === 'datetime-local' && value)
        displayContent = new Date(value).toLocaleDateString(undefined, {
            weekday: 'short',
            month: 'short',
            day: 'numeric',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
        });

    return (
        <TagName
            onClick={() => setIsEditing(true)}
            className={`cursor-text hover:bg-paper-50 rounded -mx-1 px-1 border border-transparent hover:border-paper-300 transition-all duration-200 ${className}`}
        >
            {displayContent}
        </TagName>
    );
};

export default EditableText;
