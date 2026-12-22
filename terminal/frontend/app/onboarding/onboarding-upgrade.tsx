// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0
// Zeta modification; see terminal/ZETA-MODIFICATIONS.md.

import { globalStore } from "@/app/store/global";
import { modalsModel } from "@/app/store/modalmodel";
import { useEffect } from "react";

/**
 * Zeta Terminal does not replay Wave's upstream release tours. Showing
 * v0.12–v0.14 upgrade notes inside a 1.5.x build is wrong product history and
 * the feature pitches do not match this fork.
 */
const UpgradeOnboardingModal = () => {
    useEffect(() => {
        globalStore.set(modalsModel.upgradeOnboardingOpen, false);
    }, []);

    return null;
};

UpgradeOnboardingModal.displayName = "UpgradeOnboardingModal";

export { UpgradeOnboardingModal };
