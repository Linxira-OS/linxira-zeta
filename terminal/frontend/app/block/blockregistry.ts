// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
// Zeta modification; see terminal/ZETA-MODIFICATIONS.md.

import { BlockNodeModel } from "@/app/block/blocktypes";
import type { TabModel } from "@/app/store/tab-model";
import { LauncherViewModel } from "@/app/view/launcher/launcher";
import { PreviewModel } from "@/app/view/preview/preview-model";
import { ProcessViewerViewModel } from "@/app/view/processviewer/processviewer";
import { SysinfoViewModel } from "@/app/view/sysinfo/sysinfo";
import { TsunamiViewModel } from "@/app/view/tsunami/tsunami";
import { VDomModel } from "@/app/view/vdom/vdom-model";
import { WaveEnv } from "@/app/waveenv/waveenv";
import { atom } from "jotai";
import { QuickTipsViewModel } from "../view/quicktipsview/quicktipsview";
import { WaveConfigViewModel } from "../view/waveconfig/waveconfig-model";
import { blockViewToIcon, blockViewToName } from "./blockutil";
import { HelpViewModel } from "@/view/helpview/helpview";
import { TermViewModel } from "@/view/term/term-model";
import { WebViewModel } from "@/view/webview/webview";
import { TspViewModel } from "@/view/tspview/tsp-view";
import { PaneViewModel } from "@/app/view/pane/pane";

const BlockRegistry: Map<string, ViewModelClass> = new Map();
BlockRegistry.set("term", TermViewModel);
BlockRegistry.set("preview", PreviewModel);
BlockRegistry.set("web", WebViewModel);
BlockRegistry.set("tsp", TspViewModel);
BlockRegistry.set("cpuplot", SysinfoViewModel);
BlockRegistry.set("sysinfo", SysinfoViewModel);
BlockRegistry.set("vdom", VDomModel);
BlockRegistry.set("tips", QuickTipsViewModel);
BlockRegistry.set("help", HelpViewModel);
BlockRegistry.set("launcher", LauncherViewModel);
BlockRegistry.set("tsunami", TsunamiViewModel);
BlockRegistry.set("waveconfig", WaveConfigViewModel);
BlockRegistry.set("processviewer", ProcessViewerViewModel);
BlockRegistry.set("pane", PaneViewModel);

function makeDefaultViewModel(viewType: string): ViewModel {
	const viewModel: ViewModel = {
		viewType: viewType,
		viewIcon: atom(blockViewToIcon(viewType)),
		viewName: atom(blockViewToName(viewType)),
		preIconButton: atom(null),
		endIconButtons: atom(null),
		viewComponent: null,
	};
	return viewModel;
}

function makeViewModel(
	blockId: string,
	blockView: string,
	nodeModel: BlockNodeModel,
	tabModel: TabModel,
	waveEnv: WaveEnv,
): ViewModel {
	const ctor = BlockRegistry.get(blockView);
	if (ctor != null) {
		return new ctor({ blockId, nodeModel, tabModel, waveEnv });
	}
	return makeDefaultViewModel(blockView);
}

export { makeViewModel };
