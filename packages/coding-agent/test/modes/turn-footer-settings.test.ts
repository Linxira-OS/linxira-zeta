import { describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { orderedSettings } from "@linxiraos/zeta/config/all-settings";
import { getUi, SETTINGS_SCHEMA } from "@linxiraos/zeta/config/settings-schema";
import { STATUS_LINE_SEGMENT_IDS } from "@linxiraos/zeta/config/status-line-schema";

const FOOTER_FIELDS = [
	"display.turnFooter.time",
	"display.turnFooter.elapsed",
	"display.turnFooter.input",
	"display.turnFooter.output",
	"display.turnFooter.context",
	"display.turnFooter.requestTime",
	"display.turnFooter.throughput",
	"display.turnFooter.cost",
	"display.turnFooter.steps",
	"display.turnFooter.copy",
	"display.turnFooter.retry",
	"display.turnFooter.rewind",
	"display.turnFooter.fork",
];

describe("turn footer settings", () => {
	it("registers the master row and every field and action once, all on", () => {
		const ordered = orderedSettings();
		for (const id of ["display.turnFooter", ...FOOTER_FIELDS]) {
			const matches = ordered.filter(setting => setting.id === id);
			expect(matches).toHaveLength(1);
			expect(matches[0]!.default).toBe(true);
			expect(getUi(id)?.tab).toBe("appearance");
			expect(getUi(id)?.group).toBe("Turn Footer");
		}
	});

	it("documents every switch in the settings reference", () => {
		const doc = fs.readFileSync(path.join(import.meta.dir, "../../../../docs/settings.md"), "utf8");
		for (const id of ["display.turnFooter", ...FOOTER_FIELDS]) expect(doc).toContain(`\`${id}\``);
	});

	it("drops the orphaned status-line telemetry remnants", () => {
		expect(SETTINGS_SCHEMA).not.toHaveProperty("statusLine.turnTelemetry");
		expect(orderedSettings().some(setting => setting.id === "statusLine.turnTelemetry")).toBe(false);
		expect(STATUS_LINE_SEGMENT_IDS as readonly string[]).not.toContain("turn_stats");
	});
});
