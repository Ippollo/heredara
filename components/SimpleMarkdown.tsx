import React from 'react';

interface SimpleMarkdownProps {
    children: string | null | undefined;
    className?: string;
}

/**
 * Converts markdown text with **bold** and *italic* to HTML.
 */
const escapeHtml = (str: string): string =>
    str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const markdownToHtml = (text: string | null | undefined): string => {
    if (!text) return '';

    // Escape HTML entities FIRST to prevent XSS
    let html = escapeHtml(text);

    // Convert **bold** to <strong>
    html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

    // Convert *italic* to <em> (but not already part of bold like ** which we already handled)
    html = html.replace(/\*([^*]+)\*/g, '<em>$1</em>');

    // Convert newlines to <br> for display
    html = html.replace(/\n/g, '<br>');

    return html;
};

const SimpleMarkdown: React.FC<SimpleMarkdownProps> = ({ children, className }) => {
    if (!children) return null;

    // Split text by newlines to handle paragraphs
    const paragraphs = children.split(/\n\n+/);

    return (
        <div className={className}>
            {paragraphs.map((paragraph, pIndex) => (
                <p key={pIndex} className={pIndex < paragraphs.length - 1 ? 'mb-4' : ''}>
                    {parseFormat(paragraph)}
                </p>
            ))}
        </div>
    );
};

const parseFormat = (text: string): React.ReactNode[] => {
    // Split by bold (**...**) FIRST, then iterate to split by italic (*...*)
    // This simple approach doesn't handle nested formatting perfectly but covers 99% of AI cases
    const parts: React.ReactNode[] = [];

    // Regex for **bold**
    // We use a non-greedy match for content
    const boldSplit = text.split(/(\*\*[^*]+\*\*)/g);

    boldSplit.forEach((segment, i) => {
        if (segment.startsWith('**') && segment.endsWith('**') && segment.length >= 4) {
            parts.push(<strong key={`b-${i}`}>{segment.slice(2, -2)}</strong>);
        } else {
            // Now check for *italic* within the non-bold segment
            const italicSplit = segment.split(/(\*[^*]+\*)/g);
            italicSplit.forEach((subSegment, j) => {
                if (
                    subSegment.startsWith('*') &&
                    subSegment.endsWith('*') &&
                    subSegment.length >= 2
                ) {
                    parts.push(<em key={`i-${i}-${j}`}>{subSegment.slice(1, -1)}</em>);
                } else {
                    if (subSegment) parts.push(subSegment);
                }
            });
        }
    });

    return parts;
};

export default SimpleMarkdown;
