"use client";

/**
 * Ported from OMP Studio (MIT) — see THIRD-PARTY-NOTICES.txt.
 *
 * Studio's empty state read usage, history and an operator profile through its
 * Host client, and offered a Runtime reconnect. Zeta's versions of those are the
 * gateway's own endpoints, and the boot surface (`BootGate`) owns connecting, so
 * this reads `/api/usage` for the heatmap and `/api/sessions` for the recents.
 */

import { useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/studio/primitives/icons";
import { useI18n } from "@/components/studio/i18n";
import type { SessionInfo } from "@/lib/types";
import { buildActivityHeatmap, heatCellTip } from "./activityHeatmap";
import { EMPTY_USAGE, fmtTokens, totalsByDay, type UsageStatsResponse } from "./tokenUsage";

const USAGE_POLL_MS = 30_000;
export const DOT_RUNNING = "green pulse"; // zeta-style-literal-allow: .dot class key, not paint
export const DOT_IDLE = "gray"; // zeta-style-literal-allow: .dot class key, not paint
const RECENT_LIMIT = 8;

export function greetingPart(now = new Date(), lang: "zh" | "en" = "zh"): string {
  const hour = now.getHours();
  if (hour < 5) return lang === "en" ? "Good late night" : "夜深了";
  if (hour < 11) return lang === "en" ? "Good morning" : "上午好";
  if (hour < 13) return lang === "en" ? "Good day" : "中午好";
  if (hour < 18) return lang === "en" ? "Good afternoon" : "下午好";
  return lang === "en" ? "Good evening" : "晚上好";
}

function relativeTime(iso: string, lang: "zh" | "en"): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const minutes = Math.max(0, Math.round((Date.now() - ts) / 60_000));
  if (minutes < 1) return lang === "en" ? "just now" : "刚刚";
  if (minutes < 60) return lang === "en" ? `${minutes}m ago` : `${minutes} 分钟前`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return lang === "en" ? `${hours}h ago` : `${hours} 小时前`;
  const days = Math.round(hours / 24);
  return lang === "en" ? `${days}d ago` : `${days} 天前`;
}

