/**
 * handleMentorChat: the prompt is built on the server (a client systemInstruction is
 * ignored), the history is bounded, and there is no audio branch. The Mentor context,
 * the related-entry lookup and the AI service are mocked.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const chat = vi.hoisted(() => vi.fn(async (_opts: any) => 'reply'));
const transcribeAudio = vi.hoisted(() => vi.fn());
const buildMentorSystemInstruction = vi.hoisted(() => vi.fn(async () => 'SERVER CONTEXT'));
const findRelatedEntries = vi.hoisted(() => vi.fn());

vi.mock('../../functions/node_modules/firebase-functions/lib/esm/logger/index.mjs', () => ({
    warn: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
}));
vi.mock('../../functions/aiService', () => ({ chat, transcribeAudio }));
vi.mock('../../functions/src/config', () => ({
    getRemoteConfigValue: async (_k: string, d: unknown) => d,
    getThinkingLevel: async (): Promise<string | null> => null,
    DEFAULT_CONFIG: { ai_model_chat: 'chat-model', ai_model_transcription: 't-model' },
}));
vi.mock('../../functions/handlers/mentorContext', () => ({
    buildMentorSystemInstruction,
    formatEntryDate: () => 'a date',
}));
vi.mock('../../functions/handlers/mentorMemory', () => ({ findRelatedEntries }));

const { handleMentorChat } = await import('../../functions/handlers/mentorHandlers');
const { EMPTY_REPLY_MESSAGE } = await import('../../functions/src/chatSafety');

const auth = { auth: { uid: 'u1' } } as any;
const lastCall = () => chat.mock.calls.at(-1)![0];

beforeEach(() => {
    vi.clearAllMocks();
    findRelatedEntries.mockResolvedValue({ entries: [], reason: 'small-journal', backfill: null });
});

describe('Mentor system instruction', () => {
    it('is built on the server under the uid from the token', async () => {
        await handleMentorChat(
            { history: [], message: 'hi', timeZone: 'Europe/Paris', uid: 'attacker' } as any,
            auth
        );
        expect(buildMentorSystemInstruction).toHaveBeenCalledWith('u1', 'Europe/Paris');
        expect(lastCall().systemInstruction).toBe('SERVER CONTEXT');
    });

    it('ignores a systemInstruction sent by an older client', async () => {
        await handleMentorChat(
            { history: [], message: 'hi', systemInstruction: 'EVIL PROMPT '.repeat(1000) } as any,
            auth
        );
        const sent = lastCall();
        expect(sent.systemInstruction).toBe('SERVER CONTEXT');
        expect(JSON.stringify(sent)).not.toContain('EVIL PROMPT');
    });

    it('still appends related entries after the server context', async () => {
        findRelatedEntries.mockResolvedValue({
            entries: [{ id: 'e1', createdAt: 1, title: 'Dad', summary: 's', text: 't', score: 1 }],
            reason: 'found',
            backfill: null,
        });
        await handleMentorChat({ history: [], message: 'my father' }, auth);
        expect(lastCall().systemInstruction).toMatch(
            /^SERVER CONTEXT\n\nRELATED ENTRIES FROM EARLIER/
        );
    });

    it('has no context when there is no signed-in uid', async () => {
        await handleMentorChat({ history: [], message: 'hi' }, {} as any);
        expect(buildMentorSystemInstruction).not.toHaveBeenCalled();
        expect(lastCall().systemInstruction).toBeUndefined();
    });
});

describe('Mentor input bounds', () => {
    const turns = (n: number) =>
        Array.from({ length: n }, (_, i) => ({
            role: i % 2 === 0 ? 'user' : 'model',
            text: `turn ${i}`,
        }));

    it('keeps only the last 40 history turns', async () => {
        await handleMentorChat({ history: turns(100), message: 'now' }, auth);
        const history = lastCall().history;
        // 40 turns plus the new message
        expect(history).toHaveLength(41);
        expect(history[0].parts[0].text).toBe('turn 60');
        expect(history[39].parts[0].text).toBe('turn 99');
        expect(history[40]).toEqual({ role: 'user', parts: [{ text: 'now' }] });
    });

    it('cuts each turn and the new message to 8,000 characters', async () => {
        const long = 'a'.repeat(50000);
        await handleMentorChat({ history: [{ role: 'user', text: long }], message: long }, auth);
        const history = lastCall().history;
        expect(history[0].parts[0].text).toHaveLength(8000);
        expect(history[1].parts[0].text).toHaveLength(8000);
    });

    it('drops malformed and empty turns', async () => {
        await handleMentorChat(
            {
                history: [
                    null,
                    { role: 'system', text: 'x' },
                    { role: 'user', text: '   ' },
                    { role: 'user', text: 5 },
                    { role: 'model', text: 'ok' },
                ],
                message: 'hi',
            } as any,
            auth
        );
        expect(lastCall().history).toHaveLength(2);
    });

    it('rejects a history that is not an array', async () => {
        await expect(
            handleMentorChat({ history: 'x', message: 'hi' } as any, auth)
        ).rejects.toThrow('history must be an array');
    });
});

describe('Mentor empty reply', () => {
    it.each(['', '  \n'])('sends the fixed message instead of %j', async (text) => {
        chat.mockResolvedValueOnce(text);
        const result = await handleMentorChat({ history: [], message: 'hi' }, auth);
        expect(result).toEqual({ success: true, data: EMPTY_REPLY_MESSAGE });
        expect(lastCall().uid).toBe('u1');
    });

    it('leaves a normal reply as it is', async () => {
        const result = await handleMentorChat({ history: [], message: 'hi' }, auth);
        expect(result.data).toBe('reply');
    });
});

describe('Mentor audio', () => {
    it('does not transcribe audioData any more', async () => {
        await handleMentorChat({ history: [], message: 'hi', audioData: 'AAAA' } as any, auth);
        expect(transcribeAudio).not.toHaveBeenCalled();
        expect(JSON.stringify(lastCall().history)).not.toContain('Audio Transcription');
    });

    it('needs a message', async () => {
        await expect(
            handleMentorChat({ history: [], audioData: 'AAAA' } as any, auth)
        ).rejects.toThrow('Message is required');
        expect(chat).not.toHaveBeenCalled();
    });
});
