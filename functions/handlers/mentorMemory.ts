/**
 * Mentor memory: lets the Mentor recall older journal entries.
 *
 * Each finished, readable entry gets one embedding (a list of numbers that captures what
 * it is about), stored server-side at users/{uid}/mentorMemory/{entryId}. On a Mentor
 * turn in a journal with more than MIN_ENTRIES_FOR_RETRIEVAL usable entries, the user's
 * words are embedded too, and the closest entries (cosine similarity) are returned as
 * short items for the Mentor's context. Per turn that is one small embedding call and
 * one read of the stored vectors; no model reads the journal.
 *
 * - The onEntryChange trigger writes an entry's embedding when it is analyzed or edited,
 *   and deletes it when the entry is deleted or stops being usable (syncEntryMemory).
 * - Entries from before this existed are backfilled during Mentor turns, a batch per
 *   turn; the `_state` doc records the last complete check, which is redone weekly.
 * - Everything is under users/{uid}, so deleteAllUserData's recursiveDelete of
 *   users/{uid} removes it with the account. Writes check that the account still exists.
 * - Results are always re-checked against the entry documents, so a failed, processing
 *   or unreadable (old encrypted) entry never reaches the Mentor.
 *
 * Logs carry the uid and counts only, never entry text.
 */

import { createHash } from 'crypto';
import { getFirestore } from 'firebase-admin/firestore';
import * as logger from 'firebase-functions/logger';
import * as aiService from '../aiService';
import { userAccountExists } from '../accountDeletion';
import { getRemoteConfigValue } from '../src/config';
import { isUsableEntry } from './profileRefreshRules';

export const MEMORY_COLLECTION = 'mentorMemory';
export const STATE_DOC_ID = '_state';
/**
 * Retrieval runs only when the journal has more usable entries than this. Once a core
 * profile exists (3 usable entries) the Mentor's context holds no individual entries,
 * so recall is needed from there on.
 */
export const MIN_ENTRIES_FOR_RETRIEVAL = 3;
export const MAX_RELATED_ENTRIES = 5;
/** Matches weaker than this are left out, so small talk brings back nothing. */
export const MIN_SIMILARITY = 0.5;
export const EMBEDDING_DIMENSIONS = 256;
export const DEFAULT_EMBEDDING_MODEL = 'gemini-embedding-001';
/**
 * Embeddings written per Mentor turn while old entries are backfilled. The backfill is
 * awaited with the reply, so this stays small enough not to slow a reply noticeably.
 */
export const BACKFILL_BATCH_SIZE = 50;
export const BACKFILL_RECHECK_MS = 7 * 24 * 60 * 60 * 1000;
const BACKFILL_CONCURRENCY = 10;
const WRITE_BATCH_SIZE = 400;
const ENTRY_TEXT_CHARS = 2000;
const QUERY_CHARS = 1500;
const SUMMARY_CHARS = 300;
/**
 * How much of each related entry's own text the Mentor gets, by rank. Names and details
 * often sit deep in an entry, so the closest matches carry most or all of their text.
 * At most 14,000 characters in all (about 3,500 tokens).
 */
export const RELATED_TEXT_CHARS = [4000, 4000, 4000, 1000, 1000];

type EntryData = Record<string, any>;

export interface RelatedEntry {
    id: string;
    createdAt: number;
    title: string;
    summary: string;
    /** The entry's own words, cut to RELATED_TEXT_CHARS for its rank. */
    text: string;
    score: number;
}

export interface RelatedEntriesResult {
    entries: RelatedEntry[];
    reason: 'no-query' | 'small-journal' | 'no-memory' | 'no-match' | 'found' | 'error';
    /** Backfill work started this turn. It never rejects; the caller awaits it. */
    backfill: Promise<void> | null;
}

const userDoc = (uid: string) => getFirestore().collection('users').doc(uid);
const memoryCollection = (uid: string) => userDoc(uid).collection(MEMORY_COLLECTION);
const entriesCollection = (uid: string) => userDoc(uid).collection('entries');

/** The embedding model (Remote Config `ai_model_embedding`, optional). */
export async function getEmbeddingModel(): Promise<string> {
    return String(await getRemoteConfigValue('ai_model_embedding', DEFAULT_EMBEDDING_MODEL));
}

/** The text an entry is embedded from: title, summary, tags and the start of the text. */
export function entryMemoryText(entry: EntryData): string {
    const tags = Array.isArray(entry.tags) ? entry.tags.join(', ') : '';
    return [
        entry.title || '',
        entry.summary || '',
        tags ? `Tags: ${tags}` : '',
        String(entry.transcription || '').slice(0, ENTRY_TEXT_CHARS),
    ]
        .filter(Boolean)
        .join('\n');
}

/** Changes when the entry's text, the model or the size changes, so it is re-embedded. */
export function memoryHash(model: string, text: string): string {
    return createHash('sha256').update(`${model}|${EMBEDDING_DIMENSIONS}|${text}`).digest('hex');
}

