/** @jsxImportSource @linxiraos/pi-tui */
import { describe, expect, it } from "bun:test";
import { createSurface, signal } from "@linxiraos/pi-tui";

describe("surface side region", () => {
	it("is empty when the template declares none", () => {
		const surface = createSurface(() => ({ main: <text>transcript</text> }));
		try {
			expect(surface.side()).toEqual([]);
			expect(surface.main()).toHaveLength(1);
		} finally {
			surface.dispose();
		}
	});

	it("mounts the declared side nodes beside main and dock", () => {
		const surface = createSurface(() => ({
			main: <text>transcript</text>,
			dock: <text>composer</text>,
			side: (
				<col key="rail">
					<text>model</text>
					<text>tokens</text>
				</col>
			),
		}));
		try {
			expect(surface.side().map(node => node.kind)).toEqual(["col"]);
			expect(
				surface
					.side()[0]!
					.children()
					.map(node => node.kind),
			).toEqual(["text", "text"]);
			expect(surface.main().map(node => node.kind)).toEqual(["text"]);
			expect(surface.dock().map(node => node.kind)).toEqual(["text"]);
		} finally {
			surface.dispose();
		}
	});

	it("follows a dynamic side region", () => {
		const open = signal(false);
		const surface = createSurface(() => ({
			main: <text>transcript</text>,
			side: () => (open() ? <text key="rail">session</text> : null),
		}));
		try {
			expect(surface.side()).toEqual([]);
			open.set(true);
			expect(surface.side().map(node => node.kind)).toEqual(["text"]);
			open.set(false);
			expect(surface.side()).toEqual([]);
		} finally {
			surface.dispose();
		}
	});
});
