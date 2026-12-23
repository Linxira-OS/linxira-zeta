/** @jsxImportSource @linxiraos/pi-tui */
import { afterEach, expect, test } from "bun:test";
import { signal, type UiNode } from "@linxiraos/pi-tui";
import { paintNode, staticEnvironment } from "@linxiraos/pi-tui/term/paint";
import { stripEscapes } from "@linxiraos/pi-tui/text/ansi";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";
import { getKeybindings, KeybindingsManager, setKeybindings } from "../../../../src/config/keybindings/keybindings";
import { setLanguage } from "../../../../src/i18n";
import { setKeyHintPlatform } from "@linxiraos/pi-tui/theme/keys";
import {
	BranchSummaryBlock,
	type CompactionSummary,
	CompactionSummaryBlock,
	HandoffSummaryBlock,
} from "../../../../src/ui/transcript/messages/summaries";
import { screenSuite, single } from "./harness";

let originalBindings: KeybindingsManager | undefined;
afterEach(() => {
	if (originalBindings) setKeybindings(originalBindings);
	originalBindings = undefined;
	setKeyHintPlatform(undefined);
});

test("a summary divider shows the rebound expand key in the painter's preset", () => {
	originalBindings = getKeybindings();
	setKeybindings(KeybindingsManager.inMemory({ "app.tools.expand": "alt+x" }));
	setKeyHintPlatform("darwin");
	const node = single(<BranchSummaryBlock summary="Changes on the branch" expanded={false} />);
	for (const symbolPreset of ["ascii", "nerd"] as const) {
		const theme = loadThemeSync("dark", { symbolPreset });
		const rows = paintNode(staticEnvironment(theme), node, 80).rows.map(stripEscapes);
		const key = symbolPreset === "ascii" ? "Option+X" : `${theme.symbols.symbol("key.altMac")} X`;
		expect(rows.find(row => row.includes("branch"))).toContain(`${theme.symbols.symbol("sep.dot").trim()} ${key}`);
	}
});

test("localizes compaction, handoff and branch summary chrome under zh", () => {
	setLanguage("zh");
	try {
		const theme = loadThemeSync("dark");
		const env = staticEnvironment(theme);
		const compaction = single(
			<CompactionSummaryBlock
				message={{
					summary: "摘要正文",
					tokensBefore: 600,
					tokensAfter: 300,
					method: "snapcompact",
					warning: "需要复核",
					images: [{}],
				}}
				expanded={signal(true)}
			/>,
		);
		const compactionRows = paintNode(env, compaction, 120).rows.map(stripEscapes).join("\n");
		expect(compactionRows).toContain("已快照压缩");
		expect(compactionRows).toContain("已从 600 压缩到 300 tokens");
		expect(compactionRows).toContain("警告");
		expect(compactionRows).toContain("需要复核");
		expect(compactionRows).toContain("附带 1 张 snapcompact 快照");
		expect(compactionRows).toContain("摘要正文");

		const handoff = single(
			<HandoffSummaryBlock content="<handoff-context>交接正文</handoff-context>" expanded={signal(true)} />,
		);
		expect(summaryHeadText(handoff)).toBe("已交接");
		const handoffRows = paintNode(env, handoff, 120).rows.map(stripEscapes).join("\n");
		expect(handoffRows).toContain("已交接");
		expect(handoffRows).toContain("交接上下文");
		expect(handoffRows).toContain("交接正文");

		const branch = single(<BranchSummaryBlock summary="分支正文" expanded={signal(true)} />);
		expect(summaryHeadText(branch)).toBe("分支已总结");
		const branchRows = paintNode(env, branch, 120).rows.map(stripEscapes).join("\n");
		expect(branchRows).toContain("分支摘要");
		expect(branchRows).toContain("分支正文");
	} finally {
		setLanguage("en");
	}
});

function summaryHeadText(node: UiNode): string | undefined {
	const props = node.props();
	if (!("head" in props) || !Array.isArray(props.head)) return undefined;
	const first: unknown = props.head[0];
	return first && typeof first === "object" && "t" in first && typeof first.t === "string" ? first.t : undefined;
}

function toggled(expanded: { set(value: boolean): void }, label: string): void {
	if (label === "expanded") expanded.set(true);
	else if (label === "collapsed") expanded.set(false);
	else throw new Error(`unknown stage ${label}`);
}

screenSuite("compaction-summary", corpusCase => {
	const inputs = corpusCase.inputs as { message: CompactionSummary };
	const expanded = signal(false);
	return {
		node: single(<CompactionSummaryBlock message={inputs.message} expanded={expanded} />),
		apply: label => toggled(expanded, label),
	};
});

screenSuite("handoff-summary", corpusCase => {
	// The capture created the block expanded (its `display` flag).
	const inputs = corpusCase.inputs as {
		message: { content: string | { type: string; text?: string }[] };
		display: boolean;
	};
	const expanded = signal(inputs.display);
	return {
		node: single(<HandoffSummaryBlock content={inputs.message.content} expanded={expanded} />),
		apply: label => toggled(expanded, label),
	};
});

screenSuite("branch-summary", corpusCase => {
	const inputs = corpusCase.inputs as { message: { summary: string } };
	const expanded = signal(false);
	return {
		node: single(<BranchSummaryBlock summary={inputs.message.summary} expanded={expanded} />),
		apply: label => toggled(expanded, label),
	};
});
