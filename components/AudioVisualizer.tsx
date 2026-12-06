import React, { useEffect, useRef } from 'react';

interface AudioVisualizerProps {
    isRecording: boolean;
    analyser?: AnalyserNode | null;
    strokeColor?: string;
    mode?: 'wave' | 'bar' | 'circle' | 'orb' | 'organic';
}

const AudioVisualizer: React.FC<AudioVisualizerProps> = ({
    isRecording,
    analyser,
    strokeColor = '#a18072',
    mode = 'wave',
}) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const requestRef = useRef<number | null>(null);
    const [isVisible, setIsVisible] = React.useState(true);
    const lastFrameTimeRef = useRef<number>(0);

    // Optimization 1: Intersection Observer to pause when not visible
    useEffect(() => {
        const observer = new IntersectionObserver(
            ([entry]) => {
                setIsVisible(entry.isIntersecting);
            },
            { threshold: 0.01 }
        );

        if (canvasRef.current) observer.observe(canvasRef.current);
        return () => observer.disconnect();
    }, []);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas || !isVisible) return; // Stop loop completely if hidden

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const dpr = window.devicePixelRatio || 1;
        const rect = canvas.getBoundingClientRect();
        canvas.width = rect.width * dpr;
        canvas.height = rect.height * dpr;

        const width = canvas.width;
        const height = canvas.height;
        const centerY = height / 2;
        const centerX = width / 2;

        const dataArray = analyser ? new Uint8Array(analyser.frequencyBinCount) : null;
        let phase = 0;

        const waves = [
            { alpha: 1.0, speed: 1.0, freq: 1.0, amp: 1.0 },
            { alpha: 0.5, speed: 0.7, freq: 0.8, amp: 0.7 },
            { alpha: 0.2, speed: 0.5, freq: 1.2, amp: 0.4 },
        ];

        const animate = (time: number) => {
            requestRef.current = requestAnimationFrame(animate);

            // Optimization 2: Throttle idle state to 30fps to save CPU
            if (!isRecording) {
                const delta = time - lastFrameTimeRef.current;
                if (delta < 33) return; // ~30fps
                lastFrameTimeRef.current = time;
            }

            ctx.clearRect(0, 0, width, height);

            if (!isRecording) {
                // Restore Original Undulating Aesthetic
                phase += 0.05;
                ctx.beginPath();
                ctx.strokeStyle = strokeColor;
                ctx.lineWidth = 2 * dpr;
                ctx.globalAlpha = 0.4;

                for (let x = 0; x <= width; x += 15) {
                    const y = centerY + Math.sin(x * 0.01 + phase) * (10 * dpr);
                    if (x === 0) ctx.moveTo(x, y);
                    else ctx.lineTo(x, y);
                }
                // Ensure path reaches absolute right edge
                ctx.lineTo(width, centerY + Math.sin(width * 0.01 + phase) * (10 * dpr));
                ctx.stroke();
                ctx.globalAlpha = 1.0;
                return;
            }

            if (analyser && dataArray) {
                // Live Recording Visuals (unthrottled for smoothness)
                if (mode === 'wave') {
                    analyser.getByteFrequencyData(dataArray);
                    const range = Math.floor(dataArray.length * 0.3);
                    let sum = 0;
                    for (let i = 0; i < range; i += 2) sum += dataArray[i];
                    const volume = (sum * 2) / range;
                    const normVol = Math.max(0.1, volume / 200);
                    phase += 0.15;
                    const maxAmp = height / 3;

                    for (let wIndex = 0; wIndex < 3; wIndex++) {
                        const w = waves[wIndex];
                        ctx.beginPath();
                        ctx.strokeStyle = strokeColor;
                        ctx.lineWidth = 3 * dpr;
                        ctx.globalAlpha = w.alpha;
                        const wavePhase = phase * w.speed;
                        const waveAmp = maxAmp * normVol * w.amp;
                        for (let x = 0; x <= width; x += 10) {
                            const scaledX = x * 0.005 * w.freq;
                            const y = centerY + Math.sin(scaledX + wavePhase) * waveAmp;
                            if (x === 0) ctx.moveTo(x, y);
                            else ctx.lineTo(x, y);
                        }
                        // Ensure path reaches absolute right edge
                        ctx.lineTo(
                            width,
                            centerY + Math.sin(width * 0.005 * w.freq + wavePhase) * waveAmp
                        );
                        ctx.stroke();
                    }
                    ctx.globalAlpha = 1.0;
                } else if (mode === 'orb') {
                    analyser.getByteFrequencyData(dataArray);
                    const radius = 50 * dpr;
                    ctx.beginPath();
                    ctx.arc(centerX, centerY, radius * 0.8, 0, 2 * Math.PI);
                    ctx.fillStyle = strokeColor;
                    ctx.shadowBlur = 20 * dpr;
                    ctx.shadowColor = strokeColor;
                    ctx.fill();
                    ctx.shadowBlur = 0;
                    const bars = 40;
                    const step = (Math.PI * 2) / bars;
                    ctx.strokeStyle = strokeColor;
                    ctx.lineWidth = 2 * dpr;
                    ctx.beginPath();
                    for (let i = 0; i < bars; i++) {
                        const barHeight = (dataArray[i * 4] / 255) * (50 * dpr);
                        const angle = i * step;
                        ctx.moveTo(
                            centerX + Math.cos(angle) * radius,
                            centerY + Math.sin(angle) * radius
                        );
                        ctx.lineTo(
                            centerX + Math.cos(angle) * (radius + barHeight),
                            centerY + Math.sin(angle) * (radius + barHeight)
                        );
                    }
                    ctx.stroke();
                } else if (mode === 'organic') {
                    // New "Breathing Ink" / "Soft Pulse" Mode
                    analyser.getByteFrequencyData(dataArray);

                    // Calculate smoothed volume
                    let sum = 0;
                    // Wider range for fuller sound capture
                    const vocalRange = Math.floor(dataArray.length * 0.5);
                    for (let i = 0; i < vocalRange; i++) {
                        sum += dataArray[i];
                    }
                    const average = sum / vocalRange;
                    // BALANCED sensitivity: between original (255) and intense (140)
                    const volume = Math.min(1.0, Math.max(0, average / 180));

                    const radius = 60 * dpr;
                    // BALANCED breathing range: between original (20) and intense (45)
                    const breathe = volume * 32 * dpr;

                    // 1. Soft Glow (Background)
                    ctx.beginPath();
                    ctx.arc(centerX, centerY, radius + breathe * 1.3, 0, 2 * Math.PI);
                    ctx.fillStyle = strokeColor;
                    ctx.globalAlpha = 0.12;
                    ctx.fill();

                    // 2. Outer Ring (Echo) - Moderate dynamic width
                    ctx.beginPath();
                    ctx.arc(centerX, centerY, radius + breathe + 12 * dpr, 0, 2 * Math.PI);
                    ctx.strokeStyle = strokeColor;
                    ctx.lineWidth = (1 + volume * 2) * dpr;
                    ctx.globalAlpha = 0.3 + volume * 0.3;
                    ctx.stroke();

                    // 3. Core "Ink Drop" - Moderate glow
                    ctx.beginPath();
                    ctx.arc(centerX, centerY, radius + breathe * 0.55, 0, 2 * Math.PI);
                    ctx.fillStyle = strokeColor;
                    ctx.globalAlpha = 0.85;
                    ctx.shadowBlur = (18 + volume * 20) * dpr;
                    ctx.shadowColor = strokeColor;
                    ctx.fill();
                    ctx.shadowBlur = 0;

                    // Reset alpha
                    ctx.globalAlpha = 1.0;
                } else if (mode === 'circle') {
                    analyser.getByteTimeDomainData(dataArray);
                    let sum = 0;
                    for (let i = 0; i < dataArray.length; i += 4)
                        sum += Math.abs(dataArray[i] - 128);
                    const scale = 1 + (sum * 4) / dataArray.length / 30;
                    ctx.beginPath();
                    ctx.arc(centerX, centerY, 40 * dpr * scale, 0, 2 * Math.PI);
                    ctx.strokeStyle = strokeColor;
                    ctx.lineWidth = 2 * dpr;
                    ctx.stroke();
                    ctx.beginPath();
                    ctx.arc(centerX, centerY, 35 * dpr * scale, 0, 2 * Math.PI);
                    ctx.fillStyle = strokeColor;
                    ctx.globalAlpha = 0.2;
                    ctx.fill();
                    ctx.globalAlpha = 1.0;
                } else if (mode === 'bar') {
                    analyser.getByteFrequencyData(dataArray);
                    const barCount = 32;
                    const barWidth = (width / barCount) * 0.8;
                    const gap = (width / barCount) * 0.2;
                    ctx.fillStyle = strokeColor;
                    ctx.beginPath();
                    for (let i = 0; i < barCount; i++) {
                        const barHeight =
                            (dataArray[i * Math.floor(dataArray.length / barCount)] / 255) * height;
                        ctx.roundRect(
                            i * (barWidth + gap) + gap / 2,
                            height - barHeight,
                            barWidth,
                            barHeight,
                            4 * dpr
                        );
                    }
                    ctx.fill();
                }
            }
        };

        requestRef.current = requestAnimationFrame(animate);

        return () => {
            if (requestRef.current) cancelAnimationFrame(requestRef.current);
        };
    }, [isRecording, analyser, strokeColor, mode, isVisible]);

    return <canvas ref={canvasRef} className="w-full h-full" />;
};

export default AudioVisualizer;
