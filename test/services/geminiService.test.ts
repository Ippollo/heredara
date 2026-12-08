import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
    analyzeEntry,
    analyzeTranscript,
    transcribeEntry,
    generateMemoryScape,
    getBiographerAnalysis,
    semanticSearch,
    mentorChat,
} from '../../services/geminiService';
import * as firebaseConfig from '../../services/firebaseConfig';
import * as dbService from '../../services/dbService';
import * as audioUtils from '../../services/audioUtils';

// Mock Firebase config
vi.mock('../../services/firebaseConfig', () => ({
    processAIRequest: vi.fn(),
    auth: {
        currentUser: { uid: 'test-user-123' },
    },
}));

// Mock dbService
vi.mock('../../services/dbService', () => ({
    getProfilePhoto: vi.fn(),
}));

// Mock audioUtils
vi.mock('../../services/audioUtils', () => ({
    blobToBase64: vi.fn(),
}));

describe('geminiService', () => {
    const mockImageBlob = new Blob(['test image'], { type: 'image/jpeg' });

    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(audioUtils.blobToBase64).mockResolvedValue('base64-encoded-data');
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    describe('analyzeEntry (text entries)', () => {
        it('successfully analyzes text entry', async () => {
            const mockResponse = {
                data: {
                    success: true,
                    data: {
                        transcription: 'Written journal entry',
                        summary: 'A written reflection',
                        title: 'Written Thoughts',
                        mood: 'calm',
                        tags: ['writing'] as string[],
                        insights: [] as any[],
                    },
                },
            };

            vi.mocked(firebaseConfig.processAIRequest).mockResolvedValue(mockResponse as any);

            const result = await analyzeEntry('Written journal entry');

            expect(firebaseConfig.processAIRequest).toHaveBeenCalledWith(
                expect.objectContaining({
                    action: 'analyzeEntry',
                    input: 'Written journal entry',
                    isAudio: false,
                })
            );

            expect(result.transcription).toBe('Written journal entry');
        });

        it('includes prompt context when provided', async () => {
            vi.mocked(firebaseConfig.processAIRequest).mockResolvedValue({
                data: { success: true, data: {} },
            } as any);

            await analyzeEntry('Prompted entry', 'What are you grateful for today?');

            expect(firebaseConfig.processAIRequest).toHaveBeenCalledWith(
                expect.objectContaining({
                    action: 'analyzeEntry',
                    promptContext: 'What are you grateful for today?',
                })
            );
        });

        it('throws when AI request fails', async () => {
            const mockError = {
                data: {
                    success: false,
                    error: 'AI service unavailable',
                },
            };

            vi.mocked(firebaseConfig.processAIRequest).mockResolvedValue(mockError as any);

            // A failure must throw, never come back as a fake result
            await expect(analyzeEntry('My typed words')).rejects.toThrow(
                /analysis failed.*AI service unavailable/i
            );
        });

        it('throws for a text entry when AI request fails', async () => {
            vi.mocked(firebaseConfig.processAIRequest).mockRejectedValue(new Error('offline'));

            await expect(analyzeEntry('My typed words')).rejects.toThrow(/offline/);
        });
    });

    describe('recordings: transcribeEntry and analyzeTranscript', () => {
        it('transcribeEntry sends only the entry id, never audio data', async () => {
            vi.mocked(firebaseConfig.processAIRequest).mockResolvedValue({
                data: { success: true, data: { transcription: 'What I said.' } },
            } as any);

            const text = await transcribeEntry('entry-1');

            expect(text).toBe('What I said.');
            const sent = vi.mocked(firebaseConfig.processAIRequest).mock.calls[0][0];
            expect(sent).toEqual({ action: 'transcribeEntry', entryId: 'entry-1' });
            expect(audioUtils.blobToBase64).not.toHaveBeenCalled();
        });

        it('transcribeEntry keeps the error code, so a missing recording can be told apart', async () => {
            vi.mocked(firebaseConfig.processAIRequest).mockRejectedValue(
                Object.assign(new Error('not found'), { code: 'functions/not-found' })
            );

            await expect(transcribeEntry('entry-1')).rejects.toMatchObject({
                code: 'functions/not-found',
            });
        });

        it('analyzeTranscript sends the transcript text and prompt', async () => {
            const analysis = {
                summary: 'You walked.',
                title: 'River Walk',
                mood: 'Calm',
                tags: [] as string[],
                insights: [] as any[],
            };
            vi.mocked(firebaseConfig.processAIRequest).mockResolvedValue({
                data: { success: true, data: analysis },
            } as any);

            const result = await analyzeTranscript('I walked along the river.', 'A walk?');

            expect(result).toEqual(analysis);
            expect(firebaseConfig.processAIRequest).toHaveBeenCalledWith({
                action: 'analyzeTranscript',
                transcription: 'I walked along the river.',
                promptContext: 'A walk?',
            });
        });

        it('analyzeTranscript throws when the call fails', async () => {
            vi.mocked(firebaseConfig.processAIRequest).mockRejectedValue(
                new Error('Network error')
            );

            await expect(analyzeTranscript('words')).rejects.toThrow(
                /analysis failed.*Network error/i
            );
        });
    });

    describe('generateMemoryScape', () => {
        const mockEntry = {
            id: 'entry-123',
            createdAt: Date.now(),
            transcription: 'A beautiful day at the beach',
            title: 'Beach Day',
            mood: 'joyful',
            tags: ['beach', 'nature'] as string[],
            insights: [] as any[],
            isProcessing: false,
        };

        it('successfully generates memory scape image', async () => {
            const mockImageData = 'aW1hZ2UtZGF0YQ==';
            const mockResponse = {
                data: {
                    success: true,
                    data: {
                        data: mockImageData,
                        mimeType: 'image/png',
                    },
                },
            };

            vi.mocked(firebaseConfig.processAIRequest).mockResolvedValue(mockResponse as any);
            vi.mocked(dbService.getProfilePhoto).mockResolvedValue({
                metadata: { expression: 'neutral', createdAt: Date.now() },
                blob: mockImageBlob,
            } as any);

            const result = await generateMemoryScape(mockEntry);

            expect(firebaseConfig.processAIRequest).toHaveBeenCalledWith(
                expect.objectContaining({
                    action: 'generateMemoryScape',
                    entry: { title: 'Beach Day', summary: undefined, mood: 'joyful' },
                })
            );

            expect(result).toBeInstanceOf(Blob);
        });

        it('sends the one profile photo when there is one', async () => {
            const mockResponse = {
                data: {
                    success: true,
                    data: {
                        data: 'aW1hZ2UtZGF0YQ==',
                        mimeType: 'image/png',
                    },
                },
            };

            vi.mocked(firebaseConfig.processAIRequest).mockResolvedValue(mockResponse as any);
            vi.mocked(dbService.getProfilePhoto).mockResolvedValue({
                metadata: { expression: 'neutral', createdAt: Date.now() },
                blob: mockImageBlob,
            } as any);

            await generateMemoryScape(mockEntry);

            expect(dbService.getProfilePhoto).toHaveBeenCalledTimes(1);
            expect(firebaseConfig.processAIRequest).toHaveBeenCalledWith(
                expect.objectContaining({
                    action: 'generateMemoryScape',
                    identityImage: { mimeType: 'image/jpeg', data: 'base64-encoded-data' },
                })
            );
        });

        it('works without identity image', async () => {
            const mockResponse = {
                data: {
                    success: true,
                    data: {
                        data: 'aW1hZ2UtZGF0YQ==',
                        mimeType: 'image/png',
                    },
                },
            };

            vi.mocked(firebaseConfig.processAIRequest).mockResolvedValue(mockResponse as any);
            vi.mocked(dbService.getProfilePhoto).mockResolvedValue(undefined);

            const result = await generateMemoryScape(mockEntry);

            expect(result).toBeInstanceOf(Blob);
            expect(firebaseConfig.processAIRequest).toHaveBeenCalledWith(
                expect.objectContaining({
                    action: 'generateMemoryScape',
                })
            );
        });

        it('sends only the chosen style, and no refinement or slider values', async () => {
            const mockResponse = {
                data: {
                    success: true,
                    data: {
                        data: 'aW1hZ2UtZGF0YQ==',
                        mimeType: 'image/png',
                    },
                },
            };

            vi.mocked(firebaseConfig.processAIRequest).mockResolvedValue(mockResponse as any);
            vi.mocked(dbService.getProfilePhoto).mockResolvedValue(undefined);

            await generateMemoryScape(mockEntry, 'oil painting');

            const sent = vi.mocked(firebaseConfig.processAIRequest).mock.calls[0][0] as any;
            expect(sent).toEqual({
                action: 'generateMemoryScape',
                entry: { title: 'Beach Day', summary: undefined, mood: 'joyful' },
                identityImage: undefined,
                styleOptions: { medium: 'oil painting' },
            });
        });

        it('uses 35mm film when no style is given', async () => {
            const mockResponse = {
                data: {
                    success: true,
                    data: {
                        data: 'aW1hZ2UtZGF0YQ==',
                        mimeType: 'image/png',
                    },
                },
            };

            vi.mocked(firebaseConfig.processAIRequest).mockResolvedValue(mockResponse as any);
            vi.mocked(dbService.getProfilePhoto).mockResolvedValue(undefined);

            await generateMemoryScape(mockEntry);

            expect(firebaseConfig.processAIRequest).toHaveBeenCalledWith(
                expect.objectContaining({ styleOptions: { medium: '35mm film' } })
            );
        });
    });

    describe('generateMemoryScape additional cases', () => {
        const mockEntry = {
            id: 'entry-123',
            createdAt: Date.now(),
            transcription: 'A beautiful day at the beach',
            title: 'Beach Day',
            mood: 'joyful',
            tags: ['beach', 'nature'] as string[],
            insights: [] as any[],
            isProcessing: false,
        };

        it('throws error when image generation fails', async () => {
            const mockError = {
                data: {
                    success: false,
                    error: 'Image generation failed',
                },
            };

            vi.mocked(firebaseConfig.processAIRequest).mockResolvedValue(mockError as any);
            vi.mocked(dbService.getProfilePhoto).mockResolvedValue(undefined);

            await expect(generateMemoryScape(mockEntry)).rejects.toThrow('Image generation failed');
        });
    });

    describe('error handling and retries', () => {
        it('surfaces the server error message when analysis fails', async () => {
            const mockError = {
                data: {
                    success: false,
                    error: 'Test error',
                },
            };

            vi.mocked(firebaseConfig.processAIRequest).mockResolvedValue(mockError as any);

            await expect(analyzeEntry('My typed words')).rejects.toThrow(/Test error/);
            expect(firebaseConfig.processAIRequest).toHaveBeenCalled();
        });
    });

    describe('failures are thrown, not hidden', () => {
        beforeEach(() => {
            vi.spyOn(console, 'error').mockImplementation(() => {});
        });

        it('getBiographerAnalysis throws when the call fails (no stand-in prompt)', async () => {
            vi.mocked(firebaseConfig.processAIRequest).mockRejectedValue(new Error('down'));
            await expect(getBiographerAnalysis([])).rejects.toThrow('down');
        });

        it('getBiographerAnalysis throws when the function reports an error', async () => {
            vi.mocked(firebaseConfig.processAIRequest).mockResolvedValue({
                data: { success: false, error: 'bad' },
            } as any);
            await expect(getBiographerAnalysis([])).rejects.toThrow('bad');
        });

        it('semanticSearch throws when the call fails (not an empty result)', async () => {
            vi.mocked(firebaseConfig.processAIRequest).mockRejectedValue(new Error('down'));
            await expect(semanticSearch('family', [])).rejects.toThrow('down');
        });

        it('semanticSearch returns the matching ids on success', async () => {
            vi.mocked(firebaseConfig.processAIRequest).mockResolvedValue({
                data: { success: true, data: { matchingIds: ['a', 'b'] } },
            } as any);
            expect(await semanticSearch('family', [])).toEqual(['a', 'b']);
        });
    });

    describe('mentorChat', () => {
        it('sends the history, message and time zone, and no system instruction', async () => {
            vi.mocked(firebaseConfig.processAIRequest).mockResolvedValue({
                data: { success: true, data: 'a reply' },
            } as any);

            const reply = await mentorChat([{ role: 'user', text: 'hi' }], 'hello again');

            expect(reply).toBe('a reply');
            const sent = vi.mocked(firebaseConfig.processAIRequest).mock.calls[0][0] as any;
            expect(sent).toEqual(
                expect.objectContaining({
                    action: 'mentorChat',
                    history: [{ role: 'user', text: 'hi' }],
                    message: 'hello again',
                })
            );
            expect(sent).not.toHaveProperty('systemInstruction');
            expect(sent).not.toHaveProperty('audioData');
        });
    });

    describe('timeouts', () => {
        afterEach(() => {
            vi.useRealTimers();
        });

        it('waits past 90 s for a model call and fails with a plain message at 540 s', async () => {
            vi.useFakeTimers();
            vi.mocked(firebaseConfig.processAIRequest).mockReturnValue(new Promise(() => {}));
            let outcome: unknown = 'pending';
            mentorChat([], 'hi').catch((e) => (outcome = e));

            await vi.advanceTimersByTimeAsync(300000);
            expect(outcome).toBe('pending');

            await vi.advanceTimersByTimeAsync(240000);
            expect((outcome as Error).message).toMatch(/taking too long/);
        });
    });
});
