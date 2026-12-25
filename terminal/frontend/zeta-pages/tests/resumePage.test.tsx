/**
 * Resume page: history row mapping (malformed rows skipped), search/archived/
 * hidden state, empty and error rendering, the read-only transcript panel, and
 * the confirmed storage-cleanup actions.
 *
 * The page reads `history.list` and `conversation.open`; the only command it
 * ever issues is `session.delete` from a confirmed cleanup action. These tests
 * pin the suggestion filter/order, both confirmation states, and that usage is
 * erased only by the explicit advanced request.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test } from "vitest";
import type {
	ConversationOpenResult,
	PagesClient,
	SessionHistoryEntry,
	SessionHistoryReadModel,
} from "@linxiraos/pages-contract";
import { setLocale } from "../../i18n";
import {
	AGENT_OPEN_MESSAGE,
	agentOpenMessage,
	railTargetOrigin,
	ResumePageView,
	ResumeTranscriptPanel,
	type ResumeCleanupPending,
	type ResumeCleanupSuggestion,
} from "../ResumePage";
import {
	deleteResumeSession,
	filterResumeEntries,
	formatResumeSize,
	groupResumeEntries,
	loadResumeHistory,
	loadResumeTranscript,
	relativeTimeParts,
	resumeCleanupSuggestions,
	resumeEntries,
	resumeEntry,
	resumeEntryTitle,
	resumeTaskText,
	sortResumeEntries,
	transcriptMessages,
} from "../resumeGateway";

afterEach(() => setLocale("en"));

const T0 = "2026-12-21T10:00:00.000Z";

/** A wire-shaped history row (`history.list` sends branded ids as strings). */
function row(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		historyId: "h-a",
		threadId: "t-a",
		environmentId: "env-1",
		sessionId: "s-a",
		workspaceId: "ws-a",
		workspaceName: "zeta",
		title: "Fix the resume page",
		summary: "Add a resume page to the pages bundle",
		startedAt: T0,
		lastActiveAt: T0,
		messageCount: 12,
		status: "active",
		...overrides,
	};
}

function entry(overrides: Partial<SessionHistoryEntry> = {}): SessionHistoryEntry {
	return {
		historyId: "h-a" as SessionHistoryEntry["historyId"],
		threadId: "t-a" as SessionHistoryEntry["threadId"],
		environmentId: "env-1" as SessionHistoryEntry["environmentId"],
		sessionId: "s-a" as SessionHistoryEntry["sessionId"],
		workspaceName: "zeta",
		title: "Fix the resume page",
		startedAt: T0,
		lastActiveAt: T0,
		messageCount: 12,
		status: "active",
		...overrides,
	};
}

function noop() {}

function renderView(overrides: Partial<Parameters<typeof ResumePageView>[0]> = {}): string {
	return renderToStaticMarkup(
		<ResumePageView
			status="active"
			query=""
			includeHidden={false}
			entries={[entry()]}
			total={1}
			loading={false}
			error=""
			selected={undefined}
			transcript={undefined}
			transcriptLoading={false}
			transcriptError=""
			locale="en"
			onStatusChange={noop}
			onQueryChange={noop}
			onToggleHidden={noop}
			onSelect={noop}
			onCloseDetail={noop}
			onRefresh={noop}
			cleanupSuggestions={[]}
			cleanupPending={undefined}
			cleanupBusy={false}
			cleanupError=""
			cleanupNotice=""
			onRequestCleanup={noop}
			onCancelCleanup={noop}
			onConfirmCleanup={noop}
			{...overrides}
		/>,
	);
}

