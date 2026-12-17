# @linxiraos/pi-stats

Local observability dashboard for AI usage statistics.

## Features

- **Session log parsing**: Reads JSONL session logs from `~/.zeta/agent/sessions/`
- **SQLite aggregation**: Stats storage in `bun:sqlite`, with hourly rollups so any range queries in milliseconds
- **Live web dashboard**: Opens instantly, ingests sessions in the background (newest first) and streams progress and updates to the page
- **Incremental sync**: Only processes new/modified log entries; a watcher re-syncs transcripts as they are written

## Metrics Tracked

| Metric                  | Calculation                                                                |
| ----------------------- | -------------------------------------------------------------------------- |
| Tokens/s                | `output_tokens / (duration / 1000)`                                        |
| Cache Rate              | `cache_read / (input + cache_read) * 100`                                  |
| Cache Savings           | `(uncached prompt cost - actual prompt cost) / uncached prompt cost * 100` |
| Error Rate              | `count(stopReason=error) / total_calls * 100`                              |
| API-equivalent estimate | Sum of token usage priced with the matching public API rate card           |
| Avg Latency             | Mean of `duration`                                                         |
| TTFT                    | Mean of `ttft` (time to first token)                                       |

Subscription-backed models use matching public API prices when an exact public model exists; these values estimate API-equivalent usage rather than the user's bill. Subscription-only models without a public price are reported as N/A and excluded from dollar totals.

## Usage

### Via CLI

```bash
# Start dashboard server (default: http://127.0.0.1:43147)
zetacode stats

# Custom port
zetacode stats --port 8080

# Print summary to console
zetacode stats --summary

# Output as JSON (for scripting)
zetacode stats --json
```

The dashboard answers to its `--host` name, IP addresses, `localhost`, single-label names, and `.localhost`, `.local`, `.internal`, `.home.arpa`, `.lan`, `.home`, `.corp`, `.localdomain` and Tailscale `.ts.net` names. Any other host name (for example a reverse proxy's or tunnel's domain) is refused to block DNS rebinding unless listed in `ZETA_STATS_ALLOWED_HOSTS`; a `*.` entry allows that domain's subdomains:

```bash
ZETA_STATS_ALLOWED_HOSTS=stats.example.com,*.trycloudflare.com zeta stats --host 0.0.0.0
```

### Programmatic

```typescript
import { getDashboardStats, syncAllSessions } from "@linxiraos/pi-stats";

// Sync session logs to database
const { processed, files } = await syncAllSessions();

// Get aggregated stats
const stats = await getDashboardStats();
console.log(stats.overall.totalCost);
console.log(stats.byModel[0].avgTokensPerSecond);
```

## API Endpoints

| Endpoint | Description |
| --- | --- |
| `GET /api/stats`, `/api/stats/overview`, `/api/stats/model-dashboard` | Overall stats, overview, and model dashboard |
| `GET /api/stats/models`, `/providers`, `/provider-windows`, `/costs`, `/folders`, `/timeseries`, `/tools`, `/errors`, `/recent`, `/gain` | Per-page breakdowns and ranges |
| `GET /api/stats/frustration` | Frustration, prompt-quality, stability, and model-side AI breakdown |
| `GET /api/frustration/estimate`, `POST /api/frustration/judge`, `POST /api/frustration/cancel` | Judge cost quote, manual run, and cancellation |
| `GET /api/stats/spotlight`, `/api/stats/spotlight/session` | Spotlight shaping metrics and one session's context |
| `GET /api/sessions`, `/api/session/trace`, `/api/session/entry`, `/api/request/<id>` | Session list, trace/entry, and request details |
| `GET /api/status`, `GET /api/events`, `POST /api/sync`, `GET|POST /api/close` | Live status, SSE updates, background sync, and page close |
| `GET /api/tracking`, `/api/tracking/projects` | Project tracking snapshots |

`POST /api/frustration/judge`, `POST /api/frustration/cancel`, `POST /api/sync`, and
`POST /api/close` require the page action header. The API is local-only by
default and follows the dashboard Host allowlist.

## Data Storage

- **Session logs**: `~/.zeta/agent/sessions/` (JSONL files)
- **Stats database**: `~/.zeta/stats.db` (SQLite)

Synchronization fetches file metadata and saved cursors in bounded batches and overlaps transcript reads, including on macOS without worker threads. Statistics and cursors commit atomically; unchanged files are skipped, and interrupted batches are retried without double-counting usage.

Full reconciliation replays scan every transcript. Unchanged transcripts retain their indexed rows while missing or stale records and unfinished links are repaired; modified transcripts are rebuilt. A temporarily unreadable transcript is retried on the next sync even if its size and modification time stay unchanged. Parsing discards message bodies after extracting statistics rather than retaining entire decoded transcripts.

Range queries read `message_rollup` / `tool_rollup` / `session_rollup`, maintained from the raw tables: triggers mark touched hours and transcripts dirty (from any zeta process), and the dashboard re-rolls them newest-first in short transactions. Reads stay exact by aggregating the few dirty hours raw; during an initial build the header shows the indexing backlog.

## Dashboard

Pages: Overview, Models, Providers, Costs, Requests, Errors, Traces, Tools, Frustration, Projects, Tracking, Gain and Spotlight. `1`–`8` pick the time range; `g` then a letter jumps to a page. Every page revalidates when the live data version moves, so there is no refresh button. Tracking is documented in `docs/zeta-tracking.md`; Spotlight presents shaping-experiment metrics.

The Frustration page carries two sections: user-side annoyance (judge verdicts, with regex fallback) together with prompt quality and a self-check stability readout, and the model-side **AI breakdown** (`assistant_text`): per model version, the share of analyzed assistant turns showing apology/self-blame, restatement, hedged fallbacks, rambling, or a tool-failure spiral. User-side judge runs ask one cached request for annoyance plus five 0–3 prompt-quality dimensions (clear goal, context, constraints, verifiability, actionability); the page shows their mean and radar, excludes slash-command/prompt-template expansions (`promptOrigin`) and synthetic/agent messages from user-message statistics, and reports languages without a lexicon as unscored. The model side is lexicon-only, needs no judge run, and stores one prose row per text-bearing turn, capped at 4,000 characters after stripping code fences and other markup.

## License

MIT
