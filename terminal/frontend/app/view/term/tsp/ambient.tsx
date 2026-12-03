// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

/**
 * The ambient fish tank: a host-owned background behind the TSP surface.
 *
 * The mount shows it only behind an empty TSP conversation. This layer has
 * no tab stop or hit targets. The terminal container observes feeding clicks.
 */

import { memo, useEffect, useRef, useState, type CSSProperties } from "react";
import "./ambient.css";

interface AmbientFish {
	readonly x: number;
	readonly y: number;
	readonly size: number;
	readonly speed: number;
	readonly heading: number;
	readonly direction: 1 | -1;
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

const FISH: readonly AmbientFish[] = [
	{ x: 21, y: 20, size: 20, speed: 0.37, direction: 1, heading: 0, color: "var(--term-cyan)" },
	{ x: 65, y: 37, size: 14, speed: 0.29, direction: -1, heading: Math.PI, color: "var(--term-blue)" },
	{ x: 36, y: 53, size: 17, speed: 0.42, direction: 1, heading: 0, color: "var(--term-green)" },
	{ x: 75, y: 70, size: 13, speed: 0.26, direction: -1, heading: Math.PI, color: "var(--term-yellow)" },
	{ x: 51, y: 84, size: 16, speed: 0.33, direction: 1, heading: 0, color: "var(--term-magenta)" },
	{ x: 8, y: 46, size: 12, speed: 0.24, direction: 1, heading: 0, color: "var(--accent-color)" },
];

const SWIM_TICK_MS = 110;
const FEED_LIFETIME_MS = 4500;
const FEED_RADIUS = 19;
const TURN_PER_TICK = 0.29;

const PLANTS: readonly AmbientPlantConfig[] = [
	{ x: 64, height: 178, lean: -18, duration: 7.4, delay: -2.2, color: "var(--term-green)" },
	{ x: 122, height: 118, lean: 13, duration: 9.1, delay: -5.4, color: "var(--term-cyan)" },
	{ x: 214, height: 208, lean: 22, duration: 11.2, delay: -1.1, color: "var(--term-green)" },
	{ x: 1018, height: 192, lean: -24, duration: 8.6, delay: -4.7, color: "var(--term-cyan)" },
	{ x: 1104, height: 146, lean: 16, duration: 10.3, delay: -7.2, color: "var(--term-green)" },
	{ x: 1176, height: 224, lean: -14, duration: 12.4, delay: -3.6, color: "var(--term-blue)" },
	{ x: 295, height: 98, lean: -15, duration: 9.9, delay: -4.3, color: "var(--term-green)" },
	{ x: 932, height: 116, lean: 28, duration: 11.4, delay: -7.1, color: "var(--term-green)" },
];

const BUBBLE_SOURCES = [100, 280, 572, 918, 1112];
const BUBBLES: readonly AmbientBubbleConfig[] = Array.from({ length: 20 }, (_, index) => ({
	x: BUBBLE_SOURCES[index % BUBBLE_SOURCES.length] + (index % 4) * 12,
	radius: 1.8 + (index % 4) * 0.9,
	duration: 11 + (index % 5) * 3.2,
	delay: -(index * 1.7),
	drift: (index % 2 === 0 ? 1 : -1) * (8 + (index % 3) * 6),
}));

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
				{[0.73, 0.52, 0.33].map((at, index) => {
					const y = -plant.height * at;
					const side = index % 2 === 0 ? 1 : -1;
					const width = plant.height * (0.12 + index * 0.018) * side;
					return (
						<path
							key={at}
							className="term-ambient-kelp-leaf"
							d={`M 0 ${y} Q ${width * 0.45} ${y - 27} ${width} ${y - 30} Q ${width * 0.84} ${y - 9} 0 ${y} Z`}
						/>
					);
				})}
			</g>
		</g>
	);
}

interface AmbientFood {
	readonly id: number;
	readonly x: number;
	readonly y: number;
	readonly expiresAt: number;
}

interface AmbientTankState {
	readonly fish: readonly AmbientFish[];
	readonly food: readonly AmbientFood[];
}

export function advanceAmbientTank(current: AmbientTankState, now: number, reduceMotion: boolean): AmbientTankState {
	const food = current.food.filter(item => item.expiresAt > now);
	if (reduceMotion) return food.length === current.food.length ? current : { fish: current.fish, food };
	const fish = current.fish.map((member, index): AmbientFish => {
		let nearest = -1;
		let distance = FEED_RADIUS;
		for (let i = 0; i < food.length; i++) {
			const item = food[i];
			const d = Math.hypot(item.x - member.x, item.y - member.y);
			if (d < distance) {
				nearest = i;
				distance = d;
			}
		}
		let target: AmbientFood | undefined = food[nearest];
		if (target && distance < 1.7) {
			food.splice(nearest, 1);
			target = undefined;
		}
		const direction = member.x < 9 ? 1 : member.x > 91 ? -1 : member.direction;
		const drift = member.y < 10 ? 0.6 : member.y > 86 ? -0.6 : 0.24 * Math.sin(now / 2700 + index * 2);
		const course = target ? Math.atan2(target.y - member.y, target.x - member.x) : Math.atan2(drift, direction);
		const delta = course - member.heading;
		const turn = Math.atan2(Math.sin(delta), Math.cos(delta));
		const heading = member.heading + Math.max(-TURN_PER_TICK, Math.min(TURN_PER_TICK, turn));
		const speed = target ? member.speed + 0.42 : member.speed;
		return {
			...member,
			direction,
			heading,
			x: Math.max(4, Math.min(96, member.x + Math.cos(heading) * speed)),
			y: Math.max(6, Math.min(93, member.y + Math.sin(heading) * speed)),
		};
	});
	return { fish, food };
}

