// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

/**
 * The ambient fish tank: a host-owned background behind the TSP surface.
 *
 * It draws only while {@link evaluateAmbientEligibility} says the conversation
 * is pristine. The layer is portal-mounted into the terminal's connect
 * element (not into the TSP surface container), has no tab stop, no pointer
 * events and no ARIA surface, and never asks the host to focus it. Resizes,
 * sidebar changes and guest dialogs do not unmount it: the scene is pure CSS
 * and SVG sized by the container.
 */

import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import type { TermWrap } from "../termwrap";
import { evaluateAmbientEligibility, type AmbientEligibility } from "./ambient-eligibility";
import "./ambient.css";

interface AmbientFishConfig {
	readonly lane: number;
	readonly rest: number;
	readonly scale: number;
	readonly duration: number;
	readonly delay: number;
	readonly bobDuration: number;
	readonly tailDuration: number;
	readonly reverse: boolean;
	readonly color: string;
}

interface AmbientPlantConfig {
	readonly x: number;
	readonly height: number;
	readonly lean: number;
	readonly duration: number;
	readonly delay: number;
	readonly color: string;
}

interface AmbientBubbleConfig {
	readonly x: number;
	readonly radius: number;
	readonly duration: number;
	readonly delay: number;
	readonly drift: number;
}

const FISH: readonly AmbientFishConfig[] = [
	{
		lane: 140,
		rest: 250,
		scale: 1.3,
		duration: 42,
		delay: -6,
		bobDuration: 7.6,
		tailDuration: 1.2,
		reverse: false,
		color: "var(--term-cyan)",
	},
	{
		lane: 260,
		rest: 780,
		scale: 0.85,
		duration: 55,
		delay: -26,
		bobDuration: 9.2,
		tailDuration: 1.45,
		reverse: true,
		color: "var(--term-blue)",
	},
	{
		lane: 372,
		rest: 430,
		scale: 1.05,
		duration: 36,
		delay: -15,
		bobDuration: 6.4,
		tailDuration: 1.05,
		reverse: false,
		color: "var(--term-green)",
	},
	{
		lane: 492,
		rest: 900,
		scale: 0.72,
		duration: 62,
		delay: -41,
		bobDuration: 10.5,
		tailDuration: 1.6,
		reverse: true,
		color: "var(--term-yellow)",
	},
	{
		lane: 586,
		rest: 610,
		scale: 0.95,
		duration: 48,
		delay: -31,
		bobDuration: 8.1,
		tailDuration: 1.3,
		reverse: false,
		color: "var(--term-magenta)",
	},
	{
		lane: 326,
		rest: 70,
		scale: 0.66,
		duration: 70,
		delay: -52,
		bobDuration: 11,
		tailDuration: 1.5,
		reverse: false,
		color: "var(--accent-color)",
	},
];

const PLANTS: readonly AmbientPlantConfig[] = [
	{ x: 64, height: 178, lean: -18, duration: 7.4, delay: -2.2, color: "var(--term-green)" },
	{ x: 122, height: 118, lean: 13, duration: 9.1, delay: -5.4, color: "var(--term-cyan)" },
	{ x: 214, height: 208, lean: 22, duration: 11.2, delay: -1.1, color: "var(--term-green)" },
	{ x: 1018, height: 192, lean: -24, duration: 8.6, delay: -4.7, color: "var(--term-cyan)" },
	{ x: 1104, height: 146, lean: 16, duration: 10.3, delay: -7.2, color: "var(--term-green)" },
	{ x: 1176, height: 224, lean: -14, duration: 12.4, delay: -3.6, color: "var(--term-blue)" },
];

const BUBBLES: readonly AmbientBubbleConfig[] = Array.from({ length: 16 }, (_, index) => ({
	x: 70 + ((index * 173) % 1040),
	radius: 2 + (index % 4) * 0.8,
	duration: 11 + (index % 5) * 3.2,
	delay: -(index * 1.7),
	drift: (index % 2 === 0 ? 1 : -1) * (8 + (index % 3) * 6),
}));

