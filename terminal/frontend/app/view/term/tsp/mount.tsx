// Copyright 2026, Linxira OS
// SPDX-License-Identifier: Apache-2.0

import { useCallback, useMemo, useRef, useSyncExternalStore, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../../../../i18n";
import { fireAndForget } from "@/util/util";
import { createBlockSplitHorizontally } from "@/store/global";
import type { TermWrap } from "../termwrap";
import { AmbientTank } from "./ambient";
import { activeAmbientSurface, AMBIENT_SESSION_ROLE, evaluateAmbientEligibility } from "./ambient-eligibility";
import { WelcomeArt } from "./welcome";
import type { TspHost, TspHostNode, TspHostSnapshot, TspSurfaceSnapshot } from "./host";
import type { TspDocument, TspNode, TspSurfaceEvent } from "./render-types";
import { TspSurface } from "./renderer";
import "./renderer.css";

/** Adapt the host's compact node map to the renderer's view contract. */
export function toTspDocument(surface: TspSurfaceSnapshot): TspDocument {
	const nodes = new Map<string, TspNode>();
	const build = (node: TspHostNode): TspNode => {
		const existing = nodes.get(node.id);
		if (existing) return existing;
		const view: TspNode = { id: node.id, kind: node.k, props: node.p, children: [] };
		// Reveal/scroll are node directives, not wire props: carry them so the
		// surface can act on the host's last op for this node.
		if (node.reveal !== undefined) view.reveal = node.reveal;
		if (node.scroll !== undefined) view.scroll = node.scroll;
		nodes.set(node.id, view);
		for (const id of node.children) {
			const child = surface.nodes.get(id);
			if (child) (view.children as TspNode[]).push(build(child));
		}
		return view;
	};
	const root = surface.nodes.get(surface.rootId);
	if (root) build(root);
	return { rootIds: root ? [root.id] : [], nodes };
}

export function useTspHostSnapshot(host: TspHost | null | undefined): TspHostSnapshot | null {
	return useSyncExternalStore(
		useCallback((listener: () => void) => host?.subscribe(listener) ?? (() => {}), [host]),
		useCallback(() => host?.getSnapshot() ?? null, [host]),
	);
}

/** Hidden easter egg: `?welcome=aquarium` swaps the glyph backdrop for the tank. */
function welcomeIsAquarium(): boolean {
	if (typeof window === "undefined") return false;
	return new URLSearchParams(window.location.search).get("welcome") === "aquarium";
}

/** Mount the pages owned by the terminal block. Keep the conversation mounted during navigation. */
export function TspSurfaceMount({
	termWrap,
	focused,
	transparency,
}: {
	termWrap: TermWrap | null;
	focused: boolean;
	transparency?: number;
}) {
	const { t } = useI18n();
	const host = termWrap?.tspHost ?? null;
	const snapshot = useTspHostSnapshot(host);
	const opening = useRef(false);
	const container = termWrap?.getTspSurfaceContainer() ?? null;

	if (!termWrap || !host || !snapshot?.active || !container) return null;
	const surfaces = snapshot.surfaces.filter(surface => !surface.kept && !snapshot.detached?.has(surface.id));
	// A live screen covers the conversation; an inline tab would only offer a
	// field the guest suppresses while the page exists.
	const tabs = surfaces.filter(
		surface => surface.mode !== "inline" || !surfaces.some(other => other.mode === "screen"),
	);
	const active = activeAmbientSurface(snapshot);
	const visible = surfaces.find(surface => surface.id === active?.id) ?? surfaces[0];
	const showWelcome = visible?.id === active?.id && evaluateAmbientEligibility(snapshot).eligible;
	const showAquarium = showWelcome && welcomeIsAquarium();
	const title = (surface: TspSurfaceSnapshot): string => {
		if (surface.role === "zeta.git") return t("tsp.gitPage");
		if (surface.role === "zeta.resume") return t("tsp.resumePage");
		if (surface.role === "zeta.team.workspace") return t("tsp.teamWorkspace");
		if (surface.role === "zeta.inspect") return t("tsp.inspectPage");
		return surface.title || t("tsp.page");
	};

	return createPortal(
		<div
			className="tsp-surface-shell"
			style={
				termWrap?.terminal?.options?.fontFamily
					? ({ "--term-font-family": termWrap.terminal.options.fontFamily } as CSSProperties)
					: undefined
			}
		>
			{showWelcome &&
				createPortal(
					showAquarium ? (
						<AmbientTank
							container={termWrap.connectElem}
							dark={snapshot.dark}
							reduceMotion={snapshot.reduceMotion}
							visible={snapshot.visible}
						/>
					) : (
						<WelcomeArt dark={snapshot.dark} reduceMotion={snapshot.reduceMotion} visible={snapshot.visible} />
					),
					termWrap.connectElem,
				)}
			{tabs.length > 1 ? (
				<div className="tsp-surface-tabs" role="tablist" aria-label={t("tsp.pages")}>
					{tabs.map(surface => (
						<span key={surface.id} className="tsp-surface-tab-group">
							<button
								type="button"
								role="tab"
								aria-selected={surface.id === visible?.id}
								className="tsp-surface-tab"
								onClick={() => host.activateSurface(surface.id)}
							>
								{title(surface)}
							</button>
							{surface.mode !== "inline" && (
								<button
									type="button"
									className="tsp-surface-tab-detach"
									aria-label={t("tsp.openPageInPane", { title: title(surface) })}
									title={t("tsp.openPageInPane", { title: title(surface) })}
									onClick={() => {
										if (opening.current) return;
										opening.current = true;
										fireAndForget(async () => {
											try {
												await createBlockSplitHorizontally(
													{
														meta: {
															view: "tsp",
															"tsp:host": termWrap.blockId,
															"tsp:surface": surface.id,
														},
													},
													termWrap.blockId,
													"after",
												);
											} finally {
												opening.current = false;
											}
										});
									}}
								>
									⧉
								</button>
							)}
						</span>
					))}
				</div>
			) : null}
			{surfaces.map(surface => (
				<div key={surface.id} className="tsp-pane-surface" hidden={surface !== visible}>
					<SourceSurface
						surface={surface}
						host={host}
						termWrap={termWrap}
						focused={focused}
						visible={surface === visible}
						interactive={surface === active}
						empty={showWelcome}
						transparency={transparency}
						snapshot={snapshot}
					/>
				</div>
			))}
		</div>,
		container,
	);
}

function SourceSurface({
	surface,
	host,
	termWrap,
	focused,
	visible,
	interactive,
	empty,
	transparency,
	snapshot,
}: {
	surface: TspSurfaceSnapshot;
	host: TspHost;
	termWrap: TermWrap;
	focused: boolean;
	visible: boolean;
	interactive: boolean;
	empty: boolean;
	transparency?: number;
	snapshot: TspHostSnapshot;
}) {
	const doc = useMemo(() => toTspDocument(surface), [surface]);
	const conversation = surface.mode === "inline" && surface.role === AMBIENT_SESSION_ROLE;
	const onEvent = (event: TspSurfaceEvent): void => {
		if (event.ev === "editor" || surface.listen === false || host.getSnapshot().activeSurfaceId !== surface.id)
			return;
		const send = () => host.sendEvent({ ...event, sf: surface.id });
		if (
			conversation &&
			event.ev === "action" &&
			event.act === "submit" &&
			doc.nodes.get(event.id)?.props.role === "zeta.composer.send"
		) {
			termWrap.focusInput(true);
			termWrap.afterPaste(send);
		} else send();
	};
	return (
		<TspSurface
			doc={doc}
			conversation={conversation}
			visible={visible}
			interactive={interactive}
			className={conversation ? (empty ? "tsp-conversation tsp-conversation-empty" : "tsp-conversation") : undefined}
			blobs={host.getBlobs()}
			focusedId={surface.focusedId}
			focusEnabled={focused}
			features={snapshot.features}
			transparency={transparency}
			pasteToField={surface.listen !== false && host.supportsSurfaceInput()}
			onEvent={onEvent}
			onKeySequence={
				surface.listen === false
					? undefined
					: seq => {
							if (host.getSnapshot().activeSurfaceId !== surface.id) return;
							if (seq === "\r") termWrap.afterPaste(() => host.sendKey(surface.id, seq));
							else host.sendKey(surface.id, seq);
						}
			}
			font={surface.font}
			styles={surface.styles}
			closable={surface.closable}
			onClose={() => host.closeSurface(surface.id)}
		/>
	);
}
