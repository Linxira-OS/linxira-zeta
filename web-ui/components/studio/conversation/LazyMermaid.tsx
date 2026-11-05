"use client";

/** Ported from OMP Studio (MIT) — see THIRD-PARTY-NOTICES.txt. */

import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/studio/i18n";
import { mermaidBudget, MERMAID_CONFIG, MERMAID_CONFIG_DARK, MermaidQueue, type MermaidConfig } from "./mermaidQueue";

let renderId = 0;
export const mermaidQueue = new MermaidQueue({
  hidden: () => typeof document !== "undefined" && document.hidden,
  render: async (code, config, active) => {
    // Static import cannot work here: mermaid is ~1 MB and must stay out of the
    // transcript's initial chunk; it is only fetched once a diagram scrolls in.
    const { default: mermaid } = await import("mermaid");
    if (!active() || !mermaidBudget(code).allowed) return undefined;
    mermaid.initialize(config);
    const container = document.createElement("div");
    container.style.cssText = "position:fixed;left:-100000px;top:0;pointer-events:none";
    document.body.append(container);
    try { return (await mermaid.render(`zeta-mermaid-${++renderId}`, code, container)).svg; }
    finally { container.remove(); }
  },
});
const resume = () => mermaidQueue.pump();
if (typeof document !== "undefined") document.addEventListener("visibilitychange", resume);
const dispose = () => { document.removeEventListener("visibilitychange", resume); mermaidQueue.dispose(); };
if (typeof window !== "undefined") window.addEventListener("pagehide", dispose, { once: true });

/** `data-theme="dark"` on `<html>` is the only theme switch Zeta ships. */
function currentMermaidConfig(): MermaidConfig {
  if (typeof document === "undefined") return MERMAID_CONFIG;
  return document.documentElement.dataset.theme === "dark" ? MERMAID_CONFIG_DARK : MERMAID_CONFIG;
}

export function LazyMermaid({ code, onFailure }: { code: string; onFailure?: (message: string) => void }) {
  const { resolvedLanguage } = useI18n();
  const zh = resolvedLanguage === "zh";
  const config = currentMermaidConfig();
  const host = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(typeof IntersectionObserver === "undefined");
  const [result, setResult] = useState<{ code: string; svg: string | null }>();
  const budget = mermaidBudget(code);
  useEffect(() => {
    if (host.current === null || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => setVisible(entries.some((entry) => entry.isIntersecting)), { rootMargin: "240px" });
    observer.observe(host.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!visible || !budget.allowed || result?.code === code) return;
    let alive = true;
    let cancel: (() => void) | undefined;
    const request = () => {
      if (cancel !== undefined) return;
      const response = mermaidQueue.request(code, { active: () => alive,
        result: (svg) => { if (alive) setResult({ code, svg }); } }, config);
      if (response.status === "accepted") cancel = response.cancel;
    };
    const offSlot = mermaidQueue.onSlot(request);
    request();
    return () => { alive = false; cancel?.(); offSlot(); };
  }, [code, visible, budget.allowed, result?.code, config]);
  const svg = result?.code === code ? result.svg : undefined;
  useEffect(() => { if (svg === null || !budget.allowed) onFailure?.(budget.reason ?? (zh ? "图表无法渲染" : "Diagram could not be rendered")); }, [svg, budget.allowed, budget.reason, onFailure, zh]);
  if (svg) return <div ref={host} className="mermaid-box" dangerouslySetInnerHTML={{ __html: svg }} />;
  return <div ref={host} className="mermaid-box">
    <span className="mermaid-pending" role={svg === null || !budget.allowed ? "alert" : "status"}>{budget.reason ?? (svg === null ? (zh ? "图表无法渲染，已保留源码" : "Diagram could not be rendered; source retained") : (zh ? "图表等待渲染…" : "Waiting to render diagram…"))}</span>
    <pre className="codeblock md-code-pre"><code>{code}</code></pre>
  </div>;
}
