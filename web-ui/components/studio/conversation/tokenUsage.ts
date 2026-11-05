"use client";

/**
 * Ported from OMP Studio (MIT) — see THIRD-PARTY-NOTICES.txt.
 *
 * Studio's `usage/tokenUsage` read a per-day/per-hour read model from its Host.
 * Zeta's `GET /api/usage` reports one row per session instead, so the heatmap
 * input is bucketed here: a session's tokens count toward the local day it was
 * last active. Nothing is synthesized — a day with no sessions stays at zero.
 */

export const DAY_MS = 86_400_000;

export function startOfDay(ts: number): number {
  const date = new Date(ts);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export function fmtTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (value >= 1000) return `${(value / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  return String(value);
}

export function intensity(value: number, cap: number): number {
  if (value <= 0 || cap <= 0) return 0;
  return Math.min(1, Math.pow(value / cap, 0.5));
}

/** One row of `GET /api/usage`'s `sessions` array. */
export interface UsageSessionRow {
  readonly sessionId: string;
  readonly cwd: string;
  readonly title: string;
  readonly totalTokens: number;
  readonly input: number;
  readonly output: number;
  readonly cost: number;
  readonly lastActive: string;
}

/** `GET /api/usage` body. */
export interface UsageStatsResponse {
  readonly totalTokens: number;
  readonly input: number;
  readonly output: number;
  readonly cost: number;
  readonly sessions: readonly UsageSessionRow[];
}

export const EMPTY_USAGE: UsageStatsResponse = {
  totalTokens: 0,
  input: 0,
  output: 0,
  cost: 0,
  sessions: [],
};

/** Tokens per local day, keyed by the timestamp of that day's midnight. */
export function totalsByDay(sessions: readonly UsageSessionRow[]): Map<number, number> {
  const map = new Map<number, number>();
  for (const session of sessions) {
    const ts = Date.parse(session.lastActive);
    if (!Number.isFinite(ts)) continue;
    const day = startOfDay(ts);
    map.set(day, (map.get(day) ?? 0) + session.totalTokens);
  }
  return map;
}
