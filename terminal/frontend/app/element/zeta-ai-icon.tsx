// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

/** The Zeta AI mark: the Zeta Z, drawn with the product accent. */
export function ZetaAIIcon({ className = "w-4 h-4", monochrome = false }: { className?: string; monochrome?: boolean }) {
    return (
        <svg
            viewBox="0 0 24 24"
            className={className}
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="square"
            strokeLinejoin="miter"
            aria-hidden="true"
        >
            <path d="M4.5 5h15L9.5 19h10" />
            <rect x="16.5" y="16.5" width="3" height="3" fill={monochrome ? "currentColor" : "#f36f5d"} stroke="none" />
        </svg>
    );
}