function fishSwimVars(fish: AmbientFishConfig): CSSProperties {
	const from = -(fish.rest + 280);
	const to = 1200 - fish.rest + 280;
	return {
		"--term-ambient-swim-from": `${from}px`,
		"--term-ambient-swim-to": `${to}px`,
		"--term-ambient-swim-duration": `${fish.duration}s`,
		"--term-ambient-swim-delay": `${fish.delay}s`,
		"--term-ambient-bob-duration": `${fish.bobDuration}s`,
		"--term-ambient-bob-delay": `${fish.delay / 2}s`,
		"--term-ambient-tail-duration": `${fish.tailDuration}s`,
		"--term-ambient-tail-delay": `${fish.delay / 3}s`,
	} as CSSProperties;
}

function AmbientFishFigure({ fish }: { fish: AmbientFishConfig }) {
	return (
		<g transform={`translate(${fish.rest} ${fish.lane})`} className="term-ambient-fish">
			<g
				className={fish.reverse ? "term-ambient-swim term-ambient-swim-reverse" : "term-ambient-swim"}
				style={fishSwimVars(fish)}
			>
				<g className="term-ambient-bob">
					<g
						className="term-ambient-fish-shape"
						style={{ color: fish.color }}
						transform={`scale(${fish.reverse ? -fish.scale : fish.scale} ${fish.scale})`}
					>
						<path
							className="term-ambient-fish-body"
							d="M -20 0 C -12 -11, 10 -11, 20 0 C 10 11, -12 11, -20 0 Z"
						/>
						<path className="term-ambient-fish-fin" d="M 1 -7 L 8 -18 L 13 -4 Z" />
						<g className="term-ambient-tail">
							<path className="term-ambient-fish-tail" d="M -18 0 L -32 -10 L -26 0 L -32 10 Z" />
						</g>
						<circle className="term-ambient-fish-eye" cx="14" cy="-2.2" r="1.8" />
					</g>
				</g>
			</g>
		</g>
	);
}

function AmbientPlant({ plant }: { plant: AmbientPlantConfig }) {
	const tipX = plant.lean;
	const midX = -plant.lean * 0.55;
	return (
		<g
			transform={`translate(${plant.x} 704)`}
			style={
				{
					color: plant.color,
					"--term-ambient-sway-duration": `${plant.duration}s`,
					"--term-ambient-sway-delay": `${plant.delay}s`,
				} as CSSProperties
			}
		>
			<g className="term-ambient-plant-sway">
				<path
					d={`M 0 0 C ${midX} ${-plant.height * 0.34}, ${tipX} ${-plant.height * 0.7}, ${tipX * 0.4} ${-plant.height}`}
				/>
				<path
					className="term-ambient-plant-leaf"
					d={`M 0 0 C ${-midX} ${-plant.height * 0.18}, ${tipX * 0.9} ${-plant.height * 0.42}, ${-tipX * 0.3} ${-plant.height * 0.58}`}
				/>
			</g>
		</g>
	);
}

/**
 * The scene itself. Exported so tests can render its static markup; its only
 * animation is CSS, and no code path here touches focus or input.
 */
export interface AmbientFeed {
	readonly id: number;
	readonly x: number;
	readonly y: number;
}

