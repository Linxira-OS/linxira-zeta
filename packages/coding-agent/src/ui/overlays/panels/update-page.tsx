/** @jsxImportSource @linxiraos/pi-tui */
/**
 * The in-app update page (`zeta.update`): the phase and what it is doing, the
 * versions, the method, an honest progress bar or an indeterminate step, the
 * worker's step line, the kept restore point with its Restore action, and the
 * explicit restart — plus the log path for a failure.
 *
 * One page for both hosts: Tern draws this tree as a sheet, the terminal draws
 * the same facts through `styles/panels/update-page.ts` (the `term` prop).
 * Nothing here installs directly: every control asks the model, which keeps the
 * coordinator and its install lock authoritative, so a duplicate activation or
 * a CLI update in another terminal never starts a second installer.
 */
import { type Accessor, type JSXNode, Show } from "@linxiraos/pi-tui";
import type { TspSpan } from "@linxiraos/pi-wire";
import {
	managerCommandHint,
	type UpdatePageModel,
	type UpdatePageSnapshot,
	phaseTitle,
	progressText,
	restoreOffer,
	restoreSummaryText,
	stepText,
} from "../../../modes/view-model/overlays/update-page";
import { M } from "../../../i18n";
import "../../styles/panels/update-page";
import { keyTitle } from "../../styles/panels/common";
import { cancelKbd, kbdOf } from "../../keys/hints";
import { matchesSelectCancel } from "../../../config/keybindings/matchers";
import { OVERLAY_CLOSE_ACTION } from "../../components/actions";
import { rowsRole, type SheetAttributes } from "../sheet";
import { ActionButton, ActionRow } from "./common";

/** Tern's sheet: a centered medium one titled Update (the transcript stays visible behind it). */
export const UPDATE_PAGE_SHEET: SheetAttributes = {
	role: "zeta.overlay.update",
	size: "md",
	anchor: "center",
	head: M.upTitle,
	modal: true,
	closeAction: OVERLAY_CLOSE_ACTION,
};

export interface UpdatePageProps {
	readonly model: UpdatePageModel;
	/** Rebuilt from the model's snapshot; a plain accessor so both backends read the same facts. */
	readonly snapshot: Accessor<UpdatePageSnapshot>;
}

/** A tone for the phase: blue while working, green ready, red failed. */
export function phaseTone(snapshot: UpdatePageSnapshot): "accent" | "success" | "warning" | "error" | "muted" {
	switch (snapshot.view.phase) {
		case "ready":
			return "success";
		case "failed":
			return "error";
		case "available":
			return "accent";
		case "current":
			return "muted";
		default:
			return "accent";
	}
}

/** The versions line: `Current v1.5.39 · Target v1.6.0 · Previous v1.5.38`. */
function versionSpans(view: UpdatePageSnapshot["view"]): TspSpan[] {
	/** `template` with `%s` replaced by a version span; empty templates add nothing. */
	const labelled = (template: string, version: string, style: string): TspSpan[] => {
		const [lead = "", ...rest] = template.split("%s");
		const spans: TspSpan[] = [];
		if (lead) spans.push({ s: "muted", t: lead });
		spans.push({ s: style, t: `v${version}` });
		const tail = rest.join("%s");
		if (tail) spans.push({ s: "muted", t: tail });
		return spans;
	};
	const spans = labelled(M.upCurrentFmt, view.currentVersion, "mono");
	if (view.targetVersion !== undefined && view.targetVersion !== view.currentVersion) {
		spans.push({ s: "dim", t: " · " }, ...labelled(M.upTargetFmt, view.targetVersion, "accent mono"));
	}
	if (view.previousVersion !== undefined && view.previousVersion !== view.currentVersion) {
		spans.push({ s: "dim", t: " · " }, ...labelled(M.upPreviousFmt, view.previousVersion, "mono"));
	}
	return spans;
}

/** The progress control: a determinate bar only for a byte count, else an indeterminate step. */
function Progress(props: { readonly snapshot: UpdatePageSnapshot }): JSXNode {
	const snapshot = props.snapshot;
	const view = snapshot.view;
	const label = progressText(view) ?? stepText(view);
	if (view.phase === "downloading" && view.fraction !== undefined) {
		return <progress key="bar" role="zeta.update.progress" value={view.fraction} label={label} />;
	}
	if (view.running) {
		return (
			<row key="step" role="zeta.update.step" align="center" gap="sm">
				<spinner style="dots" label={label} />
				<text spans={[{ s: "dim", t: M.upIndeterminate }]} wrap="none" />
			</row>
		);
	}
	return label !== undefined ? (
		<text key="detail" role="zeta.update.detail" spans={[{ s: "muted", t: label }]} wrap="word" />
	) : null;
}

