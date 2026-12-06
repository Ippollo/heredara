/**
 * Shared formatting utilities for the Heredara application.
 */

/**
 * Formats a duration in seconds to a MM:SS string.
 * Handles edge cases like NaN, undefined, and negative values.
 *
 * @param seconds - The duration in seconds
 * @returns A formatted string like "0:00" or "12:34"
 */
export const formatTime = (seconds: number): string => {
    if (!seconds || isNaN(seconds) || seconds < 0) return '0:00';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
};