describe("history.list row mapping", () => {
	test("maps a full row and keeps Host ordering fields verbatim", () => {
		const mapped = resumeEntry(row());
		expect(mapped).toBeDefined();
		expect(mapped?.workspaceName).toBe("zeta");
		expect(mapped?.title).toBe("Fix the resume page");
		expect(mapped?.messageCount).toBe(12);
		expect(mapped?.status).toBe("active");
		expect(mapped?.lastActiveAt).toBe(T0);
	});

	test("skips malformed rows instead of inventing fields", () => {
		const malformed = [
			row({ historyId: undefined }),
			row({ threadId: "" }),
			row({ environmentId: 42 }),
			row({ startedAt: "not-a-date" }),
			row({ lastActiveAt: undefined }),
			row({ messageCount: -1 }),
			row({ messageCount: "12" }),
			row({ status: "closed" }),
			"not-an-object",
			null,
		];
		for (const value of malformed) expect(resumeEntry(value), JSON.stringify(value)).toBeUndefined();
		const rows = resumeEntries([row({ historyId: "h-ok" }), ...malformed]);
		expect(rows).toHaveLength(1);
		expect(rows[0]?.historyId).toBe("h-ok");
	});

	test("keeps archived rows and an IM origin, drops a malformed task summary", () => {
		expect(resumeEntry(row({ status: "archived" }))?.status).toBe("archived");
		expect(resumeEntry(row({ origin: { kind: "im", channel: "telegram" } }))?.origin).toEqual({ kind: "im" });
		expect(resumeEntry(row({ origin: { kind: "web" } }))?.origin).toBeUndefined();
		expect(resumeEntry(row({ taskSummary: { status: "completed" } }))?.taskSummary).toBeUndefined();
		expect(
			resumeEntry(row({ taskSummary: { status: "completed", source: "completed_turn", result: "done" } }))
				?.taskSummary,
		).toEqual({ status: "completed", source: "completed_turn", result: "done" });
	});

	test("loadResumeHistory passes status/includeHidden and degrades a bad total only from the rows it kept", async () => {
		const calls: unknown[] = [];
		const client = {
			query: async (name: string, input: unknown) => {
				calls.push({ name, input });
				return { entries: [row({ historyId: "h-1" }), { bogus: true }], total: Number.NaN } as unknown as SessionHistoryReadModel;
			},
		} as unknown as Pick<PagesClient, "query">;
		const result = await loadResumeHistory(client, { status: "archived", includeHidden: true });
		expect(calls).toEqual([
			{ name: "history.list", input: { limit: 200, status: "archived", includeHidden: true } },
		]);
		expect(result.entries).toHaveLength(1);
		// A non-numeric `total` falls back to the rows actually kept.
		expect(result.total).toBe(1);
	});
});

describe("row search, grouping and labels", () => {
	const entries = [
		entry({ historyId: "h-1" as never, title: "Alpha fix", lastActiveAt: "2026-12-21T09:00:00.000Z" }),
		entry({
			historyId: "h-2" as never,
			title: undefined,
			summary: "Beta summary only",
			workspaceName: "omega",
			lastActiveAt: "2026-12-21T11:00:00.000Z",
		}),
		entry({ historyId: "h-3" as never, title: "Gamma", workspaceName: undefined }),
	];

	test("search matches title, summary and workspace case-insensitively", () => {
		expect(filterResumeEntries(entries, "").map(item => item.historyId)).toEqual(["h-1", "h-2", "h-3"]);
		expect(filterResumeEntries(entries, "  ALPHA ").map(item => item.historyId)).toEqual(["h-1"]);
		expect(filterResumeEntries(entries, "summary").map(item => item.historyId)).toEqual(["h-2"]);
		expect(filterResumeEntries(entries, "omega").map(item => item.historyId)).toEqual(["h-2"]);
		expect(filterResumeEntries(entries, "nothing-here")).toEqual([]);
	});

	test("sorting is newest-lastActive first and does not mutate the input", () => {
		const sorted = sortResumeEntries(entries);
		expect(sorted.map(item => item.historyId)).toEqual(["h-2", "h-3", "h-1"]);
		expect(entries.map(item => item.historyId)).toEqual(["h-1", "h-2", "h-3"]);
	});

	test("groups keep first-appearance order and a missing workspace stays its own group", () => {
		const groups = groupResumeEntries(sortResumeEntries(entries));
		expect(groups.map(group => group.name)).toEqual(["omega", undefined, "zeta"]);
		expect(groups[1]?.entries.map(item => item.historyId)).toEqual(["h-3"]);
	});

	test("title falls back to the summary's first line; task text follows the Host projection", () => {
		expect(resumeEntryTitle(entry())).toBe("Fix the resume page");
		expect(resumeEntryTitle(entry({ title: undefined, summary: "first\nsecond" }))).toBe("first");
		expect(resumeEntryTitle(entry({ title: undefined, summary: undefined }))).toBeUndefined();
		expect(
			resumeTaskText(
				entry({ taskSummary: { status: "completed", source: "completed_turn", result: "done", intent: "do it" } }),
			),
		).toBe("done");
		expect(
			resumeTaskText(entry({ taskSummary: { status: "incomplete", source: "open_turn", intent: "do it" } })),
		).toBe("do it");
		expect(resumeTaskText(entry({ summary: "plain" }))).toBe("plain");
	});

	test("relative time buckets go now → minutes → hours → days → a real date", () => {
		const now = Date.parse("2026-12-21T12:00:00.000Z");
		expect(relativeTimeParts("2026-12-21T11:59:30.000Z", now)).toEqual({ unit: "now", value: 0 });
		expect(relativeTimeParts("2026-12-21T11:30:00.000Z", now)).toEqual({ unit: "minute", value: 30 });
		expect(relativeTimeParts("2026-12-21T09:00:00.000Z", now)).toEqual({ unit: "hour", value: 3 });
		expect(relativeTimeParts("2026-12-19T12:00:00.000Z", now)).toEqual({ unit: "day", value: 2 });
		expect(relativeTimeParts("2026-12-01T12:00:00.000Z", now)?.unit).toBe("date");
		expect(relativeTimeParts("garbage", now)).toBeUndefined();
	});
});

