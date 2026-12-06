/**
 * Tests for formatTime utility
 */
import { describe, it, expect } from 'vitest';
import { formatTime } from '../../services/utils';

describe('formatTime', () => {
    it('should format 0 seconds as 0:00', () => {
        expect(formatTime(0)).toBe('0:00');
    });

    it('should format single digit seconds with leading zero', () => {
        expect(formatTime(5)).toBe('0:05');
    });

    it('should format full minutes and seconds', () => {
        expect(formatTime(65)).toBe('1:05');
    });

    it('should format several minutes correctly', () => {
        expect(formatTime(125)).toBe('2:05');
    });

    it('should handle large values', () => {
        expect(formatTime(3661)).toBe('61:01');
    });

    it('should format exactly 60 seconds as 1:00', () => {
        expect(formatTime(60)).toBe('1:00');
    });

    it('should format 59 seconds as 0:59', () => {
        expect(formatTime(59)).toBe('0:59');
    });
});