export const AmbientTank = memo(function AmbientTank({
	dark,
	reduceMotion,
	feeds = [],
}: {
	dark: boolean;
	reduceMotion: boolean;
	feeds?: readonly AmbientFeed[];
}) {
	return (
		<div
			className="term-ambient"
			data-dark={dark ? "true" : "false"}
			data-motion={reduceMotion ? "reduced" : "full"}
			aria-hidden="true"
			role="presentation"
		>
			<div className="term-ambient-water" />
			<div className="term-ambient-grid" />
			<svg
				className="term-ambient-scene"
				viewBox="0 0 1200 700"
				preserveAspectRatio="xMidYMid slice"
				focusable="false"
				aria-hidden="true"
			>
				<g className="term-ambient-rays">
					<path className="term-ambient-ray" d="M 120 0 L 236 0 L 430 700 L 300 700 Z" />
					<path className="term-ambient-ray" d="M 610 0 L 690 0 L 840 700 L 744 700 Z" />
					<path className="term-ambient-ray" d="M 980 0 L 1092 0 L 1188 700 L 1042 700 Z" />
				</g>
				<g className="term-ambient-plants">
					{PLANTS.map(plant => (
						<AmbientPlant key={`${plant.x}-${plant.height}`} plant={plant} />
					))}
				</g>
				<g className="term-ambient-floor">
					<path d="M 0 700 L 0 664 Q 92 612 208 652 Q 294 681 372 662 L 392 700 Z" />
					<path d="M 792 700 L 812 646 Q 920 596 1024 648 Q 1104 687 1200 654 L 1200 700 Z" />
					<path d="M 468 700 L 494 676 Q 570 650 646 678 L 668 700 Z" />
				</g>
				<g className="term-ambient-bubbles">
					{BUBBLES.map((bubble, index) => (
						<g key={index} transform={`translate(${bubble.x} 704)`} className="term-ambient-bubble-group">
							<g
								className="term-ambient-bubble"
								style={
									{
										"--term-ambient-bubble-duration": `${bubble.duration}s`,
										"--term-ambient-bubble-delay": `${bubble.delay}s`,
										"--term-ambient-bubble-drift": `${bubble.drift}px`,
									} as CSSProperties
								}
							>
								<circle className="term-ambient-bubble-dot" r={bubble.radius} />
							</g>
						</g>
					))}
				</g>
				<g className="term-ambient-school">
					{FISH.map(fish => (
						<AmbientFishFigure key={`${fish.lane}-${fish.rest}`} fish={fish} />
					))}
				</g>
			</svg>
			<div className="term-ambient-vignette" />
			<div className="term-ambient-scan" />
			{feeds.map(feed => (
				<span key={feed.id} className="term-ambient-feed" style={{ left: feed.x, top: feed.y }}>
					<span>✶</span>
					<span>·</span>
					<span>✧</span>
				</span>
			))}
		</div>
	);
});

/**
 * Mount the tank behind the TSP surface. Subscribes to the host snapshot the
 * same way the surface mount does; when ineligible it renders nothing, so the
 * TSP surface regains its own background and no layer remains in the DOM.
 */
export function TermAmbient({ termWrap }: { termWrap: TermWrap | null }) {
	const host = termWrap?.tspHost ?? null;
	const subscribe = useCallback((listener: () => void) => host?.subscribe(listener) ?? (() => {}), [host]);
	const snapshot = useSyncExternalStore(
		subscribe,
		useCallback(() => host?.getSnapshot() ?? null, [host]),
		() => null,
	);
	const container = termWrap?.connectElem ?? null;
	const eligibility: AmbientEligibility | null = useMemo(
		() => (snapshot ? evaluateAmbientEligibility(snapshot) : null),
		[snapshot],
	);
	const [feeds, setFeeds] = useState<readonly AmbientFeed[]>([]);
	const feedId = useRef(0);

	useEffect(() => {
		if (!container || !eligibility?.eligible) {
			setFeeds([]);
			return;
		}
		const onPointerDown = (event: PointerEvent): void => {
			if (event.button !== 0) return;
			const target = event.target as HTMLElement | null;
			if (target?.closest("button, input, textarea, a, [role='button'], [role='link'], .tsp-field, [data-tsp-region='dock']")) {
				return;
			}
			const box = container.getBoundingClientRect();
			const next: AmbientFeed = {
				id: ++feedId.current,
				x: event.clientX - box.left,
				y: event.clientY - box.top,
			};
			setFeeds(previous => [...previous.slice(-31), next]);
			window.setTimeout(() => {
				setFeeds(previous => previous.filter(feed => feed.id !== next.id));
			}, 1800);
		};
		container.addEventListener("pointerdown", onPointerDown, true);
		return () => container.removeEventListener("pointerdown", onPointerDown, true);
	}, [container, eligibility?.eligible]);

	if (!snapshot || !container || !eligibility?.eligible) return null;
	return createPortal(<AmbientTank dark={snapshot.dark} reduceMotion={snapshot.reduceMotion} feeds={feeds} />, container);
}
