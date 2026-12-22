// Copyright 2025, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
// Zeta modification; see terminal/ZETA-MODIFICATIONS.md.

import React from "react";
import { useI18n } from "../../i18n";
import "./quickelems.scss";

function CenteredLoadingDiv() {
    const { t } = useI18n();
    return <CenteredDiv>{t("common.loading")}</CenteredDiv>;
}

function CenteredDiv({ children }: { children: React.ReactNode }) {
    return (
        <div className="centered-div">
            <div>{children}</div>
        </div>
    );
}

export { CenteredDiv, CenteredLoadingDiv };