describe("conversation.open transcript mapping", () => {
	const page: ConversationOpenResult = {
		target: { kind: "session", sessionId: "s-a" as never, conversationSessionId: "s-a" as never },
		page: {
			runtimeEpoch: 1 as never,
			sessionId: "s-a" as never,
			branchLeafId: null,
			headCursor: "head" as never,
			hasMoreBefore: true,
			items: [
				{
					kind: "message",
					itemId: "m1",
					parentId: null,
					createdAt: T0,
					role: "user",
					content: [{ type: "text", text: "hello" }],
				},
				{
					kind: "message",
					itemId: "m2",
					parentId: "m1",
					createdAt: T0,
					role: "assistant",
					content: [{ type: "toolCall", toolCallId: "c1", toolName: "read" }],
				},
				{ kind: "compaction", itemId: "c", parentId: null, createdAt: T0, summary: "compacted" },
				{
					kind: "message",
					itemId: "m3",
					parentId: "m2",
					createdAt: T0,
					role: "assistant",
					content: [{ type: "thinking", text: "hidden thought" }],
				},
			],
		},
	};

	test("keeps text and tool rows, drops thinking-only and non-message items", () => {
		const messages = transcriptMessages(page.page.items);
		expect(messages.map(message => message.itemId)).toEqual(["m1", "m2"]);
		expect(messages[0]).toMatchObject({ role: "user", text: "hello" });
		expect(messages[1]).toMatchObject({ toolName: "read", text: "" });
	});

	test("loadResumeTranscript opens the session page and reports older entries", async () => {
		const calls: unknown[] = [];
		const client = {
			query: async (name: string, input: unknown) => {
				calls.push({ name, input });
				return page;
			},
		} as unknown as Pick<PagesClient, "query">;
		const transcript = await loadResumeTranscript(client, "s-a" as never, 25);
		expect(calls).toEqual([
			{ name: "conversation.open", input: { target: { kind: "session", sessionId: "s-a" }, limit: 25 } },
		]);
		expect(transcript.hasMoreBefore).toBe(true);
		expect(transcript.messages).toHaveLength(2);
	});
});

