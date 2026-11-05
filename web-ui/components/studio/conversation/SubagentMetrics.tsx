"use client";

/** Ported from OMP Studio (MIT) — see THIRD-PARTY-NOTICES.txt. */

import type { SubagentView } from "./toolMeta";

export type SubagentMetricValues = {
  readonly generationTps?: number;
  readonly tokens?: string;
  readonly tools?: string | number;
  readonly requests?: string | number;
  readonly files?: string | number;
  readonly cost?: string;
};

/**
 * Metric row of a subagent card, built from the tool result alone. Studio
 * additionally overlaid a live Agent Hub roster; that roster belongs to the
 * Agent Hub surface, which owns its own reads, so a transcript card here shows
 * exactly what the `task` tool reported.
 */
export function resolveSubagentMetrics(
  agent: Pick<SubagentView, "tokens" | "tools" | "requests" | "files" | "cost">,
): SubagentMetricValues {
  return {
    ...(agent.tokens === undefined ? {} : { tokens: agent.tokens }),
    ...(agent.tools === undefined ? {} : { tools: agent.tools }),
    ...(agent.requests === undefined ? {} : { requests: agent.requests }),
    ...(agent.files === undefined ? {} : { files: agent.files }),
    ...(agent.cost === undefined || agent.cost === "" ? {} : { cost: agent.cost }),
  };
}

export function SubagentMetrics({ tokens, tools, requests, files, cost, generationTps }: SubagentMetricValues) {
  if (tokens === undefined && tools === undefined && requests === undefined && files === undefined && !cost) {
    return null;
  }
  const aria = [
    tokens !== undefined ? `${tokens} tok` : "",
    tools !== undefined ? `${tools} tools` : "",
    requests !== undefined ? `${requests} req` : "",
    files !== undefined ? `${files} files` : "",
    cost ?? "",
    generationTps === undefined ? "" : generationTps.toFixed(1) + " tok/s",
  ].filter(Boolean).join("，");
  return (
    <div className="sa-metrics" aria-label={aria}>
      {tokens !== undefined ? <span className="sa-tok"><b>{tokens}</b><i>tok</i></span> : null}
      {tools !== undefined ? <span className="hub-num"><i>tools</i><b>{tools}</b></span> : null}
      {requests !== undefined ? <span className="hub-num"><i>req</i><b>{requests}</b></span> : null}
      {files !== undefined ? <span className="hub-num"><i>files</i><b>{files}</b></span> : null}
      {generationTps === undefined ? null : <span className="sa-tok">{generationTps.toFixed(1)} tok/s</span>}
      {cost ? <span className="sa-cost" title="API-equivalent estimate; billed cost unavailable">{cost}</span> : null}
    </div>
  );
}
