// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AmbientTank, TermAmbient } from "./ambient";

describe("AmbientTank", () => {
	it("renders a decorative, non-interactive background layer", () => {
		const markup = renderToStaticMarkup(<AmbientTank dark={true} reduceMotion={false} />);
		expect(markup).toContain('class="term-ambient"');
		expect(markup).toContain('aria-hidden="true"');
		expect(markup).toContain('role="presentation"');
		expect(markup).toContain('data-dark="true"');
		expect(markup).toContain('data-motion="full"');
		expect(markup).toContain("term-ambient-fish-body");
		expect(markup).toMatch(/term-ambient-fish-shape/);
		expect(markup).not.toMatch(/<(button|input|textarea|select|a)\b/i);
		expect(markup).not.toMatch(/tabindex/i);
	});

	it("marks reduced motion and the light theme for CSS", () => {
		const markup = renderToStaticMarkup(<AmbientTank dark={false} reduceMotion={true} />);
		expect(markup).toContain('data-dark="false"');
		expect(markup).toContain('data-motion="reduced"');
	});
});

describe("TermAmbient", () => {
	it("renders nothing without a terminal", () => {
		expect(renderToStaticMarkup(<TermAmbient termWrap={null} />)).toBe("");
	});
});