describe("ResumePageView rendering", () => {
	test("rail variant renders the list only and leaves the row click to the host", () => {
		setLocale("en");
		const markup = renderView({ variant: "rail", onOpenAgent: noop });
		expect(markup).toContain('class="resume-page is-rail"');
		expect(markup).not.toContain("Resume sessions");
		expect(markup).not.toContain("resume-detail");
		expect(markup).toContain("Fix the resume page");
		expect(markup).toContain("1 of 1");
	});

	test("agent open message carries only stable ids", () => {
		expect(agentOpenMessage(entry())).toEqual({
			type: AGENT_OPEN_MESSAGE,
			sessionId: "s-a",
			historyId: "h-a",
		});
	});

	test("agent rail target origin falls back to the page origin unless the host opts into *", () => {
		expect(railTargetOrigin("*", "https://self.example")).toBe("*");
		expect(railTargetOrigin(" https://mygo.example/app ", "https://self.example")).toBe("https://mygo.example");
		expect(railTargetOrigin("not a url", "https://self.example")).toBe("https://self.example");
		expect(railTargetOrigin(undefined, "https://self.example")).toBe("https://self.example");
	});
	test("renders real rows grouped by workspace with count and relative time", () => {
		setLocale("en");
		const markup = renderView({
			entries: [
				entry({ lastActiveAt: new Date(Date.now() - 3 * 60_000).toISOString() }),
				entry({
					historyId: "h-b" as never,
					title: "Other repo work",
					workspaceName: "omega",
					messageCount: 1,
				}),
			],
			total: 2,
		});
		expect(markup).toContain("Resume sessions");
		expect(markup).toContain("Fix the resume page");
		expect(markup).toContain("Other repo work");
		expect(markup).toContain("zeta");
		expect(markup).toContain("omega");
		expect(markup).toContain("12 messages");
		expect(markup).toContain("1 message");
		expect(markup).toContain("3 min ago");
		expect(markup).toContain("2 of 2");
	});

	test("search and status controls are present and reflect their state", () => {
		const markup = renderView({ query: "alpha", status: "archived", includeHidden: true });
		expect(markup).toContain('type="search"');
		expect(markup).toContain('value="alpha"');
		expect(markup).toContain('role="tablist"');
		expect(markup).toContain('aria-selected="true"');
		expect(markup).toContain("Show hidden");
		expect(markup).toContain('type="checkbox"');
		expect(markup).toMatch(/<input type="checkbox" checked=""/);
	});

	test("an empty search result explains the query instead of showing an empty list", () => {
		const markup = renderView({ query: "zzz" });
		expect(markup).toContain("No sessions match");
		expect(markup).toContain("zzz");
		expect(markup).not.toContain("Fix the resume page");
	});

	test("empty active and archived states are distinct", () => {
		const active = renderView({ entries: [], total: 0, status: "active" });
		expect(active).toContain("No active sessions yet.");
		const archived = renderView({ entries: [], total: 0, status: "archived" });
		expect(archived).toContain("No archived sessions.");
	});

	test("loading with no rows shows the loading state; a failed load shows the Host text verbatim", () => {
		const loading = renderView({ entries: [], total: 0, loading: true });
		expect(loading).toContain("Loading sessions");
		const failed = renderView({ entries: [], total: 0, error: "GET /api/sessions → 500: index unavailable" });
		expect(failed).toContain("Could not load sessions");
		expect(failed).toContain("GET /api/sessions → 500: index unavailable");
	});

	test("a failed refresh keeps the stale rows and shows the error banner", () => {
		const markup = renderView({ error: "sessions index is locked" });
		expect(markup).toContain("Fix the resume page");
		expect(markup).toContain('role="alert"');
		expect(markup).toContain("sessions index is locked");
	});

	test("selecting a row renders the read-only transcript with no prompt controls", () => {
		const markup = renderView({
			selected: entry(),
			transcript: {
				messages: [
					{ itemId: "m1", role: "user", text: "please fix" },
					{ itemId: "m2", role: "assistant", text: "fixed" },
				],
				hasMoreBefore: true,
			},
		});
		expect(markup).toContain("Read-only transcript");
		expect(markup).toContain("please fix");
		expect(markup).toContain("fixed");
		expect(markup).toContain("Older entries exist");
		// No composer, prompt, steer, resume or delete action anywhere.
		expect(markup).not.toContain("<textarea");
		expect(markup).not.toMatch(/>\s*(Send|Prompt|Steer|Resume|Delete)\s*</u);
	});

	test("the transcript panel reports its own load error and empty state", () => {
		const error = renderToStaticMarkup(
			<ResumeTranscriptPanel
				entry={entry()}
				transcript={undefined}
				loading={false}
				error="CURSOR_STALE: transcript moved"
				locale="en"
				onClose={noop}
			/>,
		);
		expect(error).toContain("CURSOR_STALE: transcript moved");
		const empty = renderToStaticMarkup(
			<ResumeTranscriptPanel
				entry={entry()}
				transcript={{ messages: [], hasMoreBefore: false }}
				loading={false}
				error=""
				locale="en"
				onClose={noop}
			/>,
		);
		expect(empty).toContain("no transcript messages");
	});

	test("renders Chinese copy for the same page state", () => {
		setLocale("zh-CN");
		const markup = renderView({ entries: [], total: 0, status: "archived" });
		expect(markup).toContain("会话续接");
		expect(markup).toContain("没有已归档的会话。");
		expect(markup).toContain("已归档");
	});
});

