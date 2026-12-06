/**
 * Accessibility helpers for tests.
 */

/**
 * Buttons with no accessible name of their own: no aria-label, no aria-labelledby and no
 * visible text. (A `title` is deliberately not accepted: it is a tooltip, and many screen
 * readers and voice-control tools do not treat it as the name.) Returns a short snippet of
 * each offender so a failing test says which button it is.
 */
export function unnamedButtons(root: ParentNode): string[] {
    return Array.from(root.querySelectorAll('button'))
        .filter(
            (b) =>
                !b.getAttribute('aria-label')?.trim() &&
                !b.getAttribute('aria-labelledby') &&
                !b.textContent?.trim()
        )
        .map((b) => b.outerHTML.slice(0, 160));
}
