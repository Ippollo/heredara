/**
 * PDF Generation Service
 *
 * Handles generation of PDF documents using jspdf.
 */

import jsPDF from 'jspdf';

// Brand colors
const COLORS = {
    primary: '#5d453b', // Dark Brown
    secondary: '#8a6a5c', // Lighter Brown
    accent: '#d97706', // Amber
    text: '#333333',
    lightText: '#666666',
    border: '#e5e7eb',
};

/**
 * Generate and download the Legacy Key PDF document
 */
export const generateLegacyKeyDocument = (
    recipientName: string,
    authorName: string,
    portalLink: string,
    legacyKey: string
): void => {
    // A4 size: 210 x 297 mm
    const doc = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4',
    });

    const pageWidth = doc.internal.pageSize.getWidth();
    const margin = 20;
    const contentWidth = pageWidth - margin * 2;

    // Helper for centering text
    const centerText = (text: string, y: number) => {
        const textWidth = doc.getTextWidth(text);
        doc.text(text, (pageWidth - textWidth) / 2, y);
    };

    let y = 30;

    // --- Header ---
    doc.setFont('times', 'bold');
    doc.setFontSize(24);
    doc.setTextColor(COLORS.primary);
    centerText('Legacy Key Document', y);

    y += 10;
    doc.setFont('times', 'normal');
    doc.setFontSize(14);
    centerText(`For ${recipientName}`, y);

    y += 15;
    doc.setDrawColor(200, 200, 200);
    doc.line(margin, y, pageWidth - margin, y);

    // --- Details ---
    y += 20;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(COLORS.lightText);
    doc.text('FROM', margin, y);

    y += 6;
    doc.setFont('helvetica', 'normal'); // or bold if standard font supports it well, usually needs font type switch
    doc.setFontSize(14);
    doc.setTextColor(COLORS.primary);
    doc.text(authorName, margin, y);

    y += 15;
    doc.setFontSize(9);
    doc.setTextColor(COLORS.lightText);
    doc.text('PORTAL ACCESS LINK', margin, y);

    y += 6;
    doc.setFontSize(11);
    doc.setTextColor(0, 0, 255); // Blue link

    // Handle long links by splitting or wrapping?
    // Links are usually one line, but just in case.
    // doc.textWithLink(portalLink, margin, y, { url: portalLink }); // jspdf method
    doc.text(portalLink, margin, y);
    // Add clickable annotation manually if needed, or textWithLink works for simple cases.
    doc.link(margin, y - 4, doc.getTextWidth(portalLink), 5, { url: portalLink });

    // --- Key Box ---
    y += 20;
    const boxHeight = 45;
    doc.setDrawColor(217, 119, 6); // Amber-ish #d97706
    doc.setLineDashPattern([2, 2], 0); // Dashed line
    doc.setLineWidth(0.5);
    doc.rect(margin, y, contentWidth, boxHeight, 'S'); // Stroke
    doc.setLineDashPattern([], 0); // Reset dash

    // Label inside box
    doc.setFontSize(9);
    doc.setTextColor(COLORS.primary);
    centerText('YOUR LEGACY KEY', y + 12);

    // The Key
    doc.setFont('courier', 'bold');
    doc.setFontSize(12);
    doc.setTextColor('#b45309'); // Darker amber for text

    // Split key if too long? UUIDs are usually 36 chars.
    // 36 chars in courier 12pt should fit in ~90mm?
    // mm per char approx 2.54 (10cpi) -> 36 * 2.54 = 91mm.
    // contentWidth is ~170mm. It should fit easily on one line.

    // The reference image shows the key split in two lines, suggesting it might be very long (maybe an encryption key + ID?).
    // If legacyKey is just a GUID, one line is fine. If it's longer, we split.
    // Let's assume split logic just in case.
    const keyWidth = doc.getTextWidth(legacyKey);
    if (keyWidth > contentWidth - 20) {
        // Simple split in half
        const mid = Math.floor(legacyKey.length / 2);
        const p1 = legacyKey.substring(0, mid);
        const p2 = legacyKey.substring(mid);
        centerText(p1, y + 25);
        centerText(p2, y + 32);
    } else {
        centerText(legacyKey, y + 28);
    }

    // --- Instructions ---
    y += boxHeight + 25;

    // Vertical bar decoration
    doc.setDrawColor(210, 180, 140); // Tan bar
    doc.setLineWidth(1.5);
    doc.line(margin, y, margin, y + 40);

    const textX = margin + 8;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(COLORS.primary);
    doc.text('How to Use This Key', textX, y + 4);

    y += 12;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(11);
    doc.setTextColor(COLORS.text);

    const steps = [
        '1. Visit the portal link above',
        '2. Click "I Have a Legacy Key"',
        '3. Enter the key exactly as shown',
        `4. Access ${authorName}'s journal and memories`,
    ];

    steps.forEach((step) => {
        doc.text(step, textX, y);
        y += 8;
    });

    // --- Footer ---
    const pageHeight = doc.internal.pageSize.getHeight();
    y = pageHeight - 40;

    // Warning
    doc.setFontSize(10);
    doc.setTextColor(COLORS.accent);
    centerText('⚠️ Keep this document in a safe place (will, safety deposit box, etc.)', y);

    y += 6;
    doc.setTextColor(COLORS.lightText);
    centerText('This key provides access to personal memories and should be protected.', y);

    y += 15;
    doc.setFontSize(9);
    const dateStr = new Date().toLocaleDateString();
    centerText(`Generated by Heredara • ${dateStr}`, y);

    // Save
    const safeName = recipientName.replace(/[^a-z0-9]/gi, '_');
    doc.save(`Legacy_Key_${safeName}.pdf`);
};
