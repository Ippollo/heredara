/**
 * EntryTranscription - Expandable transcription section
 */

import React from 'react';
import { JournalEntry } from '../../types';
import { ChevronDown, ChevronUp, FileText } from 'lucide-react';
import EditableText from '../EditableText';

interface EntryTranscriptionProps {
    entry: JournalEntry;
    isTranscriptionOpen: boolean;
    onToggleTranscription: () => void;
    onUpdateField: (field: keyof JournalEntry, value: string) => void;
}

const EntryTranscription: React.FC<EntryTranscriptionProps> = ({
    entry,
    isTranscriptionOpen,
    onToggleTranscription,
    onUpdateField,
}) => {
    return (
        <div className="border-t border-paper-200 pt-6">
            <button
                onClick={onToggleTranscription}
                className="w-full flex items-center justify-center text-[10px] font-bold text-brand-600 uppercase tracking-widest hover:text-brand-800 transition-colors group gap-2"
            >
                <FileText className="w-3 h-3" />
                <span>Transcription</span>
                {isTranscriptionOpen ? (
                    <ChevronUp className="w-3 h-3" />
                ) : (
                    <ChevronDown className="w-3 h-3" />
                )}
            </button>

            {isTranscriptionOpen && (
                <div className="mt-4 animate-in fade-in slide-in-from-top-2">
                    <EditableText
                        as="div"
                        value={entry.transcription}
                        onSave={(val) => onUpdateField('transcription', val)}
                        multiline
                        className="text-brand-800 font-serif text-base leading-loose bg-transparent whitespace-pre-wrap"
                        placeholder="Transcript..."
                    />
                </div>
            )}
        </div>
    );
};

export default EntryTranscription;
