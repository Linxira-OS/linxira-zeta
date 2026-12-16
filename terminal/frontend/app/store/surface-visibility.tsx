// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { createContext, useContext } from "react";

/**
 * Whether the surface containing the caller is visibly shown. Native browser
 * surfaces use this so a hidden Pane tab never leaves a system web view
 * floating over the window.
 */
export const SurfaceVisibilityContext = createContext(true);

export function useSurfaceVisibility(): boolean {
    return useContext(SurfaceVisibilityContext);
}
