/** @jsxImportSource @linxiraos/pi-tui */
import { randomUUID } from "node:crypto";
import { signal } from "@linxiraos/pi-tui";
import { capabilitiesFromEnv } from "@linxiraos/pi-tui/driver/caps/env";
import type { InputEvent, TerminalDriver } from "@linxiraos/pi-tui/driver/contract";
import { TermBackend } from "@linxiraos/pi-tui/term/backend";
import { currentTheme } from "@linxiraos/pi-tui/theme/runtime";
import { RequestError } from "@linxiraos/pi-utils/acp";
import { AgentLifecycleManager } from "../../registry/agent-lifecycle";
import { type AgentRef, AgentRegistry } from "../../registry/agent-registry";
import { registerPersistedSubagents, sessionFileBelongsToRoot } from "../../registry/persisted-agents";
import type { AgentSession } from "../../session/agent-session";
import type { SessionObserverRegistry } from "../../task/session-observer-registry";
import { AgentTranscriptViewer } from "../../ui/overlays/panels/agent-transcript-viewer";
import { AgentTranscriptViewerModel } from "../../ui/overlays/panels/agent-transcript-viewer-model";
import { AgentHub } from "../../ui/overlays/pickers/agent-hub";
import { Shell } from "../../ui/shell/shell";
import type { OverlayHandle } from "../../ui/shell/overlays";
import "../../ui/styles";
import { ensureTheme } from "../../ui/theme/service";
import { createAgentHubRuntime } from "../agent-hub-runtime";
import { firstOfKind, fullscreenMenuView, transcriptFocus } from "../controllers/selector-views";

const CAPABILITIES = capabilitiesFromEnv(
	{},
	{
		id: "trueColor",
		platform: process.platform,
		wsl: false,
		tmuxPassthrough: false,
	},
);

function dimension(value: unknown, max: number): number {
	if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > max) {
		throw RequestError.invalidParams(undefined, "invalid Agent Hub viewport");
	}
	return value;
}

/** The Agent renders this page without claiming process stdio or writing a second conversation. */
export class AcpAgentHubPage {
	readonly id = randomUUID();
	readonly #sessionFile: string | undefined;
	readonly #durableId: string;
	readonly #rows = signal(1);
	readonly #shell = new Shell();
	#columns: number;
	#backend: TermBackend;
	#onInput?: (event: InputEvent) => void;
	#viewer?: OverlayHandle;
	#done = false;
	#revision = 0;
	#lines: readonly string[] = [];