export function ConversationEmpty({
  projectName,
  runningSessionIds,
  onOpenSession,
  onOpenHistory,
}: {
  projectName?: string;
  /** Sessions the gateway reports as running, for the live dot. */
  runningSessionIds?: ReadonlySet<string>;
  onOpenSession: (sessionId: string) => void;
  onOpenHistory: () => void;
}) {
  const { t, resolvedLanguage } = useI18n();
  const lang = resolvedLanguage === "en" ? "en" : "zh";
  const [usage, setUsage] = useState<UsageStatsResponse>(EMPTY_USAGE);
  const [usageError, setUsageError] = useState<string | null>(null);
  const [recents, setRecents] = useState<readonly SessionInfo[]>([]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const response = await fetch("/api/usage", { cache: "no-store" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const next = (await response.json()) as UsageStatsResponse;
        if (!cancelled) {
          setUsage(next);
          setUsageError(null);
        }
      } catch {
        if (!cancelled) setUsageError(lang === "en" ? "Could not read usage." : "用量读取失败。");
      }
    };
    void load();
    const timer = window.setInterval(() => { void load(); }, USAGE_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [lang]);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/sessions", { cache: "no-store" })
      .then((response) => (response.ok ? (response.json() as Promise<{ sessions?: SessionInfo[] }>) : { sessions: [] }))
      .then((body) => { if (!cancelled) setRecents((body.sessions ?? []).slice(0, RECENT_LIMIT)); })
      .catch(() => { if (!cancelled) setRecents([]); });
    return () => { cancelled = true; };
  }, []);

  const heatmap = useMemo(
    () => buildActivityHeatmap(totalsByDay(usage.sessions), Date.now(), lang),
    [usage, lang],
  );

  return (
    <div className="convo-empty" role="region" aria-labelledby="ceGreet">
      <div className="ce-hero">
        <svg className="ce-pi ce-anim" style={{ ["--d" as string]: "0ms" }} viewBox="0 0 321 309" aria-hidden="true">
          <defs>
            <linearGradient id="piStroke" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="var(--studio-accent)" stopOpacity=".95" />
              <stop offset=".5" stopColor="var(--studio-accent)" stopOpacity=".75" />
              <stop offset="1" stopColor="var(--studio-accent)" stopOpacity=".55" />
            </linearGradient>
          </defs>
          <path className="ce-pi-glyph" d="M20 20 H301 V79 H231 V289 H173 V79 H116 V219 H58 V79 H20 Z" />
        </svg>
        <h1 className="ce-greet ce-anim" style={{ ["--d" as string]: "500ms" }} id="ceGreet">{greetingPart(new Date(), lang)}</h1>
        <p className="ce-sub ce-anim" style={{ ["--d" as string]: "620ms" }}>
          {projectName ?? t("conversation.noProjectSelected")}
        </p>
      </div>

      <section className="ce-heat" aria-labelledby="ceHeatH">
        <div className="ce-heat-head ce-anim" style={{ ["--d" as string]: "700ms" }}>
          <h2 id="ceHeatH"><span className="ce-heat-pi" aria-hidden="true">π</span>{t("home.activityHeatmap")}</h2>
          <span className="ce-heat-stats">
            {usageError
              ? usageError
              : <>{t("home.thisYear")} · <b>{fmtTokens(heatmap.tokens)}</b> tok · <b>{heatmap.activeDays}</b> {t("home.activeDays")}</>}
          </span>
        </div>
        <div className="ce-heat-board" style={{ ["--ce-weeks" as string]: String(heatmap.weeks) }}>
          <div className="ce-heat-months" aria-hidden="true">
            {heatmap.months.map((month) => (
              <span key={`${month.week}-${month.label}`} style={{ ["--mw" as string]: String(month.week) }}>{month.label}</span>
            ))}
          </div>
          <div className="ce-heat-days" aria-hidden="true">
            <span style={{ gridRowStart: 1 }}>{lang === "en" ? "Mon" : "一"}</span>
            <span style={{ gridRowStart: 3 }}>{lang === "en" ? "Wed" : "三"}</span>
            <span style={{ gridRowStart: 5 }}>{lang === "en" ? "Fri" : "五"}</span>
          </div>
          <div className="ce-heat-cells">
            {heatmap.cells.map((cell) => (
              <span
                key={cell.ts}
                className={cell.future || cell.pad ? "ce-hc is-future" : "ce-hc"}
                data-l={cell.level}
                data-tip={heatCellTip(cell, lang)}
                style={{ ["--cw" as string]: cell.week, ["--cd" as string]: cell.dow }}
              />
            ))}
          </div>
          <div className="ce-heat-legend" aria-hidden="true">
            {t("home.less")}{[0, 1, 2, 3, 4].map((level) => <i key={level} data-l={level} />)}{t("home.more")}
          </div>
        </div>
      </section>

      <section className="ce-recent ce-anim" style={{ ["--d" as string]: "820ms" }} aria-labelledby="ceRecentH">
        <div className="ce-recent-head">
          <h2 id="ceRecentH">{t("conversation.recentConversations")}</h2>
          <button type="button" className="ce-history" onClick={onOpenHistory}>
            <Icon name="history" extra="sm" />{t("conversation.allHistory")}
          </button>
        </div>
        <div className="ce-rows">
          {recents.length ? recents.map((session) => {
            const running = runningSessionIds?.has(session.id) === true;
            const title = session.name?.trim() || session.firstMessage?.trim() || session.id;
            const time = relativeTime(session.modified, lang);
            return (
              <button
                key={session.id}
                type="button"
                className="ce-row"
                aria-label={`${title} (${time})`}
                onClick={() => onOpenSession(session.id)}
              >
                <span className={`dot ${running ? DOT_RUNNING : DOT_IDLE}`} aria-hidden="true" />
                <span className="ce-row-title">{title}</span>
                <span className="ce-row-meta">
                  <span className="ce-meta-proj">{session.cwd}</span>
                  <span className="ce-meta-sep" aria-hidden="true" />
                  {time}
                </span>
              </button>
            );
          }) : (
            <div className="ce-recent-empty">{t("conversation.noRecentConversations")}</div>
          )}
        </div>
      </section>
    </div>
  );
}