const AmbientScenery = memo(function AmbientScenery() {
	return (
		<>
			<div className="term-ambient-water" />
			<svg
				className="term-ambient-scene"
				viewBox="0 0 1200 700"
				preserveAspectRatio="none"
				focusable="false"
				aria-hidden="true"
			>
				<g className="term-ambient-rays">
					<path className="term-ambient-ray" d="M 120 0 L 236 0 L 430 700 L 300 700 Z" />
					<path className="term-ambient-ray" d="M 610 0 L 690 0 L 840 700 L 744 700 Z" />
					<path className="term-ambient-ray" d="M 980 0 L 1092 0 L 1188 700 L 1042 700 Z" />
				</g>
				<g className="term-ambient-ripples">
					<path d="M -80 36 Q 74 10 230 37 T 548 34 T 866 31 T 1240 35" />
					<path d="M -60 59 Q 104 40 275 63 T 572 62 T 902 60 T 1240 63" />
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
				<g className="term-ambient-rocks">
					<path d="M 30 688 L 52 657 Q 84 631 112 652 L 141 688 Z" />
					<path d="M 112 698 L 147 647 Q 178 622 209 643 L 236 672 L 263 698 Z" />
					<path d="M 481 700 L 508 671 Q 529 654 558 674 L 579 700 Z" />
					<path d="M 927 698 L 953 670 L 989 662 L 1020 698 Z" />
					<path d="M 1010 700 L 1047 652 Q 1080 618 1124 652 L 1161 700 Z" />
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
			</svg>
			<div className="term-ambient-vignette" />
		</>
	);
});

export const AmbientTank = memo(function AmbientTank({
	container,
	dark,
	reduceMotion,
	visible = true,
}: {
	container?: HTMLDivElement;
	dark: boolean;
	reduceMotion: boolean;
	visible?: boolean;
}) {
	const [tank, setTank] = useState<AmbientTankState>({ fish: FISH, food: [] });
	const foodId = useRef(0);
	const hasFood = tank.food.length > 0;

	useEffect(() => {
		if (!container || !visible) return;
		const onPointerDown = (event: PointerEvent): void => {
			if (event.button !== 0 || !(event.target instanceof Element)) return;
			if (!event.target.matches('.tsp-surface, [data-tsp-region="main"]')) return;
			event.preventDefault();
			const box = container.getBoundingClientRect();
			const food = {
				id: ++foodId.current,
				x: Math.max(4, Math.min(96, ((event.clientX - box.left) / box.width) * 100)),
				y: Math.max(6, Math.min(93, ((event.clientY - box.top) / box.height) * 100)),
				expiresAt: performance.now() + FEED_LIFETIME_MS,
			};
			setTank(current => ({ fish: current.fish, food: [...current.food.slice(-7), food] }));
		};
		container.addEventListener("pointerdown", onPointerDown, true);
		return () => container.removeEventListener("pointerdown", onPointerDown, true);
	}, [container, visible]);

	useEffect(() => {
		if (!visible || (reduceMotion && !hasFood)) return;
		const timer = window.setInterval(() => {
			const now = performance.now();
			setTank(current => advanceAmbientTank(current, now, reduceMotion));
		}, SWIM_TICK_MS);
		return () => window.clearInterval(timer);
	}, [hasFood, reduceMotion, visible]);

	return (
		<div
			className="term-ambient"
			data-dark={dark ? "true" : "false"}
			data-motion={reduceMotion ? "reduced" : "full"}
			data-visible={visible ? undefined : "false"}
			aria-hidden="true"
		>
			<AmbientScenery />
			<div className="term-ambient-school">
				{tank.fish.map((fish, index) => {
					const facing = Math.cos(fish.heading);
					return (
						<span
							key={index}
							className="term-ambient-fish"
							style={{
								translate: `${fish.x}cqw ${fish.y}cqh`,
								rotate: `${Math.sin(2 * fish.heading) * 20}deg`,
								scale: `${0.2 + Math.abs(facing) * 0.8} 1`,
								color: fish.color,
								fontSize: fish.size,
							}}
						>
							{facing >= 0 ? "><((o>" : "<o))><"}
						</span>
					);
				})}
				{tank.food.map(food => (
					<span key={food.id} className="term-ambient-food" style={{ left: `${food.x}%`, top: `${food.y}%` }}>
						*
					</span>
				))}
			</div>
		</div>
	);
});