	constructor(session: AgentSession, observers: SessionObserverRegistry, params: Record<string, unknown>) {
		this.#columns = dimension(params.columns, 400);
		this.#rows.set(dimension(params.rows, 200));
		this.#sessionFile = session.sessionManager.getSessionFile();
		this.#durableId = session.sessionId;
		ensureTheme();
		const runtime = createAgentHubRuntime({ settings: session.settings, sessionFile: this.#sessionFile });
		const globalRegistry = AgentRegistry.global();
		const rootAgentId = session.getAgentId?.();
		const inSession = (ref: AgentRef): boolean => {
			if (ref.kind === "main") return false;
			if (ref.sessionFile) {
				return this.#sessionFile !== undefined && sessionFileBelongsToRoot(ref.sessionFile, this.#sessionFile);
			}
			if (!rootAgentId || !observers.getSession(ref.id)) return false;
			const seen = new Set<string>();
			for (let parent = ref.parentId; parent && !seen.has(parent);) {
				if (parent === rootAgentId) return true;
				seen.add(parent);
				const ancestor = runtime.registry.get(parent);
				if (!ancestor || ancestor.kind === "main") return false;
				if (ancestor.sessionFile) {
					return (
						this.#sessionFile !== undefined && sessionFileBelongsToRoot(ancestor.sessionFile, this.#sessionFile)
					);
				}
				parent = ancestor.parentId;
			}
			return false;
		};
		const get = (id: string): AgentRef | undefined => {
			const ref = runtime.registry.get(id);
			return ref && inSession(ref) ? ref : undefined;
		};
		const registry = {
			get,
			list: () => runtime.registry.list().filter(inSession),
			onChange: (listener: () => void) => runtime.registry.onChange(listener),
		};
		const ensureLive = async (id: string) => {
			if (this.#done || !get(id)) throw new Error("Agent is no longer in this session");
			return AgentLifecycleManager.global().ensureLive(id);
		};
		const openTranscript = (agentId: string, initialEntryId?: string): void => {
			if (!get(agentId) || this.#done) return;
			this.#viewer?.close();
			const model = new AgentTranscriptViewerModel({
				agentId,
				initialEntryId,
				registry,
				observers,
				transcript: runtime.transcript,
				lifecycle: () => ({ ensureLive }),
				terminalRows: this.#rows,
				expandKeys: ["ctrl+o"],
				hubKeys: [],
				settings: session.settings,
				onClose: () => this.#viewer?.close(),
				onHubClose: () => {
					this.#done = true;
				},
			});
			this.#viewer = this.#shell.overlays.show(
				() => fullscreenMenuView("agent-transcript", <AgentTranscriptViewer model={model} />),
				{
					focus: transcriptFocus,
					onClose: () => {
						this.#viewer = undefined;
						model.dispose();
					},
				},
			);
		};
		this.#shell.overlays.show(
			() =>
				fullscreenMenuView(
					"agent-hub",
					<AgentHub
						{...runtime}
						registry={registry}
						inSession={undefined}
						observers={observers}
						sessionFile={this.#sessionFile}
						loadPersisted={shouldContinue =>
							registerPersistedSubagents(globalRegistry, this.#sessionFile, {
								ownerId: rootAgentId,
								shouldContinue,
								replaceForeignParked: false,
							})
						}
						lifecycle={() => ({
							ensureLive,
							release: (id, expected, options) =>
								get(id) === expected
									? runtime.lifecycle().release(id, expected, options)
									: Promise.resolve(false),
							releaseTree: (id, options) =>
								options.expected === undefined || get(id) === options.expected
									? runtime.lifecycle().releaseTree(id, { ...options, expected: options.expected })
									: Promise.resolve(false),
						})}
						hubKeys={[]}
						rows={this.#rows}
						openTranscript={openTranscript}
						onDone={() => {
							this.#done = true;
						}}
					/>,
				),
			{ focus: root => firstOfKind(root, "picker") },
		);
		const page = this;
		const noop = () => {};
		const driver: TerminalDriver = {
			get columns() {
				return page.#columns;
			},
			get rows() {
				return page.#rows();
			},
			capabilities: CAPABILITIES,
			start: async () => {},
			stop: async () => {},
			present: frame => {
				const lines = frame.fullscreen ?? frame.viewport;
				if (lines.length === this.#lines.length && lines.every((line, i) => line === this.#lines[i])) return;
				this.#lines = lines;
				this.#revision++;
			},
			writeRaw: noop,
			resetDisplay: noop,
			setTitle: noop,
			onCapabilities: () => noop,
			onReplay: () => noop,
			onResize: () => noop,
			onInput: listener => {
				this.#onInput = listener;
				return () => {
					this.#onInput = undefined;
				};
			},
		};
		this.#backend = new TermBackend({
			surface: this.#shell.surface,
			driver,
			theme: currentTheme,
			reduceMotion: () => true,
		});
		this.#backend.start();
	}

	matches(session: AgentSession): boolean {
		return (
			!this.#done &&
			this.#durableId === session.sessionId &&
			this.#sessionFile === session.sessionManager.getSessionFile()
		);
	}

	update(params: Record<string, unknown>): Record<string, unknown> {
		const columns = dimension(params.columns, 400);
		const rows = dimension(params.rows, 200);
		const resized = this.#columns !== columns || this.#rows() !== rows;
		const key = params.key;
		if (key !== undefined) {
			if (
				!key ||
				typeof key !== "object" ||
				!("id" in key) ||
				typeof key.id !== "string" ||
				key.id.length === 0 ||
				key.id.length > 64
			) {
				throw RequestError.invalidParams(undefined, "invalid Agent Hub key");
			}
			const text = "text" in key ? key.text : undefined;
			if (text !== undefined && (typeof text !== "string" || [...text].length !== 1 || /\p{Cc}/u.test(text))) {
				throw RequestError.invalidParams(undefined, "invalid Agent Hub key text");
			}
			this.#onInput?.({
				type: "key",
				key: { id: key.id, kind: "press", raw: "", ...(text === undefined ? {} : { text }) },
			});
		}
		this.#columns = columns;
		this.#rows.set(rows);
		if (!this.#done && (resized || key !== undefined)) this.#backend.renderNow();
		return this.frame(params.revision);
	}

	frame(known?: unknown): Record<string, unknown> {
		if (this.#done) return { closed: true };
		return { viewId: this.id, revision: this.#revision, ...(known === this.#revision ? {} : { lines: this.#lines }) };
	}

	close(): void {
		this.#done = true;
		this.#backend.stop();
		this.#shell.overlays.closeAll();
		this.#shell.surface.dispose();
	}
}
