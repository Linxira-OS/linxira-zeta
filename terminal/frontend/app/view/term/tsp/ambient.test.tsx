// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { advanceAmbientTank, AmbientTank } from "./ambient";

describe("AmbientTank", () => {
	it("renders a decorative, non-interactive background layer", () => {
		const markup = renderToStaticMarkup(<AmbientTank dark={true} reduceMotion={false} />);
		expect(markup).toContain('class="term-ambient"');
		expect(markup).toContain('aria-hidden="true"');
		expect(markup).toContain('data-dark="true"');
		expect(markup).toContain('data-motion="full"');
		expect(markup).toContain("&gt;&lt;((o&gt;");
		expect(markup).toContain("&lt;o))&gt;&lt;");
		expect(markup).not.toMatch(/<(button|input|textarea|select|a)\b/i);
		expect(markup).not.toMatch(/tabindex/i);
	});

	it("marks reduced motion and the light theme for CSS", () => {
		const markup = renderToStaticMarkup(<AmbientTank dark={false} reduceMotion={true} />);
		expect(markup).toContain('data-dark="false"');
		expect(markup).toContain('data-motion="reduced"');
	});

	it("turns toward nearby food over several ticks while a distant fish keeps cruising", () => {
		const fish = { x: 50, y: 40, size: 16, speed: 0.4, direction: 1 as const, heading: 0, color: "cyan" };
		const initial = {
			fish: [fish, { ...fish, x: 80 }],
			food: [{ id: 1, x: 42, y: 46, expiresAt: 4500 }],
		};
		const first = advanceAmbientTank(initial, 0, false);
		expect(first.fish[0].heading).toBeGreaterThan(0);
		expect(first.fish[0].heading).toBeLessThan(Math.PI / 2);
		expect(first.fish[0].x).toBeGreaterThan(fish.x);
		expect(first.fish[1]).toEqual(advanceAmbientTank({ ...initial, food: [] }, 0, false).fish[1]);
		let tank = first;
		for (let i = 1; i < 30; i++) tank = advanceAmbientTank(tank, i * 110, false);
		expect(tank.food).toEqual([]);
		expect(tank.fish[0].x).toBeLessThan(fish.x);
	});

	it("clears expired food while reduced motion leaves the fish in place", () => {
		const fish = [{ x: 40, y: 40, size: 16, speed: 0.4, direction: 1 as const, heading: 0, color: "cyan" }];
		const next = advanceAmbientTank({ fish, food: [{ id: 1, x: 38, y: 42, expiresAt: 10 }] }, 10, true);
		expect(next).toEqual({ fish, food: [] });
	});
});