export function cosineSimilarity(a: number[], b: number[]): number {
    if (a.length === 0 || a.length !== b.length) return 0;
    let dot = 0;
    let normA = 0;
    let normB = 0;
    for (let i = 0; i < a.length; i++) {
        dot += a[i] * b[i];
        normA += a[i] * a[i];
        normB += b[i] * b[i];
    }
    if (!normA || !normB) return 0;
    return dot / Math.sqrt(normA * normB);
}

async function embed(
    model: string,
    text: string,
    taskType: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY'
): Promise<number[]> {
    const values = await aiService.embedText({
        model,
        text,
        taskType,
        outputDimensionality: EMBEDDING_DIMENSIONS,
    });
    if (values.length !== EMBEDDING_DIMENSIONS) {
        throw new Error(`Unexpected embedding size ${values.length}`);
    }
    return values;
}

function memoryDoc(model: string, text: string, embedding: number[], now: number) {
    return {
        embedding,
        textHash: memoryHash(model, text),
        model,
        dims: EMBEDDING_DIMENSIONS,
        updatedAt: now,
    };
}

function isCurrentVector(data: EntryData, model: string): boolean {
    return (
        data.model === model &&
        Array.isArray(data.embedding) &&
        data.embedding.length === EMBEDDING_DIMENSIONS
    );
}

/**
 * Keep one entry's memory in step with the entry (called by onEntryChange after a
 * relevant write). A usable entry is embedded unless its text is unchanged; an entry
 * that was deleted or is no longer usable loses its memory doc.
 */
export async function syncEntryMemory(
    uid: string,
    entryId: string,
    after: EntryData | undefined | null,
    now: number = Date.now()
): Promise<'written' | 'unchanged' | 'deleted' | 'account-gone'> {
    const ref = memoryCollection(uid).doc(entryId);
    if (!isUsableEntry(after)) {
        await ref.delete();
        return 'deleted';
    }
    const model = await getEmbeddingModel();
    const text = entryMemoryText(after as EntryData);
    const existing = await ref.get();
    if (existing.exists && existing.data()?.textHash === memoryHash(model, text)) {
        return 'unchanged';
    }
    const embedding = await embed(model, text, 'RETRIEVAL_DOCUMENT');
    if (!(await userAccountExists(uid))) return 'account-gone';
    await ref.set(memoryDoc(model, text, embedding, now));
    return 'written';
}

/**
 * Embed usable entries that have no current memory and remove memory of entries that
 * are gone or unusable. At most BACKFILL_BATCH_SIZE embeddings per call; `_state` is
 * written once nothing is left. Never rejects.
 */
async function runBackfill(
    uid: string,
    model: string,
    usableEntries: Map<string, EntryData>,
    storedHashes: Map<string, string | undefined>,
    now: number
): Promise<void> {
    try {
        const orphans = [...storedHashes.keys()].filter((id) => !usableEntries.has(id));
        const missing = [...usableEntries].filter(
            ([id, entry]) => storedHashes.get(id) !== memoryHash(model, entryMemoryText(entry))
        );
        const batch = missing.slice(0, BACKFILL_BATCH_SIZE);

        const written: Array<[string, ReturnType<typeof memoryDoc>]> = [];
        let failed = 0;
        for (let i = 0; i < batch.length && failed === 0; i += BACKFILL_CONCURRENCY) {
            const results = await Promise.allSettled(
                batch.slice(i, i + BACKFILL_CONCURRENCY).map(async ([id, entry]) => {
                    const text = entryMemoryText(entry);
                    const embedding = await embed(model, text, 'RETRIEVAL_DOCUMENT');
                    return [id, memoryDoc(model, text, embedding, now)] as [
                        string,
                        ReturnType<typeof memoryDoc>,
                    ];
                })
            );
            for (const result of results) {
                if (result.status === 'fulfilled') written.push(result.value);
                else failed++; // e.g. quota: stop here and continue on a later turn
            }
        }

        const complete = failed === 0 && missing.length <= BACKFILL_BATCH_SIZE;
        if (written.length === 0 && orphans.length === 0 && !complete) return;
        if (!(await userAccountExists(uid))) return;

        const db = getFirestore();
        const col = memoryCollection(uid);
        const ops: Array<(b: FirebaseFirestore.WriteBatch) => void> = [
            ...written.map(([id, data]) => (b: FirebaseFirestore.WriteBatch) => {
                b.set(col.doc(id), data);
            }),
            ...orphans.map((id) => (b: FirebaseFirestore.WriteBatch) => {
                b.delete(col.doc(id));
            }),
        ];
        if (complete) {
            ops.push((b) => {
                b.set(col.doc(STATE_DOC_ID), { model, checkedAt: now });
            });
        }
        for (let i = 0; i < ops.length; i += WRITE_BATCH_SIZE) {
            const writeBatch = db.batch();
            for (const op of ops.slice(i, i + WRITE_BATCH_SIZE)) op(writeBatch);
            await writeBatch.commit();
        }

        logger.info('[MentorMemory] Backfill', {
            uid,
            written: written.length,
            removed: orphans.length,
            remaining: missing.length - written.length,
            failed,
            complete,
        });
    } catch (error: any) {
        logger.warn('[MentorMemory] Backfill failed', { uid, error: error?.message });
    }
}

