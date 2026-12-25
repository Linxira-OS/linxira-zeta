/** @jsxImportSource @linxiraos/pi-tui */
import { describe, expect, test } from "bun:test";
import { createRoot, isUiNode, type JSXNode, type UiNode } from "@linxiraos/pi-tui";
import { DEFAULT_SPINNER_INTERVAL_MS, paintNode, staticEnvironment } from "@linxiraos/pi-tui/term/paint";
import "@linxiraos/pi-tui/term/painters/index";
import { formatDuration } from "@linxiraos/pi-tui/term/painters/elapsed";
import { stripEscapes } from "@linxiraos/pi-tui/text/ansi";
import { visibleWidth } from "@linxiraos/pi-tui/text/width";
import { loadThemeSync } from "@linxiraos/pi-tui/theme/loader";

const theme = loadThemeSync("dark");

function paint(jsx: JSXNode, width: number, now = 0, spinnerInterval?: number): string[] {
	return createRoot(dispose => {
		try {
			if (!isUiNode(jsx)) throw new Error("expected one node");
			const env = staticEnvironment(theme, { now, ...(spinnerInterval === undefined ? {} : { spinnerInterval }) });
			return [...paintNode(env, jsx as UiNode, width).rows].map(stripEscapes);
		} finally {
			dispose();
		}
	});
}

const KINDS: Record<string, () => JSXNode> = {
	badge: () => <badge text="truncated" tone="warning" />,
	icon: () => <icon name="folder" />,
	kbd: () => <kbd keys={["ctrl", "o"]} />,
	kv: () => (
		<kv
			items={[
				{ k: "model", v: "a very long value that has to wrap across rows" },
				{ k: "cost", v: "$0.01" },
			]}
		/>
	),
	list: () => (
		<list selected="a" max={2}>
			<item key="a" label="alpha" detail="first" value="1" />
			<item key="b" label="beta" />
			<item key="c" label="gamma" />
		</list>
	),
	table: () => (
		<table
			cols={[
				{ id: "name", head: "Name", grow: 1 },
				{ id: "size", head: "Size", align: "end", priority: -1 },
			]}
			rows={[
				{ id: "1", cells: { name: "packages/tui/src/term/painters/table.ts", size: "4K" } },
				{ id: "2", cells: { name: "a", size: "12K" } },
			]}
		/>
	),
	tree: () => (
		<tree
			nodes={[
				{ id: "src", label: "src", open: true, children: [{ id: "a", label: "a.ts" }] },
				{ id: "test", label: "test", children: [{ id: "b", label: "b.ts" }] },
			]}
		/>
	),
	json: () => <json value={{ libraries: [{ id: "/facebook/react", stars: 230000 }], ok: true }} open={1} />,
	progress: () => <progress value={0.42} label="indexing" />,
	meter: () => <meter value={0.74} label="74%" total="200K" thresholds={{ warn: 0.7 }} />,
	rate: () => <rate value={42.34} unit="tok" />,
	elapsed: () => <elapsed age={4200} />,
	spinner: () => <spinner label="working" />,
	shimmer: () => <shimmer text="thinking" />,
	"chart-line": () => <chart kind="line" series={[{ label: "cpu", values: [1, 4, null, 2] }]} unit="ms" />,
	"chart-area": () => <chart kind="area" series={[2, 5, 3]} />,
	"chart-donut": () => (
		<chart
			kind="donut"
			unit="%"
			series={[
				{ label: "a", value: 30 },
				{ label: "b", value: 70 },
			]}
		/>
	),
	"chart-scatter": () => (
		<chart
			kind="scatter"
			points={[
				{ x: 1, y: 2, label: "p1" },
				{ x: -1, y: 3 },
			]}
			xLog
			xUnit="ms"
			yUnit="$"
			xLabel="latency"
			yLabel="cost"
		/>
	),
	"chart-empty": () => <chart kind="donut" series={[]} summary="no traffic" />,
};