describe("storage cleanup suggestions", () => {
	const NOW = Date.parse("2026-12-25T12:00:00.000Z");
	const day = 24 * 60 * 60 * 1000;

	function aged(days: number): string {
		return new Date(NOW - days * day).toISOString();
	}

	function suggest(entries: readonly SessionHistoryEntry[]): readonly ResumeCleanupSuggestion[] {
		return resumeCleanupSuggestions(entries, NOW);
	}

	test("suggests active personal sessions that are old, large or long", () => {
		expect(suggest([entry({ lastActiveAt: aged(40), sizeBytes: 1_000, messageCount: 3 })])).toHaveLength(1);
		expect(suggest([entry({ lastActiveAt: aged(8), sizeBytes: 9 * 1024 * 1024 })])).toHaveLength(1);
		expect(suggest([entry({ lastActiveAt: aged(8), sizeBytes: 1_000, messageCount: 250 })])).toHaveLength(1);
	});

	test("skips recent, pinned, archived and IM sessions and rows under the age floor", () => {
		expect(suggest([entry({ lastActiveAt: aged(3), sizeBytes: 1_000, messageCount: 10 })])).toEqual([]);
		expect(suggest([entry({ lastActiveAt: aged(5), sizeBytes: 1_000, messageCount: 10 })])).toEqual([]);
		expect(suggest([entry({ lastActiveAt: aged(40), pinned: true })])).toEqual([]);
		expect(suggest([entry({ lastActiveAt: aged(40), status: "archived" })])).toEqual([]);
		expect(suggest([entry({ lastActiveAt: aged(40), origin: { kind: "im" } })])).toEqual([]);
	});

	test("orders largest first, then oldest, then longest", () => {
		const rows = [
			entry({ historyId: "h-old" as never, lastActiveAt: aged(50), sizeBytes: 1 * 1024 * 1024, messageCount: 5 }),
			entry({ historyId: "h-big" as never, lastActiveAt: aged(10), sizeBytes: 20 * 1024 * 1024, messageCount: 5 }),
			entry({ historyId: "h-mid" as never, lastActiveAt: aged(35), sizeBytes: 5 * 1024 * 1024, messageCount: 5 }),
			entry({
				historyId: "h-tie-new" as never,
				lastActiveAt: aged(35),
				sizeBytes: 2 * 1024 * 1024,
				messageCount: 5,
			}),
			entry({
				historyId: "h-tie-old" as never,
				lastActiveAt: aged(40),
				sizeBytes: 2 * 1024 * 1024,
				messageCount: 5,
			}),
		];
		expect(suggest(rows).map(suggestion => String(suggestion.entry.historyId))).toEqual([
			"h-big",
			"h-mid",
			"h-tie-old",
			"h-tie-new",
			"h-old",
		]);
	});

	test("caps the review list and reports every crossed reason with a whole-day age", () => {
		const rows = Array.from({ length: 7 }, (_, index) =>
			entry({
				historyId: `h-${index}` as never,
				lastActiveAt: aged(40 + index),
				sizeBytes: 9 * 1024 * 1024,
				messageCount: 250,
			}),
		);
		const suggestions = suggest(rows);
		expect(suggestions).toHaveLength(5);
		expect(suggestions[0]?.reasons).toEqual(["old", "large", "long"]);
		expect(suggestions[0]?.ageDays).toBe(46);
	});

	test("missing sizeBytes still qualifies by age and sorts after sized rows", () => {
		const suggestions = suggest([
			entry({ historyId: "h-unsized" as never, lastActiveAt: aged(45), sizeBytes: undefined }),
			entry({ historyId: "h-sized" as never, lastActiveAt: aged(45), sizeBytes: 1 }),
		]);
		expect(suggestions.map(suggestion => String(suggestion.entry.historyId))).toEqual(["h-sized", "h-unsized"]);
	});

	test("formats sizes with shared binary units", () => {
		expect(formatResumeSize(0, "en")).toBe("0 B");
		expect(formatResumeSize(1536, "en")).toBe("1.5 KB");
		expect(formatResumeSize(8 * 1024 * 1024, "en")).toBe("8 MB");
		expect(formatResumeSize(12.5 * 1024 * 1024, "en")).toBe("12.5 MB");
	});
});

