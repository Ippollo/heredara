import React from 'react';

/**
 * Heredara's tree mark: a solid tree drawn in currentColor, so it takes the text
 * colour of its container (white on the brand tiles). public/favicon.svg and the
 * PWA icons show the same tree on a brand-brown square.
 */
export const HeredaraLogo: React.FC<{ className?: string }> = ({ className }) => (
    <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 24 24"
        className={className}
        role="img"
        aria-label="Heredara logo"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
    >
        <path
            d="M8 19a4 4 0 0 1-2.24-7.32A3.5 3.5 0 0 1 9 6.03V6a3 3 0 1 1 6 0v.04a3.5 3.5 0 0 1 3.24 5.65A4 4 0 0 1 16 19Z"
            fill="currentColor"
        />
        <path d="M12 19v3" fill="none" />
    </svg>
);