describe("generic painters", () => {
	for (const kind in KINDS) {
		test(`${kind} fits every width`, () => {
			for (const width of [1, 8, 20, 80]) {
				for (const row of paint(KINDS[kind]!(), width)) expect(visibleWidth(row)).toBeLessThanOrEqual(width);
			}
		});
	}

	test("list marks the selection and clamps to max", () => {
		expect(paint(KINDS.list!(), 30)).toEqual(["❯ alpha  first               1", "… 2 more"]);
	});

	test("tree folds closed nodes", () => {
		expect(paint(KINDS.tree!(), 30)).toEqual(["├─ ▾ src", "│  └─ a.ts", "└─ ▸ test"]);
	});

	test("tree reveals a titled row's full text on hover instead of marquee-scrolling", () => {
		const full = "a todo that is longer than the rail";
		createRoot(dispose => {
			try {
				const tree = <tree nodes={[{ id: "task", label: full, title: full }]} />;
				if (!isUiNode(tree)) throw new Error("expected one node");
				const env = staticEnvironment(theme);
				const block = paintNode(env, tree as UiNode, 18);
				expect(stripEscapes(block.rows[0]!)).toContain("…");
				const tip = block.hits?.find(hit => hit.tip !== undefined)?.tip;
				expect(tip).toBeDefined();
				env.setHover({ node: tree as UiNode, tip });
				const revealed = paintNode(env, tree as UiNode, 18).rows.map(stripEscapes);
				expect(revealed.length).toBeGreaterThan(1);
				expect(revealed.join(" ")).toContain("longer than");
				// Every revealed row keeps the hit, so moving down the wrapped text
				// does not fold it back.
				expect(paintNode(env, tree as UiNode, 18).hits?.filter(hit => hit.tip === tip)).toHaveLength(
					revealed.length,
				);
			} finally {
				dispose();
			}
		});
	});

	test("json lists the root entries and opens one level", () => {
		expect(paint(KINDS.json!(), 60)).toEqual([
			"├ • libraries [1]",
			'    └─ 0: {id: "/facebook/react", stars: 230000}',
			"└ • ok: true",
		]);
	});

	test("spinner frames follow the clock at the spinner interval; a 0 interval holds the first", () => {
		const frames = theme.symbols.spinnerFrames;
		expect(paint(<spinner />, 10, DEFAULT_SPINNER_INTERVAL_MS * 3)).toEqual([frames[3]!]);
		expect(paint(<spinner />, 10, 250 * 2, 250)).toEqual([frames[2]!]);
		expect(paint(<spinner />, 10, DEFAULT_SPINNER_INTERVAL_MS * 3, 0)).toEqual([frames[0]!]);
	});

	test("chart variants degrade to text rows and an empty chart is its summary", () => {
		expect(
			paint(
				<chart
					kind="donut"
					unit="%"
					series={[
						{ label: "a", value: 30 },
						{ label: "b", value: 70 },
					]}
				/>,
				40,
			),
		).toEqual(["a 30%  b 70%", "100%"]);
		const scatter = paint(
			<chart
				kind="scatter"
				points={[
					{ x: 1, y: 2, label: "p1" },
					{ x: -1, y: 3 },
				]}
				xLog
				xUnit="ms"
				yUnit="$"
				xLabel="latency"
				yLabel="cost"
			/>,
			40,
		);
		expect(scatter[0]).toBe("latency · cost");
		expect(scatter).toHaveLength(2);
		expect(scatter[1]).toContain("p1 1 ms $2");
		expect(paint(<chart kind="donut" series={[]} summary="no traffic" />, 40)).toEqual(["no traffic"]);
	});

	test("elapsed counts on from the age it first painted", () => {
		expect(paint(<elapsed age={4200} />, 10, 1000)).toEqual(["4.2s"]);
		expect(paint(<elapsed age={0} stopped={65_000} format="clock" />, 10)).toEqual(["1:05"]);
		expect(formatDuration(3_725_000)).toBe("1h 2m");
	});
});
