// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WelcomeArt } from "./welcome";

describe("WelcomeArt", () => {
	it("renders the default glyph backdrop, not the aquarium fish", () => {
		const markup = renderToStaticMarkup(<WelcomeArt dark={true} reduceMotion={false} />);
		expect(markup).toContain('class="term-welcome-art"');
		expect(markup).toContain('aria-hidden="true"');
		expect(markup).toContain("ZETA");
		expect(markup).toContain("term-welcome-row");
		expect(markup).not.toContain("><((o>");
		expect(markup).not.toMatch(/<(button|input|textarea|select|a)\b/i);
		expect(markup).not.toMatch(/tabindex/i);
	});

	it("marks reduced motion and light themes for CSS", () => {
		const markup = renderToStaticMarkup(<WelcomeArt dark={false} reduceMotion={true} />);
		expect(markup).toContain('data-dark="false"');
		expect(markup).toContain('data-motion="reduced"');
	});
});
