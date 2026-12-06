import { describe, it, expect } from 'vitest';
import { MOODS as SERVER_MOODS } from '../../functions/src/moods';
import { MOODS } from '../../services/moods';

describe('client and server moods', () => {
    it('are the same list in the same order', () => {
        expect([...MOODS]).toEqual([...SERVER_MOODS]);
    });
});
