/**
 * `/pages/models` — read-only model-control surface.
 *
 * The page renders one `ModelsControlSnapshot` fetched from
 * `GET /api/models/control`. The default view is a focused agent-control
 * graph (scenario → agent/team/vibe target → role → model/fallback); the
 * details view keeps the full tables. The catalog can contain thousands of
 * models, so the typed-model browser filters and pages instead of mounting
 * every row. No second state and no config writer live here.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PagesClient } from "@linxiraos/pages-contract";
import { useHostInvalidation } from "./hostEvents";
import { pickLocale } from "./i18n";
import {
	filterKindModels,
	listModelProviders,
	MODEL_BROWSER_PAGE_SIZE,
	preferredModelKind,
	sliceModelsPage,
} from "./modelsCatalog";
import {
	type AgentControlGraph,
	type AgentGraphExample,
	type AgentGraphNode,
	type AgentGraphNodeKind,
	buildAgentControlGraph,
	buildAgentGraphExample,
	layoutAgentControlGraph,
} from "./modelsAgentGraph";
import {
	type ControlModelKind,
	fetchModelsControl,
	type ModelControlChain,
	type ModelControlKindSection,
	type ModelControlProvider,
	type ModelControlRole,
	type ModelControlScenario,
	type ModelControlTarget,
	type ModelDataBoundary,
	type ModelsControlFetcher,
	type ModelsControlSnapshot,
	type ScenarioBoundaryOutcome,
} from "./modelsControl";
import "./models.css";

const KIND_LABELS: Readonly<Record<ControlModelKind, readonly [string, string]>> = {
	chat: ["对话", "Chat"],
	image: ["图像", "Image"],
	tts: ["语音合成", "TTS"],
	stt: ["语音转写", "STT"],
	decision: ["决策", "Decision"],
	embedding: ["向量", "Embedding"],
	search: ["搜索", "Search"],
	rerank: ["重排", "Rerank"],
	video: ["视频", "Video"],
};

const SCOPE_LABELS: Readonly<Record<string, readonly [string, string]>> = {
	resume: ["恢复", "Resume"],
	retry: ["重试", "Retry"],
	role: ["角色", "Role"],
	agent: ["子代理", "Agent"],
	mode: ["模式", "Mode"],
	chat: ["对话", "Chat"],
	image: ["图像", "Image"],
	tts: ["语音合成", "TTS"],
	stt: ["语音转写", "STT"],
	decision: ["决策", "Decision"],
	embedding: ["向量", "Embedding"],
	"legacy-retry": ["旧版重试", "Legacy retry"],
};

const BOUNDARY_LABELS: Readonly<Record<ModelDataBoundary, readonly [string, string]>> = {
	local: ["本机", "Local"],
	private: ["私有部署", "Private"],
	public: ["公共", "Public"],
};

const OUTCOME_LABELS: Readonly<Record<ScenarioBoundaryOutcome, readonly [string, string]>> = {
	allowed: ["允许", "Allowed"],
	fallback: ["已回退", "Fell back"],
	refused: ["拒绝", "Refused"],
	advisory: ["越界告警", "Advisory"],
	unresolved: ["未解析", "Unresolved"],
};

const SOURCE_LABELS: Readonly<Record<ModelControlTarget["source"], readonly [string, string]>> = {
	agent: ["代理覆盖", "Agent override"],
	role: ["角色", "Role"],
	default: ["默认", "Default"],
};

const GRAPH_NODE_LABELS: Readonly<Record<AgentGraphNodeKind, readonly [string, string]>> = {
	scenario: ["场景边界", "Scenario"],
	agent: ["子代理", "Agent"],
	team: ["Team 目标", "Team target"],
	vibe: ["Vibe 目标", "Vibe target"],
	role: ["角色", "Role"],
	model: ["模型", "Model"],
	fallback: ["回退选择器", "Fallback selector"],
};

const OUTCOME_CHIPS: Readonly<Record<ScenarioBoundaryOutcome, string>> = {
	allowed: "chip green xs",
	fallback: "chip blue xs",
	refused: "chip red xs",
	advisory: "chip amber xs",
	unresolved: "chip gray xs",
};

function kindLabel(kind: ControlModelKind): string {
	return pickLocale(...KIND_LABELS[kind]);
}

function sourceLabel(source: ModelControlTarget["source"]): string {
	return pickLocale(...SOURCE_LABELS[source]);
}

function boundaryLabel(boundary: ModelDataBoundary): string {
	return pickLocale(...BOUNDARY_LABELS[boundary]);
}

function graphNodeLabel(kind: AgentGraphNodeKind): string {
	return pickLocale(...GRAPH_NODE_LABELS[kind]);
}

function fallbackChainList(chains: readonly ModelControlChain[]) {
	if (chains.length === 0) return <p className="models-empty">{pickLocale("未配置", "Not configured")}</p>;
	return (
		<ul className="models-chains">
			{chains.map(chain => (
				<li key={chain.key}>
					<code className="models-chain-key">{chain.key}</code>
					<div className="models-chain-entries">
						{chain.chain.length === 0 ? (
							<span className="muted">{pickLocale("显式禁用", "explicitly disabled")}</span>
						) : (
							chain.chain.map((entry, index) => (
								<span key={`${entry}:${index}`} className="chip outline xs mono">
									{entry}
								</span>
							))
						)}
					</div>
					{chain.duplicates.length > 0 ? (
						<p className="models-duplicates">
							{pickLocale("已折叠重复项：", "duplicates collapsed: ")}
							{chain.duplicates.map(duplicate => `${duplicate.removed} → ${duplicate.kept}`).join("; ")}
						</p>
					) : null}
					{chain.sameModelDifferentEffort.length > 0 ? (
						<p className="models-duplicates">
							{pickLocale("同一模型不同推理档：", "same model at different effort: ")}
							{chain.sameModelDifferentEffort
								.map(entry => `${entry.modelKey} (${entry.thinkingLevels.join(", ")})`)
								.join("; ")}
						</p>
					) : null}
				</li>
			))}
		</ul>
	);
}

function RoleTable({ roles }: { roles: readonly ModelControlRole[] }) {
	if (roles.length === 0)
		return <p className="models-empty">{pickLocale("没有已配置的角色", "No configured roles")}</p>;
	return (
		<div className="models-table-wrap">
			<table className="models-table">
				<thead>
					<tr>
						<th>{pickLocale("角色", "Role")}</th>
						<th>{pickLocale("选择器", "Selector")}</th>
						<th>{pickLocale("解析结果", "Resolved")}</th>
						<th>{pickLocale("回退链", "Fallback")}</th>
					</tr>
				</thead>
				<tbody>
					{roles.map(role => (
						<tr key={role.role}>
							<td>
								<span className="chip purple sm">{role.role}</span>
							</td>
							<td className="mono">{role.selector ?? "—"}</td>
							<td>
								{role.resolved ? (
									<span>
										<span className="mono">{role.resolved.name}</span>{" "}
										<span className="chip gray xs">{kindLabel(role.resolved.kind)}</span>
										{role.thinkingLevel ? <span className="chip blue xs">{role.thinkingLevel}</span> : null}
									</span>
								) : (
									<span className="muted">{pickLocale("未解析", "unresolved")}</span>
								)}
								{role.warning ? <p className="models-warning">{role.warning}</p> : null}
							</td>
							<td>
								{role.fallback.length === 0 ? (
									<span className="muted">—</span>
								) : (
									<span className="models-chain-entries">
										{role.fallback.map((entry, index) => (
											<span key={`${entry}:${index}`} className="chip outline xs mono">
												{entry}
											</span>
										))}
									</span>
								)}
								{role.fallbackSource ? (
									<p className="models-source">
										{pickLocale("来源：", "source: ")}
										{role.fallbackSource}
									</p>
								) : null}
							</td>
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

function TargetTable({
	title,
	empty,
	targets,
}: {
	title: string;
	empty: string;
	targets: readonly ModelControlTarget[];
}) {
	return (
		<section className="models-section card">
			<header className="models-section-head">
				<h2>{title}</h2>
				<span className="chip gray xs">{targets.length}</span>
			</header>
			{targets.length === 0 ? (
				<p className="models-empty">{empty}</p>
			) : (
				<div className="models-table-wrap">
					<table className="models-table">
						<thead>
							<tr>
								<th>{pickLocale("目标", "Target")}</th>
								<th>{pickLocale("角色", "Role")}</th>
								<th>{pickLocale("选择器", "Selector")}</th>
								<th>{pickLocale("解析结果", "Resolved")}</th>
								<th>{pickLocale("来源", "Source")}</th>
								<th>{pickLocale("回退链", "Fallback")}</th>
							</tr>
						</thead>
						<tbody>
							{targets.map(target => (
								<tr key={`${target.kind}:${target.target}`}>
									<td>
										<span className="chip purple sm">{target.target}</span>
									</td>
									<td className="mono">{target.role}</td>
									<td className="mono">{target.selector}</td>
									<td>
										{target.resolved ? (
											<span>
												<span className="mono">{target.resolved.name}</span>{" "}
												<span className="chip gray xs">{kindLabel(target.resolved.kind)}</span>
											</span>
										) : (
											<span className="muted">{pickLocale("未解析", "unresolved")}</span>
										)}
										{target.thinkingLevel ? (
											<span className="chip blue xs">{target.thinkingLevel}</span>
										) : null}
										{target.warning ? <p className="models-warning">{target.warning}</p> : null}
									</td>
									<td>{sourceLabel(target.source)}</td>
									<td>
										{target.fallback.length === 0 ? (
											<span className="muted">—</span>
										) : (
											<span className="models-chain-entries">
												{target.fallback.map((entry, index) => (
													<span key={`${entry}:${index}`} className="chip outline xs mono">
														{entry}
													</span>
												))}
											</span>
										)}
										{target.fallbackSource ? (
											<p className="models-source">
												{pickLocale("来源：", "source: ")}
												{target.fallbackSource}
											</p>
										) : null}
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
		</section>
	);
}

function ScenarioSection({ scenarios }: { scenarios: readonly ModelControlScenario[] }) {
	return (
		<section className="models-section card">
			<header className="models-section-head">
				<h2>{pickLocale("部署场景", "Deployment scenarios")}</h2>
				<span className="chip gray xs">{scenarios.length}</span>
			</header>
			{scenarios.length === 0 ? (
				<p className="models-empty">
					{pickLocale(
						"未配置 modelScenarios；现有模型选择保持不变。",
						"No modelScenarios configured; model selection is unchanged.",
					)}
				</p>
			) : (
				<div className="models-scenarios">
					{scenarios.map(scenario => (
						<article key={scenario.name} className="models-scenario">
							<header>
								<h3>{scenario.name}</h3>
								<span className="chip outline xs">{boundaryLabel(scenario.boundary)}</span>
								<span className={scenario.failClosed ? "chip red xs" : "chip amber xs"}>
									{scenario.failClosed
										? pickLocale("失败关闭", "fail-closed")
										: pickLocale("仅告警", "advisory")}
								</span>
								<span className="models-source">
									{scenario.appliesToAll
										? pickLocale("所有代理", "all agents")
										: scenario.allowedAgents.join(", ")}
								</span>
							</header>
							{scenario.targets.length === 0 ? (
								<p className="models-empty">
									{pickLocale(
										"此场景约束所有代理；无逐目标决策。",
										"This scenario constrains every agent; no per-target decision.",
									)}
								</p>
							) : (
								<div className="models-table-wrap">
									<table className="models-table">
										<thead>
											<tr>
												<th>{pickLocale("代理", "Agent")}</th>
												<th>{pickLocale("选择器", "Selector")}</th>
												<th>{pickLocale("决策", "Decision")}</th>
												<th>{pickLocale("选中", "Selected")}</th>
											</tr>
										</thead>
										<tbody>
											{scenario.targets.map(target => (
												<tr key={`${scenario.name}:${target.target}`}>
													<td>
														<span className="chip purple sm">{target.target}</span>
													</td>
													<td className="mono">{target.selector}</td>
													<td>
														<span className={OUTCOME_CHIPS[target.outcome]}>
															{pickLocale(...OUTCOME_LABELS[target.outcome])}
														</span>
														{target.selected ? (
															<p className="models-source mono">
																{target.selected.provider}/{target.selected.id}
																{target.selectedBoundary
																	? ` · ${boundaryLabel(target.selectedBoundary)}`
																	: ""}
															</p>
														) : null}
														{target.reason ? <p className="models-warning">{target.reason}</p> : null}
													</td>
													<td>
														{target.selected ? (
															<span>
																<span className="mono">{target.selected.name}</span>{" "}
																<span className="chip gray xs">{kindLabel(target.selected.kind)}</span>
															</span>
														) : (
															<span className="muted">{pickLocale("无", "none")}</span>
														)}
													</td>
												</tr>
											))}
										</tbody>
									</table>
								</div>
							)}
						</article>
					))}
				</div>
			)}
		</section>
	);
}

function ProviderTable({ providers }: { providers: readonly ModelControlProvider[] }) {
	return (
		<section className="models-section card">
			<header className="models-section-head">
				<h2>{pickLocale("供应商", "Providers")}</h2>
				<span className="chip gray xs">{providers.length}</span>
			</header>
			{providers.length === 0 ? (
				<p className="models-empty">{pickLocale("目录中没有供应商", "No providers in the catalog")}</p>
			) : (
				<div className="models-table-wrap">
					<table className="models-table">
						<thead>
							<tr>
								<th>{pickLocale("供应商", "Provider")}</th>
								<th>{pickLocale("可见性", "Visibility")}</th>
								<th>{pickLocale("凭据", "Credentials")}</th>
								<th>{pickLocale("能力", "Capabilities")}</th>
								<th>{pickLocale("模型", "Models")}</th>
							</tr>
						</thead>
						<tbody>
							{providers.map(provider => (
								<tr key={provider.id}>
									<td>
										<span>{provider.name}</span>
										<span className="mono muted"> {provider.id}</span>
									</td>
									<td>
										<span className={provider.enabled ? "chip green xs" : "chip red xs"}>
											{provider.enabled
												? pickLocale("可见", "visible")
												: pickLocale("已禁用", "disabled")}
										</span>
									</td>
									<td>
										<span className={provider.configured ? "chip green xs" : "chip gray xs"}>
											{provider.configured
												? pickLocale("已配置", "configured")
												: pickLocale("无凭据", "no credential")}
										</span>
									</td>
									<td>
										<span className="models-chain-entries">
											{provider.capabilities.map(kind => (
												<span key={kind} className="chip outline xs">
													{kindLabel(kind)}
												</span>
											))}
											{provider.paused.map(kind => (
												<span key={`paused:${kind}`} className="chip amber xs">
													{kindLabel(kind)} · {pickLocale("暂停", "paused")}
												</span>
											))}
											{provider.capabilities.length === 0 && provider.paused.length === 0 ? (
												<span className="muted">—</span>
											) : null}
										</span>
									</td>
									<td className="models-num">{provider.modelCount}</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
		</section>
	);
}

export function TypedModelsBrowser({ sections }: { sections: readonly ModelControlKindSection[] }) {
	const [kind, setKind] = useState<ControlModelKind>(() => preferredModelKind(sections) ?? "chat");
	const [provider, setProvider] = useState("all");
	const [query, setQuery] = useState("");
	const [limit, setLimit] = useState(MODEL_BROWSER_PAGE_SIZE);
	const active = sections.find(section => section.kind === kind) ?? sections[0];

	useEffect(() => {
		if (active !== undefined && active.kind !== kind) setKind(active.kind);
	}, [active, kind]);

	useEffect(() => {
		setLimit(MODEL_BROWSER_PAGE_SIZE);
	}, [kind, provider, query]);

	const providers = useMemo(() => listModelProviders(active?.models ?? []), [active]);
	const filtered = useMemo(
		() => filterKindModels(active?.models ?? [], query, provider),
		[active, query, provider],
	);
	const visible = useMemo(() => sliceModelsPage(filtered, limit), [filtered, limit]);

	if (active === undefined) {
		return (
			<section className="models-section card">
				<p className="models-empty">{pickLocale("目录没有类型化模型", "No typed models in the catalog")}</p>
			</section>
		);
	}

	const selectKind = (next: ControlModelKind): void => {
		setKind(next);
		setProvider("all");
		setQuery("");
		setLimit(MODEL_BROWSER_PAGE_SIZE);
	};

	return (
		<section className="models-section card models-catalog-section">
			<header className="models-section-head">
				<h2>{pickLocale("类型化模型", "Typed models")}</h2>
				<span className="chip gray xs">{active.models.length}</span>
				{active.paused ? (
					<span className="chip amber xs">{pickLocale("暂停", "paused")}</span>
				) : (
					<span className="chip green xs">{pickLocale("可见", "visible")}</span>
				)}
				<span className="models-section-meta">
					{pickLocale(
						`${sections.length} 类 · 分页浏览`,
						`${sections.length} kinds · paged`,
					)}
				</span>
			</header>

			<div className="models-kind-tabs" role="tablist" aria-label={pickLocale("模型类型", "Model kind")}>
				{sections.map(section => (
					<button
						key={section.kind}
						type="button"
						role="tab"
						aria-selected={section.kind === active.kind}
						className={section.kind === active.kind ? "models-kind-tab is-active" : "models-kind-tab"}
						onClick={() => selectKind(section.kind)}
					>
						{kindLabel(section.kind)}
						<span className="models-kind-tab-count">{section.models.length}</span>
					</button>
				))}
			</div>

			<div className="models-catalog-controls">
				<input
					className="input models-search"
					type="search"
					value={query}
					placeholder={pickLocale("搜索 provider / model / 名称…", "Search provider / model / name…")}
					aria-label={pickLocale("搜索模型", "Search models")}
					onChange={event => setQuery(event.target.value)}
				/>
				<select
					className="select models-provider-select"
					value={provider}
					aria-label={pickLocale("按供应商筛选", "Filter by provider")}
					onChange={event => setProvider(event.target.value)}
				>
					<option value="all">
						{pickLocale(`全部供应商 (${active.models.length})`, `All providers (${active.models.length})`)}
					</option>
					{providers.map(option => (
						<option key={option.provider} value={option.provider}>
							{option.provider} ({option.count})
						</option>
					))}
				</select>
				<span className="models-catalog-status">
					{pickLocale(
						`显示 ${visible.length} / ${filtered.length}（共 ${active.models.length}）`,
						`Showing ${visible.length} / ${filtered.length} (of ${active.models.length})`,
					)}
				</span>
			</div>

			{visible.length === 0 ? (
				<p className="models-empty">
					{query.trim() === ""
						? pickLocale("此类型没有模型", "No models in this kind")
						: pickLocale("没有匹配的模型", "No matching models")}
				</p>
			) : (
				<ul className="models-catalog-list" aria-label={pickLocale("模型列表", "Model list")}>
					{visible.map(model => (
						<li key={`${model.provider}/${model.id}`} className="models-catalog-row">
							<span className="models-catalog-name" title={model.name}>
								{model.name}
							</span>
							<span className="models-catalog-id mono" title={`${model.provider}/${model.id}`}>
								{model.provider}/{model.id}
							</span>
							<span className="models-catalog-meta">
								<span className={model.available ? "chip green xs" : "chip gray xs"}>
									{model.available ? pickLocale("可用", "available") : pickLocale("不可用", "unavailable")}
								</span>
								<span className="chip outline xs">{boundaryLabel(model.boundary)}</span>
							</span>
						</li>
					))}
				</ul>
			)}
			{filtered.length > visible.length ? (
				<div className="models-catalog-more">
					<button
						type="button"
						className="btn outline"
						onClick={() => setLimit(current => current + MODEL_BROWSER_PAGE_SIZE)}
					>
						{pickLocale(
							`加载更多（剩余 ${filtered.length - visible.length}）`,
							`Load more (${filtered.length - visible.length} remaining)`,
						)}
					</button>
				</div>
			) : null}

			<div className="models-kind-fallback">
				<h4>{pickLocale("本类回退链", "Fallback chains for this kind")}</h4>
				{fallbackChainList(active.fallback)}
			</div>
		</section>
	);
}

function clipLabel(value: string, max: number): string {
	return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function edgeToneLabel(edge: { label: string }): string {
	return edge.label;
}

function ExampleInspector({
	example,
	snapshot,
}: {
	example: AgentGraphExample | undefined;
	snapshot: ModelsControlSnapshot;
}) {
	const ruleText = (() => {
		if (example === undefined) {
			return pickLocale(
				"尚未配置 modelAgents；节点图会显示内置 Team/Vibe 目标的默认角色继承。",
				"No modelAgents configured yet; the graph shows built-in Team/Vibe targets inheriting default roles.",
			);
		}
		if (example.rule === "agent") {
			return pickLocale(
				"该目标在 modelAgents 中有逐代理覆盖，优先于角色选择器。",
				"This target has a per-agent modelAgents override, taking precedence over its role selector.",
			);
		}
		if (example.rule === "role") {
			return pickLocale(
				"该目标继承角色选择器，最终解析到该角色的模型。",
				"This target inherits its role selector and resolves to the role's model.",
			);
		}
		return pickLocale(
			"该目标没有逐代理或角色覆盖，使用内置角色别名解析。",
			"This target has no agent/role override and resolves through the built-in role alias.",
		);
	})();

	return (
		<div className="models-graph-inspector models-graph-example">
			<span className="models-kicker">{pickLocale("控制逻辑示例", "Control example")}</span>
			<h3>{pickLocale("Agent → 角色 → 模型", "Agent → role → model")}</h3>
			<p className="models-inspector-copy">
				{pickLocale(
					"每个节点代表一层模型控制：场景限制数据边界，Agent/Team/Vibe 目标选择角色或覆盖模型，角色解析主模型与回退链。",
					"Each node is one control layer: scenarios bound data egress, agent/team/vibe targets choose a role or override a model, and roles resolve to models and fallbacks.",
				)}
			</p>
			{example ? (
				<ol className="models-example-steps" aria-label={pickLocale("示例控制链", "Example control chain")}>
					{example.steps.map((step, index) => (
						<li key={step.nodeId}>
							<span className={`models-example-index kind-${step.kind}`}>{index + 1}</span>
							<div className="models-example-step-copy">
								<strong>{step.label}</strong>
								{step.detail ? <span className="mono muted">{step.detail}</span> : null}
							</div>
						</li>
					))}
				</ol>
			) : null}
			<p className="models-inspector-note">{ruleText}</p>
			{snapshot.agents.length === 0 ? (
				<p className="models-inspector-copy">
					{pickLocale(
						"当前没有 modelAgents 覆盖节点；示例：modelAgents.reviewer = \"openai-codex/gpt-5.6-sol\" 会让 reviewer 直接连到该模型并覆盖角色默认值。",
						"No modelAgents override nodes yet; example: modelAgents.reviewer = \"openai-codex/gpt-5.6-sol\" connects reviewer directly to that model and overrides the role default.",
					)}
				</p>
			) : null}
			<div className="models-example-rule">
				<span className="models-kicker">{pickLocale("场景边界示例", "Scenario example")}</span>
				{snapshot.scenarios.length === 0 ? (
					<p className="models-inspector-copy">
						{pickLocale(
							"示例：modelScenarios.local-review = { boundary: \"local\", failClosed: true, allowedAgents: [\"reviewer\"] }。启用后 reviewer 只能选中 local 模型，越界会拒绝而不是静默回退。",
							"Example: modelScenarios.local-review = { boundary: \"local\", failClosed: true, allowedAgents: [\"reviewer\"] }. Once enabled, reviewer may select only local models and an out-of-boundary model is refused instead of silently falling back.",
						)}
					</p>
				) : (
					<p className="models-inspector-copy">
						{pickLocale(
							`当前已配置 ${snapshot.scenarios.length} 个场景；点击左侧场景节点查看它约束的 agent 目标。`,
							`${snapshot.scenarios.length} scenario(s) configured; select a scenario node to inspect its constrained agent targets.`,
						)}
					</p>
				)}
			</div>
			<p className="models-readonly">
				{pickLocale(
					"图是同一只读快照的投影；实际控制由 modelAgents、modelRoles、fallbackScopes 与 modelScenarios 配置决定。",
					"Read-only projection of the same snapshot; effective control comes from modelAgents, modelRoles, fallbackScopes and modelScenarios.",
				)}
			</p>
		</div>
	);
}

function SelectedNodeInspector({
	node,
	edges,
	nodeById,
}: {
	node: AgentGraphNode;
	edges: readonly { id: string; from: string; to: string; label: string }[];
	nodeById: ReadonlyMap<string, AgentGraphNode>;
}) {
	const neighbor = (id: string): string => nodeById.get(id)?.label ?? id;
	const targetRule = (() => {
		if (node.kind !== "agent" && node.kind !== "team" && node.kind !== "vibe") return undefined;
		if (node.source === "agent") {
			return pickLocale(
				"modelAgents 逐代理覆盖优先于角色；此节点直接选择主模型。",
				"A modelAgents per-agent override takes precedence over the role and selects the primary model directly.",
			);
		}
		if (node.source === "role") {
			return pickLocale(
				"该目标继承角色选择器；主模型来自角色配置。",
				"This target inherits its role selector; the primary model comes from the role configuration.",
			);
		}
		return pickLocale(
			"此目标没有逐代理覆盖，使用内置角色别名解析；可在 modelAgents 中按 agent 名覆盖。",
			"No per-agent override is set; resolution falls back to the built-in role alias. Add modelAgents.<name> to override.",
		);
	})();
	return (
		<div className="models-graph-inspector">
			<span className="models-kicker">{graphNodeLabel(node.kind)}</span>
			<h3>{node.label}</h3>
			{node.detail ? <p className="models-inspector-detail mono">{node.detail}</p> : null}
			<dl className="models-inspector-facts">
				{node.role ? (
					<>
						<dt>{pickLocale("角色", "Role")}</dt>
						<dd className="mono">@{node.role}</dd>
					</>
				) : null}
				{node.selector ? (
					<>
						<dt>{pickLocale("选择器", "Selector")}</dt>
						<dd className="mono">{node.selector}</dd>
					</>
				) : null}
				{node.source ? (
					<>
						<dt>{pickLocale("来源", "Source")}</dt>
						<dd>{sourceLabel(node.source)}</dd>
					</>
				) : null}
				{node.thinkingLevel ? (
					<>
						<dt>{pickLocale("推理档", "Effort")}</dt>
						<dd>{node.thinkingLevel}</dd>
					</>
				) : null}
				{node.fallback && node.fallback.length > 0 ? (
					<>
						<dt>{pickLocale("回退", "Fallback")}</dt>
						<dd className="models-chain-entries">
							{node.fallback.map((entry, index) => (
								<span key={`${entry}:${index}`} className="chip outline xs mono">
									{entry}
								</span>
							))}
						</dd>
					</>
				) : null}
				{node.scenario ? (
					<>
						<dt>{pickLocale("边界", "Boundary")}</dt>
						<dd>
							{boundaryLabel(node.scenario.boundary)} ·{" "}
							{node.scenario.failClosed
								? pickLocale("失败关闭", "fail-closed")
								: pickLocale("仅告警", "advisory")}
						</dd>
						<dt>{pickLocale("允许代理", "Allowed agents")}</dt>
						<dd className="mono">
							{node.scenario.appliesToAll
								? pickLocale("所有代理", "all agents")
								: node.scenario.allowedAgents.join(", ")}
						</dd>
					</>
				) : null}
			</dl>
			{targetRule ? <p className="models-inspector-note">{targetRule}</p> : null}
			<h4 className="models-inspector-subhead">{pickLocale("连接", "Connections")}</h4>
			{edges.length === 0 ? (
				<p className="models-empty">{pickLocale("没有连接", "No connections")}</p>
			) : (
				<ul className="models-inspector-edges">
					{edges.map(edge => (
						<li key={edge.id}>
							<span className="models-edge-route">
								{neighbor(edge.from)} → {neighbor(edge.to)}
							</span>
							<span className="chip outline xs mono">{edgeToneLabel(edge)}</span>
						</li>
					))}
				</ul>
			)}
		</div>
	);
}

export function AgentControlGraphView({
	snapshot,
	graph,
}: {
	snapshot: ModelsControlSnapshot;
	graph: AgentControlGraph;
}) {
	const layout = useMemo(() => layoutAgentControlGraph(graph), [graph]);
	const example = useMemo(() => buildAgentGraphExample(graph), [graph]);
	const nodeById = useMemo(() => new Map(graph.nodes.map(node => [node.id, node])), [graph]);
	const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
	useEffect(() => {
		setSelectedId(undefined);
	}, [graph]);
	const selected = selectedId === undefined ? undefined : nodeById.get(selectedId);
	const relatedEdges = selected === undefined
		? []
		: graph.edges.filter(edge => edge.from === selected.id || edge.to === selected.id);

	return (
		<div className="models-control-grid">
			<section className="models-section card models-graph-card">
				<header className="models-graph-head">
					<div>
						<h2>{pickLocale("Agent 节点控制", "Agent control graph")}</h2>
						<p className="models-readonly">
							{pickLocale(
								"同一快照的节点投影：场景 → Agent/Team/Vibe → 角色 → 模型/回退。",
								"Node projection of the same snapshot: scenario → agent/team/vibe → role → model/fallback.",
							)}
						</p>
					</div>
					<span className="models-blueprint-meta">
						{layout.nodes.length} {pickLocale("节点", "nodes")} · {layout.edges.length}{" "}
						{pickLocale("边", "edges")}
						{graph.truncated ? pickLocale(" · 已截断", " · truncated") : ""}
					</span>
				</header>
				<div className="models-graph-toolbar">
					<div className="models-graph-legend" aria-label={pickLocale("节点类型", "Node kinds")}>
						{(["scenario", "agent", "team", "vibe", "role", "model", "fallback"] as const).map(kind => (
							<span key={kind} className={`models-legend-item kind-${kind}`}>
								<i aria-hidden="true" />
								{graphNodeLabel(kind)}
							</span>
						))}
					</div>
					<span className="models-readonly">
						{pickLocale("点击节点查看控制链", "Select a node to inspect its control chain")}
					</span>
				</div>
				{layout.nodes.length === 0 ? (
					<p className="models-empty">{pickLocale("没有可投影的节点", "No nodes to project")}</p>
				) : (
					<div className="models-graph-canvas" role="region" aria-label={pickLocale("Agent 控制图", "Agent control graph")}>
						<svg
							role="img"
							aria-label={pickLocale("Agent 控制图", "Agent control graph")}
							width={layout.width}
							height={layout.height}
							viewBox={`0 0 ${layout.width} ${layout.height}`}
						>
							<g className="models-graph-edges">
								{layout.edges.map(edge => {
									const active =
										selectedId !== undefined && (edge.from === selectedId || edge.to === selectedId);
									return (
										<g
											key={edge.id}
											className={`models-graph-edge tone-${edge.tone}${active ? " is-active" : ""}`}
										>
											<path d={edge.path} />
											<title>{edge.label}</title>
										</g>
									);
								})}
							</g>
							<g className="models-graph-nodes">
								{layout.nodes.map(node => {
									const isSelected = selectedId === node.id;
									return (
										<g
											key={node.id}
											className={`models-graph-node kind-${node.kind}${isSelected ? " is-selected" : ""}`}
											role="button"
											tabIndex={0}
											aria-pressed={isSelected}
											aria-label={`${graphNodeLabel(node.kind)}: ${node.label}`}
											onClick={() => setSelectedId(prev => (prev === node.id ? undefined : node.id))}
											onKeyDown={event => {
												if (event.key !== "Enter" && event.key !== " ") return;
												event.preventDefault();
												setSelectedId(prev => (prev === node.id ? undefined : node.id));
											}}
										>
											<title>{`${graphNodeLabel(node.kind)}: ${node.label}${node.detail ? ` — ${node.detail}` : ""}`}</title>
											<rect
												className="models-graph-node-box"
												x={node.x}
												y={node.y}
												width={node.width}
												height={node.height}
												rx={8}
											/>
											<rect
												className="models-graph-node-accent"
												x={node.x}
												y={node.y + 10}
												width={2}
												height={node.height - 20}
												rx={1}
											/>
											<text className="models-graph-node-label" x={node.x + 14} y={node.y + 22}>
												{clipLabel(node.label, 26)}
											</text>
											{node.detail ? (
												<text className="models-graph-node-detail" x={node.x + 14} y={node.y + 39}>
													{clipLabel(node.detail, 31)}
												</text>
											) : null}
										</g>
									);
								})}
							</g>
						</svg>
					</div>
				)}
			</section>
			<aside className="models-section card models-graph-side" aria-live="polite">
				{selected ? (
					<SelectedNodeInspector node={selected} edges={relatedEdges} nodeById={nodeById} />
				) : (
					<ExampleInspector example={example} snapshot={snapshot} />
				)}
			</aside>
		</div>
	);
}

function DetailsView({
	snapshot,
	graph,
	onShowGraph,
}: {
	snapshot: ModelsControlSnapshot;
	graph: AgentControlGraph;
	onShowGraph: () => void;
}) {
	return (
		<div className="models-details">
			<ProviderTable providers={snapshot.providers} />

			<section className="models-section card">
				<header className="models-section-head">
					<h2>{pickLocale("模型角色", "Model roles")}</h2>
					<span className="chip gray xs">{snapshot.roles.length}</span>
				</header>
				<RoleTable roles={snapshot.roles} />
			</section>

			<ScenarioSection scenarios={snapshot.scenarios} />

			<section className="models-section card">
				<header className="models-section-head">
					<h2>{pickLocale("回退链", "Fallback chains")}</h2>
					<span className="chip gray xs">{snapshot.totals.fallbackChains}</span>
				</header>
				<div className="models-scopes">
					{[...snapshot.fallbackScopes, { scope: "legacy-retry" as const, chains: snapshot.legacyRetry }].map(
						scope => (
							<div key={scope.scope} className="models-scope">
								<h3>{pickLocale(...(SCOPE_LABELS[scope.scope] ?? [scope.scope, scope.scope]))}</h3>
								{fallbackChainList(scope.chains)}
							</div>
						),
					)}
				</div>
			</section>

			<TargetTable
				title={pickLocale("子代理", "Agents")}
				empty={pickLocale("没有配置 modelAgents", "No modelAgents configured")}
				targets={snapshot.agents}
			/>
			<TargetTable
				title={pickLocale("Vibe/Team 目标", "Vibe/Team targets")}
				empty={pickLocale("没有目标", "No targets")}
				targets={snapshot.teamTargets}
			/>
			<TargetTable
				title={pickLocale("Vibe 模式目标", "Vibe mode targets")}
				empty={pickLocale("没有目标", "No targets")}
				targets={snapshot.vibeTargets}
			/>

			<TypedModelsBrowser sections={snapshot.kinds} />

			<div className="models-details-footer">
				<p className="models-readonly">
					{pickLocale(
						`节点控制图为同一状态的投影（${graph.nodes.length} 节点 / ${graph.edges.length} 边）。`,
						`Agent control graph is a projection of this state (${graph.nodes.length} nodes / ${graph.edges.length} edges).`,
					)}
				</p>
				<button type="button" className="btn outline" onClick={onShowGraph}>
					{pickLocale("打开节点控制图", "Open agent graph")}
				</button>
			</div>
		</div>
	);
}

export function ModelsPage({ fetcher, client }: { fetcher?: ModelsControlFetcher; client?: PagesClient }) {
	const [snapshot, setSnapshot] = useState<ModelsControlSnapshot | null>(null);
	const [mode, setMode] = useState<"graph" | "details">("graph");
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");
	const inFlight = useRef<Promise<void> | undefined>(undefined);

	const load = useCallback(
		async (options: { quiet?: boolean; fresh?: boolean } = {}) => {
			const { quiet = false, fresh = false } = options;
			if (inFlight.current !== undefined) {
				if (!fresh) return inFlight.current;
				await inFlight.current;
			}
			const task = (async () => {
				if (!quiet) setLoading(true);
				setError("");
				try {
					setSnapshot(await fetchModelsControl(fetcher));
				} catch (cause) {
					setError(cause instanceof Error ? cause.message : String(cause));
				} finally {
					setLoading(false);
				}
			})();
			inFlight.current = task;
			try {
				await task;
			} finally {
				if (inFlight.current === task) inFlight.current = undefined;
			}
		},
		[fetcher],
	);

	useEffect(() => {
		void load();
	}, [load]);

	useHostInvalidation(client, () => {
		void load({ quiet: true });
	});

	const graph = useMemo(() => (snapshot === null ? null : buildAgentControlGraph(snapshot)), [snapshot]);

	if (loading && snapshot === null) {
		return (
			<div className="models-page models-page-state">
				<div className="models-state-card">
					<span className="models-kicker">MODEL CONTROL</span>
					<h1>{pickLocale("正在加载模型控制…", "Loading model control…")}</h1>
					<p className="models-subtitle">
						{pickLocale("读取本地快照并生成节点控制图。", "Reading the local snapshot and projecting the control graph.")}
					</p>
				</div>
			</div>
		);
	}
	if (error !== "" && snapshot === null) {
		return (
			<div className="models-page models-page-state">
				<div className="models-state-card">
					<span className="models-kicker">MODEL CONTROL</span>
					<h1>{pickLocale("模型控制加载失败", "Model control failed to load")}</h1>
					<p className="zp-error">{error}</p>
					<div className="models-actions">
						<button type="button" className="btn primary" onClick={() => void load()}>
							{pickLocale("重试", "Retry")}
						</button>
					</div>
				</div>
			</div>
		);
	}
	if (snapshot === null || graph === null) return null;

	return (
		<div className="models-page">
			<header className="models-head">
				<div className="models-head-copy">
					<span className="models-kicker">MODEL CONTROL</span>
					<h1>{pickLocale("模型控制", "Model control")}</h1>
					<p className="models-subtitle">
						{pickLocale(
							"节点式模型控制：场景边界、Agent/Team/Vibe 目标、角色、模型与回退链；同一只读快照驱动全部视图。",
							"Node-style model control: scenario boundaries, agent/team/vibe targets, roles, models and fallbacks — one read-only snapshot drives every view.",
						)}
					</p>
				</div>
				<div className="models-actions">
					<div className="models-toggle" role="group" aria-label={pickLocale("视图", "View")}>
						<button
							type="button"
							className={mode === "graph" ? "models-tab is-active" : "models-tab"}
							aria-pressed={mode === "graph"}
							onClick={() => setMode("graph")}
						>
							{pickLocale("节点控制", "Agent graph")}
						</button>
						<button
							type="button"
							className={mode === "details" ? "models-tab is-active" : "models-tab"}
							aria-pressed={mode === "details"}
							onClick={() => setMode("details")}
						>
							{pickLocale("配置详情", "Details")}
						</button>
					</div>
					<button type="button" className="btn" onClick={() => void load()} disabled={loading}>
						{loading ? pickLocale("刷新中…", "Refreshing…") : pickLocale("刷新", "Refresh")}
					</button>
				</div>
			</header>

			{error !== "" ? <div className="banner red">{error}</div> : null}
			{snapshot.modelError ? <div className="banner amber">{snapshot.modelError}</div> : null}
			<p className="models-readonly">
				{pickLocale(
					"此页面只读；网关回答中不含任何 API key 或凭据。",
					"This page is read-only; the gateway response never contains API keys or credentials.",
				)}
			</p>

			<div className="models-totals">
				{[
					[pickLocale("供应商", "providers"), snapshot.totals.providers],
					[pickLocale("模型", "models"), snapshot.totals.models],
					[pickLocale("角色", "roles"), snapshot.totals.roles],
					[pickLocale("子代理", "agents"), snapshot.totals.agents],
					[pickLocale("目标", "targets"), snapshot.totals.targets],
					[pickLocale("回退链", "fallback chains"), snapshot.totals.fallbackChains],
					[pickLocale("场景", "scenarios"), snapshot.totals.scenarios],
				].map(([label, value]) => (
					<div key={label} className="models-total">
						<span>{label}</span>
						<strong>{value}</strong>
					</div>
				))}
			</div>

			{mode === "graph" ? (
				<AgentControlGraphView snapshot={snapshot} graph={graph} />
			) : (
				<DetailsView snapshot={snapshot} graph={graph} onShowGraph={() => setMode("graph")} />
			)}
		</div>
	);
}