function clip(value: unknown, max: number): string {
    const text = String(value || '')
        .replace(/\s+/g, ' ')
        .trim();
    return text.length > max ? `${text.slice(0, max).trimEnd()}…` : text;
}

function toRelatedEntry(id: string, entry: EntryData, score: number, rank: number): RelatedEntry {
    return {
        id,
        createdAt: typeof entry.createdAt === 'number' ? entry.createdAt : 0,
        title: clip(entry.title, 120) || 'Untitled',
        summary: clip(entry.summary, SUMMARY_CHARS),
        text: clip(
            entry.transcription,
            RELATED_TEXT_CHARS[Math.min(rank, RELATED_TEXT_CHARS.length - 1)]
        ),
        score,
    };
}

/**
 * The usable entries of `uid` closest in meaning to `queryText`, at most
 * MAX_RELATED_ENTRIES. Small journals (MIN_ENTRIES_FOR_RETRIEVAL or fewer entries) get
 * nothing and cost one count query. May throw before any backfill starts; the caller
 * falls back to the normal context.
 */
export async function findRelatedEntries(
    uid: string,
    queryText: string,
    now: number = Date.now()
): Promise<RelatedEntriesResult> {
    const query = queryText.trim().slice(0, QUERY_CHARS);
    if (!query) return { entries: [], reason: 'no-query', backfill: null };

    // Cheapest check first: a small journal is already fully in the Mentor's reach.
    const countSnap = await entriesCollection(uid).count().get();
    if (countSnap.data().count <= MIN_ENTRIES_FOR_RETRIEVAL) {
        return { entries: [], reason: 'small-journal', backfill: null };
    }

    const [model, memorySnap] = await Promise.all([
        getEmbeddingModel(),
        memoryCollection(uid).get(),
    ]);
    let state: EntryData | undefined;
    const vectors = new Map<string, number[]>();
    const storedHashes = new Map<string, string | undefined>();
    for (const doc of memorySnap.docs) {
        const data = doc.data();
        if (doc.id === STATE_DOC_ID) {
            state = data;
            continue;
        }
        storedHashes.set(doc.id, data.textHash);
        if (isCurrentVector(data, model)) vectors.set(doc.id, data.embedding);
    }

    // A full check reads every entry: on first use, after a model change, and weekly.
    const fullCheckDue =
        !state || state.model !== model || now - (state.checkedAt || 0) > BACKFILL_RECHECK_MS;
    let usableEntries: Map<string, EntryData> | null = null;
    let usableCount = vectors.size;
    if (fullCheckDue) {
        const entriesSnap = await entriesCollection(uid).get();
        usableEntries = new Map(
            entriesSnap.docs
                .map((doc) => [doc.id, doc.data()] as [string, EntryData])
                .filter(([, data]) => isUsableEntry(data))
        );
        usableCount = usableEntries.size;
    }
    if (usableCount <= MIN_ENTRIES_FOR_RETRIEVAL) {
        return { entries: [], reason: 'small-journal', backfill: null };
    }
    const backfill = usableEntries
        ? runBackfill(uid, model, usableEntries, storedHashes, now)
        : null;

    try {
        if (vectors.size === 0) return { entries: [], reason: 'no-memory', backfill };

        const queryVector = await embed(model, query, 'RETRIEVAL_QUERY');
        // Twice the cap, so entries dropped by the re-check below can be replaced.
        const candidates = [...vectors]
            .map(([id, vector]) => ({ id, score: cosineSimilarity(queryVector, vector) }))
            .filter((c) => c.score >= MIN_SIMILARITY)
            .sort((a, b) => b.score - a.score)
            .slice(0, MAX_RELATED_ENTRIES * 2);
        if (candidates.length === 0) return { entries: [], reason: 'no-match', backfill };

        // Re-check against the entries themselves: memory can lag behind an edit.
        let entryData: Array<EntryData | undefined>;
        if (usableEntries) {
            entryData = candidates.map((c) => usableEntries!.get(c.id));
        } else {
            const snaps = await getFirestore().getAll(
                ...candidates.map((c) => entriesCollection(uid).doc(c.id))
            );
            entryData = snaps.map((snap) => (snap.exists ? snap.data() : undefined));
        }

        const entries = candidates
            .map((c, i) => ({ c, entry: entryData[i] }))
            .filter(({ entry }) => isUsableEntry(entry))
            .slice(0, MAX_RELATED_ENTRIES)
            .map(({ c, entry }, rank) => toRelatedEntry(c.id, entry as EntryData, c.score, rank));

        return { entries, reason: entries.length ? 'found' : 'no-match', backfill };
    } catch (error: any) {
        logger.warn('[MentorMemory] Search failed', { uid, error: error?.message });
        return { entries: [], reason: 'error', backfill };
    }
}
