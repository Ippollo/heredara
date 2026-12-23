import { describe, it, expect } from 'vitest';
import { nameParts, withFirstName } from '../../services/utils/authorName';

describe('nameParts', () => {
    it('uses the saved first and last name', () => {
        expect(nameParts({ authorName: 'X', firstName: 'Ada', lastName: 'Lovelace' })).toEqual({
            first: 'Ada',
            last: 'Lovelace',
        });
        expect(nameParts({ authorName: 'Lovelace', lastName: 'Lovelace' })).toEqual({
            first: '',
            last: 'Lovelace',
        });
    });

    it('splits authorName when neither part was saved', () => {
        expect(nameParts({ authorName: 'Ada' })).toEqual({ first: 'Ada', last: '' });
        expect(nameParts({ authorName: ' Ada King Lovelace ' })).toEqual({
            first: 'Ada',
            last: 'King Lovelace',
        });
        expect(nameParts({ authorName: '' })).toEqual({ first: '', last: '' });
    });
});

describe('withFirstName', () => {
    it('sets every name field and keeps the last name', () => {
        expect(withFirstName({ authorName: '' }, 'Ada')).toEqual({
            authorName: 'Ada',
            firstName: 'Ada',
            lastName: '',
        });
        expect(
            withFirstName(
                { authorName: 'Ada Lovelace', firstName: 'Ada', lastName: 'Lovelace' },
                'Augusta'
            )
        ).toEqual({ authorName: 'Augusta Lovelace', firstName: 'Augusta', lastName: 'Lovelace' });
    });
});
