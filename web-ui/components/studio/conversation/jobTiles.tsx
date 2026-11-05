"use client";

/**
 * Job snapshots carried on a `wait` / `job` tool result.
 *
 * Studio rendered these with a rich `JobWidgetView` (its own block grammar for
 * progress bars, tables and trends). Zeta's tool results carry plain JSON, and
 * the widget contract is not part of the ported surface, so a tile shows the
 * fields the runtime actually reports: status, stage, completion, exit code and
 * duration.
 */

import { useI18n } from "@/components/studio/i18n";

export type JobTileData = {
  readonly id: string;
  readonly status: string;
  readonly label: string;
  readonly type?: string;
  readonly stage?: string;
  readonly completionPercent?: number;
  readonly exitCode?: number;
  readonly durationMs?: number;
};

/** Progress ring for a running job. */
export function CompletionRing({ percent, size = 18 }: { percent: number; size?: number }) {
  const value = Math.max(0, Math.min(100, percent));
  const radius = size / 2 - 2;
  const circumference = 2 * Math.PI * radius;
  return (
    <svg className="completion-ring" width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${Math.round(value)}%`}>
      <circle cx={size / 2} cy={size / 2} r={radius} className="completion-ring-track" fill="none" strokeWidth="2" />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        className="completion-ring-value"
        fill="none"
        strokeWidth="2"
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - value / 100)}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
    </svg>
  );
}

function durationLabel(ms: number | undefined): string | undefined {
  if (ms === undefined || !Number.isFinite(ms)) return undefined;
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${seconds % 60}s`;
}

export function JobTile({ job }: { job: JobTileData }) {
  const { resolvedLanguage } = useI18n();
  const zh = resolvedLanguage === "zh";
  const duration = durationLabel(job.durationMs);
  const aria = [
    job.label,
    job.status,
    job.stage ?? "",
    job.completionPercent === undefined ? "" : `${Math.round(job.completionPercent)}%`,
    job.exitCode === undefined ? "" : `exit ${job.exitCode}`,
    duration ?? "",
  ].filter(Boolean).join(", ");
  return (
    <div className={`job-tile is-${job.status}`} role="group" aria-label={aria}>
      <span className="jt-top">
        <span className="jt-label">{job.label}</span>
        {job.type === undefined ? null : <span className="jt-type">{job.type}</span>}
        {job.completionPercent !== undefined && job.status === "running" ? (
          <CompletionRing percent={job.completionPercent} size={16} />
        ) : null}
      </span>
      <span className="jt-facts">
        <span className="jt-status">{job.status}</span>
        {job.stage === undefined ? null : <span className="jt-stage">{job.stage}</span>}
        {job.exitCode === undefined ? null : (
          <span className={job.exitCode === 0 ? "jt-exit ok" : "jt-exit bad"}>
            {zh ? "退出码" : "exit"} {job.exitCode}
          </span>
        )}
        {duration === undefined ? null : <span className="jt-dur">{duration}</span>}
      </span>
    </div>
  );
}
