/**
 * The user's project board: three columns of `.zeta/board/*.md` cards.
 *
 * Reads and writes only the gateway `/api/board*` routes; the card format
 * belongs to the gateway's board store. Cards move by HTML5 drag and drop,
 * with Alt+Arrow and visible move buttons as the keyboard fallback.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from "react";
import type { PagesClient } from "@linxiraos/pages-contract";
import {
	BOARD_COLUMNS,
	createBoardCard,
	deleteBoardCard,
	loadBoardCards,
	loadProjectRoots,
	moveBoardCard,
	parseTagText,
	shiftColumn,
	updateBoardCard,
	type BoardAssignee,
	type BoardCard,
	type BoardCardInput,
	type BoardColumn,
	type BoardSnapshot,
	type CreateBoardCardInput,
	type ProjectRootOption,
} from "./boardGateway";
import { defaultGatewayFetch, type GatewayFetch } from "./gatewayRequest";
import { useHostInvalidation } from "./hostEvents";
import { hostErrorMessage } from "./hostError";
import { useI18n } from "./i18n";
import "./styles/board.css";

type ColumnKey = BoardColumn;

interface EditorState {
	readonly mode: "create" | "edit";
	readonly id?: string;
	readonly column: ColumnKey;
	readonly title: string;
	readonly body: string;
	readonly tags: string;
	readonly assignee: BoardAssignee;
	readonly due: string;
}

const ASSIGNEES: readonly BoardAssignee[] = ["user", "agent"];

function columnLabel(t: (key: string) => string, column: ColumnKey): string {
	return t(`board.column.${column}`);
}

function editorForCard(card: BoardCard): EditorState {
	return {
		mode: "edit",
		id: card.id,
		column: card.column,
		title: card.title,
		body: card.body,
		tags: card.tags.join(", "),
		assignee: card.assignee,
		due: card.due ?? "",
	};
}

function inputFromEditor(editor: EditorState): BoardCardInput {
	return {
		title: editor.title.trim(),
		body: editor.body,
		tags: parseTagText(editor.tags),
		assignee: editor.assignee,
		due: editor.due,
	};
}

function CardEditor({
	editor,
	error,
	saving,
	onChange,
	onCancel,
	onSubmit,
}: {
	editor: EditorState;
	error: string;
	saving: boolean;
	onChange: (next: EditorState) => void;
	onCancel: () => void;
	onSubmit: () => void;
}) {
	const { t } = useI18n();
	const title = editor.mode === "create" ? t("board.form.createTitle") : t("board.form.edit");
	const update = <K extends keyof EditorState>(key: K, value: EditorState[K]) => onChange({ ...editor, [key]: value });
	return (
		<div className="zp-modal-backdrop" role="dialog" aria-modal="true" aria-label={title}>
			<form
				className="zp-card board-editor"
				onSubmit={(event: FormEvent) => {
					event.preventDefault();
					onSubmit();
				}}
			>
				<h1>{title}</h1>
				<label className="zp-field">
					<span>{t("board.form.title")}</span>
					<input
						className="zp-input"
						value={editor.title}
						required
						autoFocus
						spellCheck={false}
						onChange={event => update("title", event.target.value)}
					/>
				</label>
				<label className="zp-field">
					<span>{t("board.form.description")}</span>
					<textarea
						className="zp-input board-textarea"
						rows={5}
						value={editor.body}
						onChange={event => update("body", event.target.value)}
					/>
				</label>
				<div className="board-editor-row">
					<label className="zp-field">
						<span>{t("board.form.assignee")}</span>
						<select
							className="zp-input"
							value={editor.assignee}
							onChange={event => {
								const next = event.target.value;
								if (next === "user" || next === "agent") update("assignee", next);
							}}
						>
							{ASSIGNEES.map(assignee => (
								<option key={assignee} value={assignee}>
									{t(`board.assignee.${assignee}`)}
								</option>
							))}
						</select>
					</label>
					<label className="zp-field">
						<span>{t("board.form.due")}</span>
						<input
							className="zp-input"
							type="date"
							value={editor.due}
							onChange={event => update("due", event.target.value)}
						/>
					</label>
					{editor.mode === "create" ? (
						<label className="zp-field">
							<span>{t("board.form.column")}</span>
							<select
								className="zp-input"
								value={editor.column}
								onChange={event => {
									const next = event.target.value;
									if (next === "todo" || next === "doing" || next === "done") update("column", next);
								}}
							>
								{BOARD_COLUMNS.map(column => (
									<option key={column} value={column}>
										{columnLabel(t, column)}
									</option>
								))}
							</select>
						</label>
					) : null}
				</div>
				<label className="zp-field">
					<span>{t("board.form.tags")}</span>
					<input
						className="zp-input"
						value={editor.tags}
						spellCheck={false}
						onChange={event => update("tags", event.target.value)}
					/>
				</label>
				{error ? <p className="zp-error">{error}</p> : null}
				<div className="zp-actions">
					<button type="button" className="btn outline" onClick={onCancel} disabled={saving}>
						{t("board.form.cancel")}
					</button>
					<button type="submit" className="btn primary" disabled={saving || editor.title.trim() === ""}>
						{saving ? t("board.form.saving") : editor.mode === "create" ? t("board.form.create") : t("board.form.save")}
					</button>
				</div>
			</form>
		</div>
	);
}

function BoardCardView({
	card,
	moving,
	onEdit,
	onDelete,
	onMove,
	onDragStart,
	onDragEnd,
	dragging,
}: {
	card: BoardCard;
	moving: boolean;
	onEdit: () => void;
	onDelete: () => void;
	onMove: (column: ColumnKey) => void;
	onDragStart: (event: DragEvent<HTMLElement>) => void;
	onDragEnd: () => void;
	dragging: boolean;
}) {
	const { t } = useI18n();
	const previous = shiftColumn(card.column, -1);
	const next = shiftColumn(card.column, 1);
	return (
		<article
			className={`board-card${dragging ? " is-dragging" : ""}${moving ? " is-moving" : ""}`}
			draggable
			tabIndex={0}
			aria-busy={moving}
			aria-label={card.title}
			onDragStart={onDragStart}
			onDragEnd={onDragEnd}
			onKeyDown={event => {
				if (!event.altKey) return;
				const target = event.key === "ArrowLeft" ? previous : event.key === "ArrowRight" ? next : null;
				if (target === null) return;
				event.preventDefault();
				onMove(target);
			}}
		>
			<div className="board-card-head">
				<strong>{card.title}</strong>
				<span className={`board-assignee assignee-${card.assignee}`}>{t(`board.assignee.${card.assignee}`)}</span>
			</div>
			{card.due ? <span className="board-due">{t("board.card.due", { date: card.due })}</span> : null}
			{card.tags.length > 0 ? (
				<ul className="board-tags" aria-label={t("board.card.tags")}>
					{card.tags.map(tag => (
						<li key={tag} className="board-tag">
							{tag}
						</li>
					))}
				</ul>
			) : null}
			{card.body ? <p className="board-card-body">{card.body}</p> : null}
			<div className="board-card-actions">
				{previous ? (
					<button
						type="button"
						className="board-icon-button"
						title={t("board.card.moveTo", { column: columnLabel(t, previous) })}
						aria-label={t("board.card.moveTo", { column: columnLabel(t, previous) })}
						disabled={moving}
						onClick={() => onMove(previous)}
					>
						←
					</button>
				) : null}
				{next ? (
					<button
						type="button"
						className="board-icon-button"
						title={t("board.card.moveTo", { column: columnLabel(t, next) })}
						aria-label={t("board.card.moveTo", { column: columnLabel(t, next) })}
						disabled={moving}
						onClick={() => onMove(next)}
					>
						→
					</button>
				) : null}
				<span className="board-card-spacer" />
				<button type="button" className="board-text-button" onClick={onEdit} disabled={moving}>
					{t("board.card.edit")}
				</button>
				<button type="button" className="board-text-button danger" onClick={onDelete} disabled={moving}>
					{t("board.card.delete")}
				</button>
			</div>
		</article>
	);
}

export function BoardPage({
	fetcher = defaultGatewayFetch,
	client,
}: {
	fetcher?: GatewayFetch;
	client?: PagesClient;
}) {
	const { t } = useI18n();
	const [roots, setRoots] = useState<ProjectRootOption[]>([]);
	const [cwd, setCwd] = useState(() => new URLSearchParams(window.location.search).get("cwd") ?? "");
	const [rootsReady, setRootsReady] = useState(false);
	const [snapshot, setSnapshot] = useState<BoardSnapshot | null>(null);
	const [loading, setLoading] = useState(true);
	const [loadError, setLoadError] = useState("");
	const [actionError, setActionError] = useState("");
	const [editor, setEditor] = useState<EditorState | null>(null);
	const [editorError, setEditorError] = useState("");
	const [saving, setSaving] = useState(false);
	const [movingIds, setMovingIds] = useState<ReadonlySet<string>>(() => new Set());
	const [dragId, setDragId] = useState<string | null>(null);
	const [dropColumn, setDropColumn] = useState<ColumnKey | null>(null);
	const loadGeneration = useRef(0);
	const inFlight = useRef<Promise<void> | undefined>(undefined);

	const refresh = useCallback(
		async (signal?: AbortSignal, options: { quiet?: boolean; fresh?: boolean } = {}) => {
			const { quiet = false, fresh = false } = options;
			if (inFlight.current !== undefined) {
				// A scoped effect read (signal) must still start for the new root.
				if (!fresh && signal === undefined) return inFlight.current;
				await inFlight.current;
			}
			const generation = ++loadGeneration.current;
			const task = (async () => {
				if (!quiet) setLoading(true);
				setLoadError("");
				try {
					const next = await loadBoardCards(fetcher, cwd, signal);
					if (generation === loadGeneration.current && signal?.aborted !== true) setSnapshot(next);
				} catch (error) {
					if (generation === loadGeneration.current && signal?.aborted !== true) {
						setLoadError(hostErrorMessage(error, t("board.error.load")));
					}
				} finally {
					if (generation === loadGeneration.current && signal?.aborted !== true) setLoading(false);
				}
			})();
			inFlight.current = task;
			try {
				await task;
			} finally {
				if (inFlight.current === task) inFlight.current = undefined;
			}
		},
		[cwd, fetcher, t],
	);

	useHostInvalidation(
		client,
		() => {
			if (rootsReady) void refresh(undefined, { quiet: true });
		},
		{ enabled: rootsReady },
	);

	useEffect(() => {
		let active = true;
		void (async () => {
			try {
				const listed = await loadProjectRoots(fetcher);
				if (!active) return;
				setRoots(listed.options);
				setCwd(current => current || listed.defaultPath || "");
			} catch {
				// The board still works against the server's default root; the
				// selector simply offers no registered project.
			} finally {
				if (active) setRootsReady(true);
			}
		})();
		return () => {
			active = false;
		};
	}, [fetcher]);

	useEffect(() => {
		// A different root is a different board: never show the previous
		// project's cards under the new root while the request is in flight.
		setSnapshot(null);
	}, [cwd]);

	useEffect(() => {
		if (!rootsReady) return;
		const controller = new AbortController();
		void refresh(controller.signal);
		return () => controller.abort();
	}, [refresh, rootsReady]);

	useEffect(() => {
		if (!rootsReady) return;
		const url = new URL(window.location.href);
		if (cwd === "") url.searchParams.delete("cwd");
		else url.searchParams.set("cwd", cwd);
		window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
	}, [cwd, rootsReady]);

	const cards = snapshot?.cards ?? [];
	const byColumn = useMemo(
		() => new Map<ColumnKey, BoardCard[]>(BOARD_COLUMNS.map(column => [column, cards.filter(card => card.column === column)])),
		[cards],
	);
	const currentRoot = snapshot?.cwd ?? cwd;
	const selectedRoot = roots.some(option => option.path === cwd) || cwd === "" ? cwd : "__custom__";

	const upsert = useCallback(
		(card: BoardCard) => {
			setSnapshot(current => {
				if (!current) return { cwd, cards: [card], warnings: [] };
				const index = current.cards.findIndex(entry => entry.id === card.id);
				const nextCards =
					index < 0 ? [...current.cards, card] : current.cards.map(entry => (entry.id === card.id ? card : entry));
				return { ...current, cards: nextCards };
			});
		},
		[cwd],
	);

	const move = useCallback(
		async (card: BoardCard, column: ColumnKey) => {
			if (card.column === column) return;
			const from = card.column;
			setActionError("");
			setMovingIds(current => new Set(current).add(card.id));
			setSnapshot(current =>
				current === null
					? current
					: { ...current, cards: current.cards.map(entry => (entry.id === card.id ? { ...entry, column } : entry)) },
			);
			try {
				upsert(await moveBoardCard(fetcher, cwd, card.id, column));
			} catch (error) {
				setSnapshot(current =>
					current === null
						? current
						: { ...current, cards: current.cards.map(entry => (entry.id === card.id ? { ...entry, column: from } : entry)) },
				);
				setActionError(hostErrorMessage(error, t("board.error.move")));
			} finally {
				setMovingIds(current => {
					const next = new Set(current);
					next.delete(card.id);
					return next;
				});
			}
		},
		[cwd, fetcher, t, upsert],
	);

	const remove = async (card: BoardCard) => {
		if (!window.confirm(t("board.confirm.delete", { title: card.title }))) return;
		setActionError("");
		try {
			await deleteBoardCard(fetcher, cwd, card.id);
			setSnapshot(current =>
				current === null ? current : { ...current, cards: current.cards.filter(entry => entry.id !== card.id) },
			);
		} catch (error) {
			setActionError(hostErrorMessage(error, t("board.error.delete")));
		}
	};

	const save = async () => {
		if (editor === null) return;
		const input = inputFromEditor(editor);
		if (input.title === "") {
			setEditorError(t("board.form.required"));
			return;
		}
		setSaving(true);
		setEditorError("");
		try {
			if (editor.mode === "create") {
				const created: CreateBoardCardInput = { ...input, column: editor.column };
				upsert(await createBoardCard(fetcher, cwd, created));
			} else if (editor.id !== undefined) {
				upsert(await updateBoardCard(fetcher, cwd, editor.id, input));
			}
			setEditor(null);
		} catch (error) {
			setEditorError(hostErrorMessage(error, t("board.error.save")));
		} finally {
			setSaving(false);
		}
	};

	const startCreate = (column: ColumnKey) => {
		setEditorError("");
		setEditor({ mode: "create", column, title: "", body: "", tags: "", assignee: "user", due: "" });
	};

	const startEdit = (card: BoardCard) => {
		setEditorError("");
		setEditor(editorForCard(card));
	};

	const dropOn = (column: ColumnKey) => {
		const id = dragId;
		setDragId(null);
		setDropColumn(null);
		const card = cards.find(entry => entry.id === id);
		if (card) void move(card, column);
	};

	return (
		<div className="board-page">
			<div className="board-toolbar">
				<div>
					<h1>{t("board.title")}</h1>
					<p className="muted board-subtitle">{t("board.subtitle")}</p>
				</div>
				<span className="zp-spacer" />
				<label className="board-root">
					<span>{t("board.root.label")}</span>
					<select
						className="zp-input"
						value={selectedRoot}
						disabled={!rootsReady}
						onChange={event => {
							setCwd(event.target.value === "__custom__" ? "" : event.target.value);
						}}
					>
						<option value="">{t("board.root.serverDefault")}</option>
						{roots.map(option => (
							<option key={option.path} value={option.path}>
								{option.label}
							</option>
						))}
						{selectedRoot === "__custom__" ? <option value="__custom__">{cwd}</option> : null}
					</select>
				</label>
				<button type="button" className="btn outline" onClick={() => void refresh()} disabled={loading}>
					{t("board.refresh")}
				</button>
			</div>
			{currentRoot !== "" ? (
				<code className="board-current-root" title={currentRoot}>
					{t("board.cwd", { path: currentRoot })}
				</code>
			) : null}
			{loadError ? (
				<div className="board-banner error" role="alert">
					<span>{loadError}</span>
					<button type="button" className="btn outline" onClick={() => void refresh()}>
						{t("board.error.retry")}
					</button>
				</div>
			) : null}
			{actionError ? (
				<div className="board-banner error" role="alert">
					<span>{actionError}</span>
					<button type="button" className="board-text-button" onClick={() => setActionError("")}>
						{t("board.dismiss")}
					</button>
				</div>
			) : null}
			{snapshot && snapshot.warnings.length > 0 ? (
				<div className="board-banner warning">
					<strong>{t("board.warning.title")}</strong>
					<ul>
						{snapshot.warnings.map(warning => (
							<li key={warning.file}>
								{t("board.warning.file", { file: warning.file, reason: warning.reason })}
							</li>
						))}
					</ul>
				</div>
			) : null}
			{loading && snapshot === null ? <p className="muted">{t("board.loading")}</p> : null}
			<div className="board-columns">
				{BOARD_COLUMNS.map(column => {
					const columnCards = byColumn.get(column) ?? [];
					return (
						<section
							key={column}
							className={`board-column${dropColumn === column ? " is-drop-target" : ""}`}
							aria-label={columnLabel(t, column)}
							onDragOver={(event: DragEvent<HTMLElement>) => {
								if (dragId === null) return;
								event.preventDefault();
								event.dataTransfer.dropEffect = "move";
								setDropColumn(column);
							}}
							onDragLeave={event => {
								if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropColumn(null);
							}}
							onDrop={(event: DragEvent<HTMLElement>) => {
								event.preventDefault();
								dropOn(column);
							}}
						>
							<header className="board-column-head">
								<h2>{columnLabel(t, column)}</h2>
								<span className="board-column-count">{columnCards.length}</span>
								<span className="zp-spacer" />
								<button
									type="button"
									className="board-text-button"
									aria-label={t("board.addCard")}
									onClick={() => startCreate(column)}
								>
									+
								</button>
							</header>
							<div className="board-column-body">
								{columnCards.length === 0 ? <p className="board-empty">{t("board.empty")}</p> : null}
								{columnCards.map(card => (
									<BoardCardView
										key={card.id}
										card={card}
										dragging={dragId === card.id}
										moving={movingIds.has(card.id)}
										onEdit={() => startEdit(card)}
										onDelete={() => void remove(card)}
										onMove={target => void move(card, target)}
										onDragStart={event => {
											event.dataTransfer.setData("text/plain", card.id);
											event.dataTransfer.effectAllowed = "move";
											setDragId(card.id);
										}}
										onDragEnd={() => {
											setDragId(null);
											setDropColumn(null);
										}}
									/>
								))}
							</div>
						</section>
					);
				})}
			</div>
			{editor ? (
				<CardEditor
					editor={editor}
					error={editorError}
					saving={saving}
					onChange={setEditor}
					onCancel={() => {
						if (!saving) setEditor(null);
					}}
					onSubmit={() => void save()}
				/>
			) : null}
		</div>
	);
}
