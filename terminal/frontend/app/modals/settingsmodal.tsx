// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

import { FlexiModal } from "@/app/modals/modal";
import { modalsModel } from "@/app/store/modalmodel";
import { WaveConfigView } from "@/app/view/waveconfig/waveconfig";
import { WaveConfigViewModel } from "@/app/view/waveconfig/waveconfig-model";
import { useWaveEnv } from "@/app/waveenv/waveenv";
import { useRef } from "react";
import { t, useI18n } from "../../i18n";

interface SettingsModalProps {
    initialFile?: string;
}

const SETTINGS_MODAL_BLOCK_ID = "settings-modal";

const SettingsModal = ({ initialFile }: SettingsModalProps) => {
    useI18n();
    const env = useWaveEnv();
    const modelRef = useRef<WaveConfigViewModel | null>(null);
    const blockRef = useRef<HTMLDivElement>(null);
    const contentRef = useRef<HTMLDivElement>(null);
    if (modelRef.current == null) {
        modelRef.current = new WaveConfigViewModel({
            blockId: null,
            nodeModel: null,
            tabModel: null,
            waveEnv: env,
            initialFile,
        });
    }
    const model = modelRef.current;

    const closeModal = () => modalsModel.popModal();

    return (
        <FlexiModal
            className="w-[920px] max-w-[94vw] h-[640px] max-h-[88vh] !p-0 overflow-hidden"
            onClickBackdrop={closeModal}
        >
            <div className="flex flex-col w-full h-full min-h-0">
                <div className="flex items-center justify-between px-4 py-2.5 border-b border-border shrink-0">
                    <div className="text-base font-semibold">{t("settings.title")}</div>
                    <button
                        type="button"
                        onClick={closeModal}
                        aria-label={t("common.close")}
                        className="w-7 h-7 flex items-center justify-center rounded text-secondary hover:bg-hoverbg hover:text-primary cursor-pointer transition-colors"
                    >
                        <i className="fa fa-xmark" />
                    </button>
                </div>
                <div className="flex-1 min-h-0">
                    <WaveConfigView
                        blockId={SETTINGS_MODAL_BLOCK_ID}
                        blockRef={blockRef}
                        contentRef={contentRef}
                        model={model}
                    />
                </div>
            </div>
        </FlexiModal>
    );
};

SettingsModal.displayName = "SettingsModal";

export { SettingsModal };
