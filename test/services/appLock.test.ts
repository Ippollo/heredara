import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import {
    checkPin,
    computeValidator,
    generateSalt,
    isValidPin,
    lockStorageKeys,
} from '../../services/appLock';

// The format every earlier version stored: hex SHA-256 of `pin + salt`. Passcodes
// set before the encryption was removed must keep working.
const legacyValidator = (pin: string, salt: string) =>
    createHash('sha256')
        .update(pin + salt, 'utf8')
        .digest('hex');

describe('appLock', () => {
    it('generates a random 16-byte hex salt', () => {
        const a = generateSalt();
        const b = generateSalt();
        expect(a).toMatch(/^[0-9a-f]{32}$/);
        expect(a).not.toBe(b);
    });

    it('computes the validator exactly as earlier versions stored it', async () => {
        const salt = '00112233445566778899aabbccddeeff';
        expect(await computeValidator('1234', salt)).toBe(legacyValidator('1234', salt));
    });

    it('accepts the right PIN for an existing salt and validator', async () => {
        const salt = generateSalt();
        const validator = legacyValidator('4821', salt);
        expect(await checkPin('4821', salt, validator)).toBe(true);
    });

    it.each([
        ['a wrong PIN', '4822'],
        ['an empty PIN', ''],
        ['a 3-digit PIN', '482'],
        ['a 5-digit PIN', '48210'],
        ['non-digits', '48a1'],
    ])('rejects %s', async (_label, pin) => {
        const salt = generateSalt();
        expect(await checkPin(pin, salt, legacyValidator('4821', salt))).toBe(false);
    });

    it('rejects any PIN when no passcode is stored', async () => {
        expect(await checkPin('1234', null, null)).toBe(false);
        expect(await checkPin('1234', '', '')).toBe(false);
    });

    it('validates PIN format', () => {
        expect(isValidPin('0000')).toBe(true);
        expect(isValidPin('123')).toBe(false);
        expect(isValidPin('12345')).toBe(false);
        expect(isValidPin('12 4')).toBe(false);
    });

    it('keeps the localStorage keys earlier versions used', () => {
        expect(lockStorageKeys('u1')).toEqual({
            salt: 'vocal_journal_salt_u1',
            validator: 'vocal_journal_validator_u1',
        });
    });
});
