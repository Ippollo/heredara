// Utility for converting Blob to Base64 (used for API payloads)
export const blobToBase64 = (blob: Blob): Promise<string> => {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
            const base64String = reader.result as string;
            const base64Content = base64String.split(',')[1];
            resolve(base64Content);
        };
        reader.onerror = reject;
        reader.readAsDataURL(blob);
    });
};

// Utility for decoding raw PCM data from Gemini output into an AudioBuffer
export const decodeAudioData = async (
    data: Uint8Array,
    ctx: AudioContext,
    sampleRate: number = 24000,
    numChannels: number = 1
): Promise<AudioBuffer> => {
    const dataInt16 = new Int16Array(data.buffer);
    const frameCount = dataInt16.length / numChannels;
    const buffer = ctx.createBuffer(numChannels, frameCount, sampleRate);

    for (let channel = 0; channel < numChannels; channel++) {
        const channelData = buffer.getChannelData(channel);
        for (let i = 0; i < frameCount; i++) {
            channelData[i] = dataInt16[i * numChannels + channel] / 32768.0;
        }
    }
    return buffer;
};

/**
 * Compress audio blob by re-encoding to WebM/Opus at 64kbps
 * This can reduce WAV files by 20-30x while maintaining excellent voice quality
 * @param blob The audio blob to compress
 * @param targetBitrate Target bitrate in bps (default 64000 = 64kbps)
 * @returns Promise<Blob> The compressed audio blob
 */
export const compressAudio = async (blob: Blob, targetBitrate: number = 64000): Promise<Blob> => {
    const sizeMB = blob.size / (1024 * 1024);

    // Skip compression for small files or already compressed formats
    if (sizeMB < 5 || blob.type.includes('opus') || blob.type.includes('mp3')) {
        if (import.meta.env.DEV)
            console.log(`Skipping compression: ${blob.type}, ${sizeMB.toFixed(2)}MB`);
        return blob;
    }

    if (import.meta.env.DEV) console.log(`Compressing audio: ${sizeMB.toFixed(2)}MB ${blob.type}`);

    try {
        // Create audio context and decode the audio
        const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
        const arrayBuffer = await blob.arrayBuffer();
        const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);

        // Create an offline context with the same properties
        const offlineCtx = new OfflineAudioContext(
            1, // mono for voice
            audioBuffer.length,
            audioBuffer.sampleRate
        );

        // Create source and connect
        const source = offlineCtx.createBufferSource();
        source.buffer = audioBuffer;
        source.connect(offlineCtx.destination);
        source.start();

        // Render the audio
        const renderedBuffer = await offlineCtx.startRendering();

        // Create a MediaStreamDestination to record
        const outputCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
        const dest = outputCtx.createMediaStreamDestination();
        const outputSource = outputCtx.createBufferSource();
        outputSource.buffer = renderedBuffer;
        outputSource.connect(dest);

        // Determine best supported format
        const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
            ? 'audio/webm;codecs=opus'
            : MediaRecorder.isTypeSupported('audio/webm')
              ? 'audio/webm'
              : 'audio/mp4';

        // Create recorder with target bitrate
        const recorder = new MediaRecorder(dest.stream, {
            mimeType,
            audioBitsPerSecond: targetBitrate,
        });

        const chunks: Blob[] = [];

        return new Promise<Blob>((resolve) => {
            recorder.ondataavailable = (e) => {
                if (e.data.size > 0) chunks.push(e.data);
            };

            recorder.onstop = () => {
                outputCtx.close();
                audioCtx.close();
                const compressedBlob = new Blob(chunks, { type: mimeType });
                const compressedSizeMB = compressedBlob.size / (1024 * 1024);
                if (import.meta.env.DEV)
                    console.log(
                        `Compressed: ${sizeMB.toFixed(2)}MB → ${compressedSizeMB.toFixed(2)}MB (${((1 - compressedSizeMB / sizeMB) * 100).toFixed(0)}% reduction)`
                    );
                resolve(compressedBlob);
            };

            recorder.onerror = (e) => {
                audioCtx.close();
                outputCtx.close();
                console.warn('Compression failed, using original:', e);
                resolve(blob); // Fallback to original
            };

            // Start recording and play the audio
            recorder.start();
            outputSource.start();

            // Stop after the audio duration
            const duration = renderedBuffer.duration * 1000;
            setTimeout(() => {
                if (recorder.state === 'recording') {
                    recorder.stop();
                }
            }, duration + 100);
        });
    } catch (error) {
        console.warn('Audio compression failed, using original file:', error);
        return blob;
    }
};
