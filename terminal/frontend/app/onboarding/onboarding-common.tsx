// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

export const CurrentOnboardingVersion = "v0.14.5";

export function OnboardingGradientBg() {
    return (
        <div
            className="absolute inset-0 pointer-events-none rounded-[10px]"
            style={{
                background:
                    "linear-gradient(135deg, rgba(42, 201, 193, 0.24) 0%, transparent 55%, rgba(243, 111, 93, 0.14) 100%)",
            }}
        />
    );
}