describe("cleanup confirmation and copy", () => {
	const suggestion: ResumeCleanupSuggestion = {
		entry: entry({
			sizeBytes: 9 * 1024 * 1024,
			lastActiveAt: new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString(),
		}),
		ageDays: 40,
		reasons: ["old", "large"],
	};

	test("shows the safe delete and the separate advanced erase action", () => {
		setLocale("zh-CN");
		const markup = renderView({ cleanupSuggestions: [suggestion] });
		expect(markup).toContain("删除内容");
		expect(markup).toContain("清除用量…");
		expect(markup).toContain("9 MB");
		expect(markup).toContain("40 天未使用");
		expect(markup).toContain("较久");
	});

	test("the safe confirmation states that usage history is kept", () => {
		setLocale("zh-CN");
		const pending: ResumeCleanupPending = { suggestion, eraseUsage: false };
		const markup = renderView({ cleanupSuggestions: [suggestion], cleanupPending: pending });
		expect(markup).toContain("删除内容，保留历史用量");
		expect(markup).toContain("仍保留在统计中");
		expect(markup).toContain("取消");
		expect(markup).not.toContain("清除历史用量");
	});

	test("the advanced confirmation names the usage erase and is never the default", () => {
		setLocale("zh-CN");
		const pending: ResumeCleanupPending = { suggestion, eraseUsage: true };
		const markup = renderView({ cleanupSuggestions: [suggestion], cleanupPending: pending });
		expect(markup).toContain("删除内容并清除历史用量");
		expect(markup).toContain("清除本会话记录的 Token 用量");
		expect(markup).toContain("取消");
		// Without a pending confirmation the page renders no confirm button at all.
		const idle = renderView({ cleanupSuggestions: [suggestion] });
		expect(idle).not.toContain("删除内容，保留历史用量");
		expect(idle).not.toContain("删除内容并清除历史用量");
	});

	test("cleanup copy never uses compaction terminology", () => {
		setLocale("zh-CN");
		const markup = renderView({
			cleanupSuggestions: [suggestion],
			cleanupPending: { suggestion, eraseUsage: true },
		});
		expect(markup).not.toContain("压缩");
		expect(markup).not.toContain("compact");
	});
});

describe("session.delete request", () => {
	/** Fake client that answers `command()` and replays one completed receipt. */
	function fakeClient(calls: Array<{ name: string; input: unknown }>): PagesClient {
		return {
			command: async (name: string, input: unknown) => {
				calls.push({ name, input });
				return {
					commandName: name,
					requestId: "req-1",
					status: "local_pending",
					idempotencyKey: "key-1",
					issuedAt: "2026-12-25T00:00:00.000Z",
				};
			},
			subscribe: (_scope: unknown, listener: (event: unknown) => void) => {
				queueMicrotask(() =>
					listener({
						kind: "command.receipt",
						authorityEpoch: 1,
						stateVersion: 1,
						cursor: "c1",
						occurredAt: "2026-12-25T00:00:00.000Z",
						receipt: {
							requestId: "req-1",
							commandName: "session.delete",
							status: "completed",
							result: { applied: true, runtimeEffect: "immediate" },
							observedAt: "2026-12-25T00:00:00.000Z",
						},
					}),
				);
				return () => {};
			},
		} as unknown as PagesClient;
	}

	test("default delete omits purgeUsage so the Host keeps usage", async () => {
		const calls: Array<{ name: string; input: unknown }> = [];
		await deleteResumeSession(fakeClient(calls), entry(), { purgeUsage: false });
		expect(calls).toEqual([{ name: "session.delete", input: { threadId: "t-a" } }]);
	});

	test("the advanced erase sends purgeUsage only when requested", async () => {
		const calls: Array<{ name: string; input: unknown }> = [];
		await deleteResumeSession(fakeClient(calls), entry(), { purgeUsage: true });
		expect(calls).toEqual([{ name: "session.delete", input: { threadId: "t-a", purgeUsage: true } }]);
	});
});
