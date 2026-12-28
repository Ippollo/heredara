/**
 * RecorderAudioMode - Audio recording interface
 */

import React from 'react';
import { Mic, Pause, Square, Trash2, Upload } from 'lucide-react';
import AudioVisualizer from '../AudioVisualizer';
import { RecorderState } from '../../types';
import { formatTime } from '../../services/utils';

interface RecorderAudioModeProps {
    recorderState: RecorderState;
    timer: number;
    analyser: AnalyserNode | null;
    isDark: boolean;
    visualizerColor: string;
    onStartRecording: () => void;
    onStopRecording: () => void;
    onPauseRecording: () => void;
    onResumeRecording: () => void;
    onDiscardRecording: () => void;
    onUploadClick: () => void;
}

const RecorderAudioMode: React.FC<RecorderAudioModeProps> = ({
    recorderState,
    timer,
    analyser,
    isDark,
    visualizerColor,
    onStartRecording,
    onStopRecording,
    onPauseRecording,
    onResumeRecording,
    onDiscardRecording,
    onUploadClick,
}) => {
    const isRecording = recorderState === RecorderState.Recording;
    const isPaused = recorderState === RecorderState.Paused;
    const textColor = isDark ? 'text-white' : 'text-brand-800';
    const subTextColor = isDark ? 'text-brand-300' : 'text-brand-600';

    const micButtonClass = isDark
        ? 'bg-white text-brand-900 shadow-2xl shadow-brand-900/50 hover:bg-brand-100'
        : 'bg-brand-600 text-white shadow-2xl shadow-brand-200 hover:bg-brand-700';

    const uploadButtonClass = isDark
        ? 'bg-white/10 text-brand-100 hover:bg-white/20 hover:text-white border border-white/5'
        : 'bg-brand-100/50 text-brand-600 hover:bg-brand-100 border border-brand-200';

    const sideButtonClass = isDark
        ? 'bg-white/10 text-brand-100 hover:bg-white/20 border border-white/10'
        : 'bg-brand-50 text-brand-600 hover:bg-brand-100 border border-brand-200 shadow-md';

    return (
        <div className="relative flex-1 flex flex-col items-center justify-center p-6">
            {/* Background Visualizer */}
            <div className="absolute inset-0 z-0 opacity-40">
                <AudioVisualizer
                    isRecording={isRecording}
                    analyser={analyser}
                    strokeColor={visualizerColor}
                    mode="wave"
                />
            </div>

            <div className="relative z-10 flex flex-col items-center justify-center space-y-8 w-full">
                {isRecording || isPaused ? (
                    // Recording / Paused State
                    <div className="flex flex-col items-center gap-6">
                        <div
                            className={`text-6xl font-mono font-bold tracking-widest tabular-nums ${isRecording ? 'animate-pulse' : 'opacity-60'} ${textColor}`}
                            aria-live="off"
                        >
                            {formatTime(timer)}
                        </div>
                        <div className="flex items-center gap-5">
                            {isPaused ? (
                                <button
                                    onClick={onResumeRecording}
                                    className={`flex items-center justify-center w-16 h-16 rounded-full transition-all duration-300 hover:scale-105 ${sideButtonClass}`}
                                    title="Resume Recording"
                                    aria-label="Resume recording"
                                >
                                    <Mic className="w-6 h-6" />
                                </button>
                            ) : (
                                <button
                                    onClick={onPauseRecording}
                                    className={`flex items-center justify-center w-16 h-16 rounded-full transition-all duration-300 hover:scale-105 ${sideButtonClass}`}
                                    title="Pause Recording"
                                    aria-label="Pause recording"
                                >
                                    <Pause className="w-6 h-6 fill-current" />
                                </button>
                            )}
                            <button
                                onClick={onStopRecording}
                                className="group relative flex items-center justify-center w-24 h-24 bg-red-500/10 rounded-full border-4 border-red-500 hover:bg-red-500/20 hover:scale-105 transition-all duration-300 shadow-xl"
                                title="Stop and Save"
                                aria-label="Stop and save recording"
                            >
                                <Square className="w-8 h-8 text-red-500 fill-current" />
                            </button>
                            {isPaused ? (
                                <button
                                    onClick={onDiscardRecording}
                                    className={`flex items-center justify-center w-16 h-16 rounded-full transition-all duration-300 hover:scale-105 ${sideButtonClass}`}
                                    title="Discard Recording"
                                    aria-label="Discard recording"
                                >
                                    <Trash2 className="w-6 h-6" />
                                </button>
                            ) : (
                                // Keeps the stop button centred while recording.
                                <div className="w-16 h-16" aria-hidden="true" />
                            )}
                        </div>
                        <p
                            className={`font-medium uppercase tracking-widest text-xs ${isRecording ? 'animate-pulse' : ''} ${subTextColor}`}
                        >
                            {isPaused ? 'Paused' : 'Recording Memory'}
                        </p>
                    </div>
                ) : (
                    // Idle State. On phones and short windows (a tablet in landscape, a small
                    // laptop) the box is only ~280px tall above the toolbar, so a smaller
                    // button and tighter gaps leave room above the button.
                    <div className="flex flex-col items-center gap-4 sm:tall:gap-6">
                        <button
                            aria-label="Start recording"
                            onClick={onStartRecording}
                            className={`group relative flex items-center justify-center w-24 h-24 sm:tall:w-32 sm:tall:h-32 rounded-full transition-all duration-300 active:scale-95 ${micButtonClass}`}
                            title="Start Recording"
                        >
                            <div className="absolute inset-0 rounded-full border-2 border-white/20 animate-ping opacity-20 group-hover:opacity-40" />
                            <Mic className="w-10 h-10 sm:tall:w-12 sm:tall:h-12" />
                        </button>
                        <div className="text-center">
                            <p className={`text-xl font-serif font-bold mb-1 ${textColor}`}>
                                Capture Memory
                            </p>
                            <p
                                className={`text-xs font-bold uppercase tracking-widest ${subTextColor}`}
                            >
                                Your voice is your legacy
                            </p>
                        </div>

                        <button
                            onClick={onUploadClick}
                            className={`flex items-center gap-2 px-5 py-2.5 rounded-xl font-bold text-xs uppercase tracking-wider transition-all duration-300 ${uploadButtonClass}`}
                        >
                            <Upload className="w-4 h-4" />
                            Upload Audio File
                        </button>
                    </div>
                )}
            </div>
        </div>
    );
};

export default RecorderAudioMode;