/** The restore section: the kept point, or the exact command a manager needs. */
function RestoreSection(props: { readonly snapshot: UpdatePageSnapshot }): JSXNode {
	const offer = restoreOffer(props.snapshot.view);
	if (!offer) return null;
	const summary = restoreSummaryText(offer);
	return (
		<col key="restore" role="zeta.update.restore" gap="xs">
			<row align="center" gap="sm" wrap>
				<text
					spans={[
						{ s: "muted", t: offer.canRestore ? M.upRestorePoint : M.upRestoreUnavailable },
						{ s: "dim", t: " · " },
						{ s: offer.canRestore ? "strong" : "warning", t: summary },
					]}
					wrap="word"
				/>
			</row>
			{offer.command !== undefined ? (
				<row align="center" gap="sm" wrap>
					<text role="zeta.update.command" spans={[{ s: "mono", t: offer.command }]} wrap="word" />
					<ActionButton id="copy" label={M.upCopyAction} title={M.upCopied} nodeKey="copy-command" />
				</row>
			) : null}
			{offer.canRestore ? (
				<ActionButton
					id="restore"
					nodeKey="restore"
					label={M.upRestoreAction}
					title={
						offer.version !== undefined
							? M.upRestoreConfirmFmt.replace("%s", `v${offer.version}`)
							: M.upRestoreAction
					}
					tone="warning"
					icon="history"
					disabled={
						props.snapshot.busy && props.snapshot.view.phase !== "ready"
							? M.upBusyInstall
							: props.snapshot.view.phase === "restoring"
								? M.upPhaseRestoring
								: undefined
					}
				/>
			) : null}
		</col>
	);
}

export function UpdatePage(props: UpdatePageProps): JSXNode {
	const { model, snapshot } = props;
	return (
		<col
			role={rowsRole("zeta.update")}
			gap="md"
			term={(): Readonly<Record<string, unknown>> => ({ snapshot: snapshot() })}
			onAction={act => {
				if (act === "install") void model.install();
				else if (act === "check") void model.check();
				else if (act === "restore") void model.restore();
				else if (act === "restart") model.restart();
				else if (act === "copy") void model.copyCommand();
				else if (act === "close" || act === "confirm-close") model.close();
				else if (act === "activate") void model.activate();
			}}
			onKey={key => {
				if (matchesSelectCancel(key)) {
					model.close();
					return true;
				}
				return false;
			}}
		>
			<row key="head" role="zeta.update.head" align="center" gap="sm" wrap>
				{() => {
					const view = snapshot().view;
					return (
						<>
							<text
								key="phase"
								role="zeta.update.phase"
								spans={[{ s: `${phaseTone(snapshot())} strong`, t: phaseTitle(view) }]}
								wrap="none"
							/>
							<text key="versions" role="zeta.update.versions" spans={versionSpans(view)} wrap="none" />
						</>
					);
				}}
			</row>
			{() => {
				const view = snapshot().view;
				const method = view.method;
				if (method === undefined) return null;
				return (
					<text
						key="method"
						role="zeta.update.method"
						spans={[
							{ s: "dim", t: M.upMethodFmt.replace("%s", method === "binary" ? M.upMethodBinary : method) },
						]}
						wrap="none"
					/>
				);
			}}
			<Progress snapshot={snapshot()} />
			{() => {
				const snapshotValue = snapshot();
				const hint = managerCommandHint(snapshotValue.view);
				return hint !== undefined ? (
					<text
						key="command"
						role="zeta.update.manager-command"
						spans={[{ s: "dim", t: M.upCommandFmt.replace("%s", hint) }]}
						wrap="word"
					/>
				) : null;
			}}
			{() => {
				const view = snapshot().view;
				return view.error !== undefined && view.error.length > 0 ? (
					<text
						key="error"
						role="zeta.update.error"
						tone="error"
						spans={[{ s: "error", t: view.error }]}
						wrap="word"
					/>
				) : null;
			}}
			{() =>
				snapshot().notice !== undefined ? (
					<text
						key="notice"
						role="zeta.update.notice"
						spans={[{ s: "warning", t: snapshot().notice! }]}
						wrap="word"
					/>
				) : null
			}
			<RestoreSection snapshot={snapshot()} />
			<row key="log" role="zeta.update.log" align="center" gap="sm">
				<text
					spans={[{ s: "dim", t: M.upLogFmt.replace("%s", snapshot().logPath) }]}
					wrap="none"
					truncate="middle"
				/>
			</row>
			<Show when={() => snapshot().view.primary !== undefined || snapshot().view.restartRequired}>
				<ActionRow nodeKey="actions" variant="split">
					{() => {
						const view = snapshot().view;
						switch (view.primary) {
							case "install":
								return (
									<ActionButton
										id="install"
										label={M.upInstallAction}
										title={
											view.targetVersion !== undefined
												? `${M.upInstallAction}  ~ v${view.targetVersion}`
												: M.upInstallAction
										}
										tone="accent"
										keys={kbdOf("enter")}
									/>
								);
							case "check":
								return <ActionButton id="check" label={M.upCheckAction} title={M.upCheckAction} />;
							case "restart":
								return (
									<ActionButton
										id="restart"
										label={M.upRestartAction}
										title={M.upRestartAction}
										tone="success"
										icon="refresh"
									/>
								);
							default:
								return null;
						}
					}}
					<ActionButton
						id="close"
						label={M.upCloseAction}
						title={`${M.upCloseAction}  ${keyTitle("escape")}`}
						keys={cancelKbd()}
					/>
				</ActionRow>
			</Show>
		</col>
	);
}
