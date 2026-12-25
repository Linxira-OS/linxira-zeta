/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The OpenCode-style start screen (`zeta.start.screen`): centered logo, the
 * version/update line beneath it, the live composer in the selected editor-bar
 * shape (with its model/mode row), shortcut hints, transient status, and the
 * bottom row holding the clickable working directory. With an offered update,
 * clicking the version line installs the new version; otherwise it checks for
 * one.
 *
 * The terminal look (`../styles/start-screen`) paints the centered layout
 * around the live composer node; Tern gets the same content as native nodes.
 */
import { type Accessor, type JSXNode, nativeRendering, tuiText, type UiNode } from "@linxiraos/pi-tui";
import type { TspSpan } from "@linxiraos/pi-wire";
import { chatColumnAlign } from "../../config/chat-style";
import { M } from "../../i18n";
import { formatKeyHint } from "../keys/hints";
import "../styles/start-screen";
import {
	START_EFFORT_ACTION,
	START_GIT_ACTION,
	START_MODEL_ACTION,
	START_PATH_ACTION,
	START_VERSION_ACTION,
	type StartScreenHint,
	type StartScreenLook,
} from "../../modes/view-model/start-screen";
import { updateTone, ZETA_LOGO_BLOB } from "../welcome/welcome";

export interface StartScreenProps {
	/** The live composer node; the only child the terminal painter lays out. */
	readonly composer: UiNode;
	readonly look: Accessor<StartScreenLook>;
	onOpenWorkdir?: () => void;
	onActivateVersion?: () => void;
	onSwitchModel?: () => void;
	onCycleEffort?: () => void;
	onOpenGit?: () => void;
}

function metaNode(look: StartScreenLook): JSXNode {
	const children: JSXNode[] = [];
	const separator = (key: string): JSXNode => <text key={key} spans={[{ t: " · ", s: "dim" }]} wrap="none" />;
	if (look.model) {
		children.push(
			<text
				key="model"
				role="zeta.start.model"
				spans={[{ t: look.model, s: "strong" }]}
				wrap="none"
				actions={{ click: START_MODEL_ACTION }}
				title="Switch model"
			/>,
		);
	}
	if (look.effort) {
		if (children.length > 0) children.push(separator("sep-effort"));
		children.push(
			<text
				key="effort"
				role="zeta.start.effort"
				spans={[{ t: look.effort, s: "muted" }]}
				wrap="none"
				actions={{ click: START_EFFORT_ACTION }}
				title="Cycle thinking effort"
			/>,
		);
	}
	if (look.mode) {
		if (children.length > 0) children.push(separator("sep-mode"));
		children.push(<text key="mode" role="zeta.start.mode" spans={[{ t: look.mode, s: "accent" }]} wrap="none" />);
	}
	return children.length > 0 ? (
		<row key="meta" role="zeta.start.meta" justify="center" align="center">
			{children}
		</row>
	) : null;
}

function hintSpans(hints: readonly StartScreenHint[]): TspSpan[] {
	const spans: TspSpan[] = [];
	hints.forEach((hint, index) => {
		if (index > 0) spans.push({ t: "  ·  ", s: "dim" });
		spans.push({ t: formatKeyHint(hint.keys), s: "dim" }, { t: ` ${hint.label}`, s: "muted" });
	});
	return spans;
}

function versionSpans(look: StartScreenLook): TspSpan[] {
	const spans: TspSpan[] = [{ t: `v${look.version}`, s: look.update ? "accent mono" : "dim mono" }];
	const update = look.update;
	if (!update) return spans;
	const tone = updateTone(update);
	spans.push({ t: ` → v${update.version}`, s: `${tone} mono` });
	if (update.phase === "available")
		spans.push({ t: ` ${tuiText("welcomeUpdateAvailable", "update available")}`, s: "muted" });
	else if (update.phase === "ready") spans.push({ t: " next launch", s: tone });
	else if (update.phase === "failed") spans.push({ t: " update failed", s: tone });
	else if (update.fraction !== undefined)
		spans.push({ t: ` ${Math.floor(Math.min(1, Math.max(0, update.fraction)) * 100)}%`, s: `${tone} mono` });
	else spans.push({ t: " updating…", s: "muted" });
	return spans;
}

