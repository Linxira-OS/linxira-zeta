/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The status line's facts inside the native composer, where no status strip
 * is drawn: the session cost (`zeta.composer.usage`), every other configured
 * segment as a fact (`zeta.composer.extras`, the bar's flexible space), and
 * the model chip's label and the effort level for the composer's own chips.
 *
 * Segments shown elsewhere stay out of the extras: the model chip, usage
 * (cost), Tern's pane header (path), the tab title (session name, PR), the
 * HUD (subagents), the editor (vim) and the brand (pi). The terminal status
 * line keeps the context meter; the composer no longer draws a second one.
 */
import { type Accessor, computed, For, type JSXNode, Show } from "@linxiraos/pi-tui";
import type { TspPropNode, TspSpan, TspTone } from "@linxiraos/pi-wire";
import type { StatusLineSegmentId } from "../../config/status-line-schema";
import { sanitizeStatusText } from "../../modes/view-model/chrome/shared";
import type { PromptCacheStatus } from "../../modes/view-model/status-line/host";
import { promptCacheBrief } from "../../modes/view-model/status-line/prompt-cache";
import type { StatusLineSettings } from "../../modes/view-model/status-line/types";
import type { StatusFacts } from "./facts";
import {
	effectiveStatusSettings,
	type SegMotion,
	type SegView,
	segmentView,
	spendTotals,
	thinkingWord,
} from "./segments";
import { SegMotionNode } from "./status-line";

/** Segments a native terminal shows outside the composer's facts. */
const HOMED: Partial<Record<StatusLineSegmentId, true>> = {
	pi: true,
	model: true,
	context_pct: true,
	context_total: true,
	cost: true,
	path: true,
	pr: true,
	session_name: true,
	subagents: true,
	vim: true,
};

/** Facts that outlast every other as the native bar narrows. */
const PINNED: Partial<Record<StatusLineSegmentId, true>> = {
	model: true,
	context_pct: true,
	context_total: true,
	git: true,
	tree: true,
};
const PINNED_PRIORITY = 1000;

/** Controls on the native composer bar. The effort menu also supplies a level with `thinking.set`. */
export type ComposerBarAction =
	| `status.${"model" | "context" | "git" | "cost" | "usage" | "cache" | "path" | "tree"}`
	| "thinking.cycle"
	| "thinking.set"
	| "dictation.toggle";

/** The live session must supply a destination for every bar control before the frame advertises clicks. */
export type ComposerBarRoutes = Readonly<Record<ComposerBarAction, (value?: string) => void>>;

export const STATUS_SEGMENT_ACTIONS: Partial<Record<StatusLineSegmentId, ComposerBarAction>> = {
	model: "status.model",
	context_pct: "status.context",
	context_total: "status.context",
	git: "status.git",
	cost: "status.cost",
	usage: "status.usage",
	path: "status.path",
	cache: "status.cache",
	tree: "status.tree",
};

/** One fact of the extras. */
interface Fact {
	readonly key: string;
	readonly role: string;
	readonly priority: number;
	readonly side?: "right";
	readonly spans: TspSpan[];
	readonly icon?: string;
	readonly tone?: TspTone;
	readonly title?: string;
	readonly aria?: string;
	readonly hovercard?: TspPropNode;
	readonly actions?: { readonly click: ComposerBarAction };
	readonly motion?: SegMotion;
}

function cacheFactProps(
	cache: PromptCacheStatus,
	now: number,
): Pick<Fact, "role" | "side" | "aria" | "title" | "hovercard"> {
	const [head, next] = promptCacheBrief(cache, now);
	return {
		role: "zeta.composer.cache",
		side: "right",
		aria: head,
		title: `${head}\n${next}`,
		hovercard: {
			k: "col",
			p: { role: "zeta.composer.cache.card" },
			c: [
				{ k: "text", p: cache.state === "cold" ? { spans: [{ t: head, s: "warning" }] } : { text: head } },
				{ k: "text", p: { spans: [{ t: next, s: "muted" }] } },
			],
		},
	};
}

/** The composer facts of `settings` over `facts` (see the module docs). */
export function composerFacts(props: {
	readonly settings: Accessor<StatusLineSettings>;
	readonly facts: Accessor<StatusFacts>;
	readonly click: (action: ComposerBarAction) => { click: ComposerBarAction } | undefined;
}): {
	readonly extras: JSXNode;
	readonly usage: JSXNode;
	/** The model chip's label. */
	readonly model: Accessor<TspSpan[]>;
	/** The model chip's tone (its segment's). */
	readonly modelTone: Accessor<TspTone | undefined>;
	/** The effort chip's level; undefined without thinking. */
	readonly effort: Accessor<string | undefined>;
} {
	const effective = computed(() => effectiveStatusSettings(props.settings()));
	const dim = (spans: TspSpan[]) =>
		props.facts().focusedAgentId ? spans.map(part => ({ ...part, s: part.s ? `${part.s} dim` : "dim" })) : spans;

	const facts = computed((): Fact[] => {
		const settings = effective();
		const state = props.facts();
		const out: Fact[] = [];
		const collect = (side: "left" | "right", ids: readonly StatusLineSegmentId[]) => {
			ids.forEach((id, index) => {
				if (HOMED[id]) return;
				const view = segmentView(id, state, settings);
				if (!view) return;
				const order = side === "left" ? ids.length - index : index + 1;
				const action = STATUS_SEGMENT_ACTIONS[id];
				const cache = id === "cache" ? state.promptCache : undefined;
				out.push({
					key: id,
					...(cache ? cacheFactProps(cache, state.now) : { role: "zeta.composer.fact", title: view.title }),
					priority: (PINNED[id] ? PINNED_PRIORITY : 0) + order,
					spans: dim(view.spans),
					...(view.icon !== undefined ? { icon: view.icon } : {}),
					...(view.tone !== undefined ? { tone: view.tone } : {}),
					...(action ? { actions: props.click(action) } : {}),
					...(view.motion ? { motion: view.motion } : {}),
				});
			});
		};
		collect("left", settings.leftSegments);
		collect("right", settings.rightSegments);
		const ids = [...settings.leftSegments, ...settings.rightSegments];
		if ((settings.showHookStatus ?? true) && !ids.includes("status")) {
			state.hooks.forEach((status, index) => {
				const text = sanitizeStatusText(status);
				if (text)
					out.push({ key: `hook-${index}`, role: "zeta.composer.fact", priority: 0, spans: dim([{ t: text }]) });
			});
		}
		return out;
	});
	const byKey = computed(() => new Map(facts().map(fact => [fact.key, fact])));
	const keys = computed(() => facts().map(fact => fact.key), {
		equals: (a, b) => a.length === b.length && a.every((key, i) => key === b[i]),
	});

	// The session's spend (a Nerd Font subscription marker in it travels as an `icon` span).
	const cost = computed(
		() =>
			segmentView("cost", props.facts(), effective())
				?.spans.map(part => part.t)
				.join("") ?? "",
	);

	// The composer shows effort in its own chip; keep the user's other model options (`showProvider`, `display`).
	const modelView = computed(() => {
		const options = effective();
		return segmentView("model", props.facts(), {
			...options,
			segmentOptions: {
				...options.segmentOptions,
				model: { ...options.segmentOptions.model, showThinkingLevel: false },
			},
		});
	});

	return {
		extras: (
			<status key="extras" role="zeta.composer.extras" transparent grow={1}>
				<For each={keys}>
					{key => {
						const fact = () => byKey().get(key);
						return (
							<seg
								key={key}
								role={() => fact()?.role}
								side={() => fact()?.side}
								priority={() => fact()?.priority}
								spans={() => fact()?.spans}
								icon={() => fact()?.icon}
								tone={() => fact()?.tone}
								title={() => fact()?.title}
								aria={() => fact()?.aria}
								hovercard={() => fact()?.hovercard}
								actions={() => fact()?.actions}
							>
								<Show when={() => fact()?.motion}>{motion => <SegMotionNode motion={motion} />}</Show>
							</seg>
						);
					}}
				</For>
			</status>
		),
		usage: (
			<text
				key="usage"
				role="zeta.composer.usage"
				text={cost}
				spend={() => (cost() ? spendTotals(props.facts()) : undefined)}
				wrap="none"
				title={() => (cost() ? `Session cost ${cost()}` : undefined)}
				actions={props.click("status.cost")}
			/>
		),
		model: computed(() => dim(modelView()?.spans ?? [])),
		modelTone: computed(() => modelView()?.tone),
		effort: computed(() => thinkingWord(props.facts())),
	};
}

/**
 * The status bar as Tern is sent it (the settings screen's live preview): every configured segment
 * with its drop priority and its click, the live-work badges, and the hook rows under it.
 */
export function StatusBarPreview(props: {
	readonly settings: Accessor<StatusLineSettings>;
	readonly facts: Accessor<StatusFacts>;
}): JSXNode {
	return () => {
		const settings = effectiveStatusSettings(props.settings());
		const state = props.facts();
		const faint = state.focusedAgentId !== undefined;
		const badge = state.subagents > 0;
		const segs: JSXNode[] = [];
		const push = (
			key: string,
			side: "left" | "right",
			order: number,
			view: Pick<SegView, "spans" | "icon" | "tone" | "title" | "motion">,
		): void => {
			const action = STATUS_SEGMENT_ACTIONS[key as StatusLineSegmentId];
			segs.push(
				<seg
					key={key}
					role={`zeta.status.${key}`}
					side={side}
					priority={(PINNED[key as StatusLineSegmentId] ? PINNED_PRIORITY : 0) + order}
					// The path truncates before anything drops.
					min={key === "path" ? { w: "12ch" } : undefined}
					actions={action ? { click: action } : undefined}
					spans={faint ? view.spans.map(part => ({ ...part, s: part.s ? `${part.s} dim` : "dim" })) : view.spans}
					icon={view.icon}
					tone={view.tone}
					title={view.title}
				>
					{view.motion && <SegMotionNode motion={view.motion} />}
				</seg>,
			);
		};
		const collect = (side: "left" | "right", ids: readonly StatusLineSegmentId[]): void => {
			ids.forEach((id, index) => {
				if (badge && id === "subagents") return;
				const view = segmentView(id, state, settings);
				if (view) push(id, side, side === "left" ? ids.length - index : index + 1, view);
			});
		};
		collect("left", settings.leftSegments);
		// Live-work badges lead the right group: on its inner edge, they drop before any configured segment.
		if (badge)
			push("subagent-badge", "right", 0, {
				spans: [{ t: `${state.subagents}`, s: "statusLineSubagents" }],
				icon: "agents",
			});
		if (state.jobs > 0)
			push("jobs", "right", 0, { spans: [{ t: `${state.jobs}`, s: "statusLineSubagents" }], icon: "job" });
		collect("right", settings.rightSegments);
		const bar = (
			<status key="bar" role="zeta.status" transparent={settings.transparent === true}>
				{segs}
			</status>
		);
		if (!(props.settings().showHookStatus ?? true) || state.hooks.length === 0) return bar;
		return (
			<col role="zeta.status.panel">
				{bar}
				{state.hooks.map((status, index) => (
					<text key={`hook-${index}`} role="zeta.status.hook" text={sanitizeStatusText(status)} wrap="none" />
				))}
			</col>
		);
	};
}