export function StartScreen(props: StartScreenProps): JSXNode {
	const native = (): JSXNode => {
		const look = props.look();
		const align = chatColumnAlign(look.chatStyle);
		return [
			<row key="lockup" role="zeta.welcome.lockup" justify={align} align="center" gap="md">
				<image key="logo" role="zeta.welcome.logo" blob={ZETA_LOGO_BLOB} alt="Zeta" w={28} />
				<col key="mark" role="zeta.welcome.mark">
					<text
						key="zeta.start.wordmark"
						role="zeta.welcome.wordmark"
						spans={[{ t: "zeta", s: "strong" }]}
						wrap="none"
					/>
				</col>
			</row>,
			<row key="version-row" role="zeta.start.version-row" justify={align} align="center">
				<text
					key="version"
					role="zeta.start.version"
					spans={versionSpans(look)}
					wrap="none"
					actions={{ click: START_VERSION_ACTION }}
					title={
						look.update?.phase === "available"
							? `Install v${look.update.version}`
							: `Check for updates · v${look.version}`
					}
				/>
			</row>,
			look.changelog ? (
				<col key="changelog" role="zeta.start.changelog" align={align}>
					<text
						key="changelog.title"
						role="zeta.start.changelog.title"
						spans={[
							{ t: M.startupWhatsNew, s: "accent" },
							...(look.changelog.version ? [{ t: ` · v${look.changelog.version}`, s: "dim" }] : []),
						]}
						wrap="none"
					/>
					{look.changelog.lines.map((line, index) => (
						<text
							key={`changelog.line.${index}`}
							role="zeta.start.changelog.line"
							spans={[{ t: line, s: "muted" }]}
							wrap="none"
						/>
					))}
				</col>
			) : null,
			look.context ? (
				<row key="context" role="zeta.start.context" justify="between" align="center">
					<text
						key="context-label"
						role="zeta.start.context.label"
						spans={[{ t: look.context.label, s: "muted" }]}
						wrap="none"
					/>
					{look.context.window ? (
						<text
							key="context-window"
							role="zeta.start.context.window"
							spans={[{ t: look.context.window, s: "dim" }]}
							wrap="none"
						/>
					) : null}
				</row>
			) : null,
			<col key="card" role="zeta.start.card" align={align}>
				{props.composer}
				{metaNode(look)}
			</col>,
			<text key="hints" role="zeta.start.hints" spans={hintSpans(look.hints)} wrap="none" />,
			look.status ? (
				<text
					key="status"
					role="zeta.start.status"
					spans={[{ t: look.status.text, s: look.status.tone ?? "muted" }]}
					wrap="word"
				/>
			) : null,
			<spacer key="grow" grow={1} />,
			<row key="footer" role="zeta.start.footer" justify="between" align="center">
				<text
					key="path"
					role="zeta.start.path"
					spans={[
						{ t: look.repoName, s: "accent" },
						{ t: `  ${look.cwd}`, s: "dim" },
						...(look.remotePath ? [{ t: " (remote)", s: "warning" } as const] : []),
					]}
					wrap="none"
					actions={{ click: START_PATH_ACTION }}
					title={look.remotePath ? `${look.cwd} (remote host)` : look.cwd}
				/>
				{look.git ? (
					<text
						key="git"
						role="zeta.start.git"
						spans={[{ t: look.git.label, s: look.git.counts ? "warning" : "success" }]}
						wrap="none"
						actions={{ click: START_GIT_ACTION }}
						title={`Git: ${look.git.label}`}
					/>
				) : null}
			</row>,
		];
	};
	return (
		<col
			role="zeta.start.screen"
			grow={1}
			term={props.look}
			onAction={act => {
				if (act === START_PATH_ACTION) props.onOpenWorkdir?.();
				else if (act === START_VERSION_ACTION) props.onActivateVersion?.();
				else if (act === START_MODEL_ACTION) props.onSwitchModel?.();
				else if (act === START_EFFORT_ACTION) props.onCycleEffort?.();
				else if (act === START_GIT_ACTION) props.onOpenGit?.();
			}}
		>
			{() => (nativeRendering() ? native() : props.composer)}
		</col>
	);
}
