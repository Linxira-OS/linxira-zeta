# ZetaServer — Unified HTTP Reverse Proxy

ZetaServer is the unified HTTP reverse proxy behind `zetacode serve`: it exposes
the Stats Dashboard, the Web Gateway, and the scoped Team/Rooms/IM fallback pages
through a single port. It does **not** serve Work Studio: that renderer is
archived under `retired/web-app/` and is not built, packaged, or loaded
(ADR-0100). `zetacode serve` is the headless backend for CLI clients, Zeta
Terminal, remote clients, and those scoped pages.

## Architecture

```
Client → :43141 (Bun.serve) ─┬─ /api/stats/* → Stats Dashboard (:43147)
                             ├─ other /api/* → Web Gateway (:43143)
                             └─ /pages/{team,rooms,im,models} → scoped fallback pages
```

- **Front-end**: `Bun.serve` on port 43141 (configurable)
- **Stats Dashboard**: internal backend on port 43147 (configurable)
- **Web Gateway**: internal backend on port 43143
- **No browser renderer**: requests outside the scoped pages and API routes do
  not load a Work Studio bundle; there is no Next.js server and no
  `dist/web-app` lookup.

## Routing

| Path prefix | Backend |
|---|---|
| `/api/stats`, `/api/sync`, `/api/request/*` | Stats Dashboard |
| `/api/*` | Web Gateway |
| `/pages/{team,rooms,im,models}` | Scoped fallback pages (ADR-0101) |
| Everything else | No renderer; 404/placeholder only |

## Usage

### CLI

```bash
# Start Stats Dashboard + gateway + scoped pages
zetacode serve

# Custom ports
zetacode serve --stats-port 43147 --web-port 43141

# Don't open browser
zetacode serve --no-browser
```

### Programmatic API

```typescript
import { startZetaServer } from "@linxiraos/zeta/server/zeta-server";

const instance = await startZetaServer({
  port: 43141,
  statsPort: 43147,
  noBrowser: false,
});

console.log(instance.url);       // http://localhost:43141
console.log(instance.statsUrl);  // http://localhost:43147

// Graceful shutdown
await instance.shutdown();
```

### Options

| Option | Type | Default | Description |
|---|---|---|---|
| `port` | `number` | `43141` | Main server port |
| `statsPort` | `number` | `43147` | Stats Dashboard port |
| `noBrowser` | `boolean` | `false` | Don't open browser on start |
| `statsOnly` | `boolean` | `false` | Start only the Stats Dashboard; no main listener/front door, gateway, pages, or registration is bound |
| `webOnly` | `boolean` | `false` | Start only the HTTP front door and scoped pages; Stats is not bound and `/api/stats*` answers JSON `503 {"error":"stats_disabled"}` |

## Lifecycle

1. `start()`: Starts the Stats Dashboard unless `webOnly`; starts the main `Bun.serve`, gateway, coordinator and channels only when not `statsOnly`
2. `shutdown()`: Stops all servers and child processes

## Implementation

Source: `packages/coding-agent/src/server/zeta-server.ts`

The `ZetaServer` class manages the full lifecycle:
- Stats Dashboard is started via `@linxiraos/pi-stats`'s `startServer()`
- The scoped fallback pages are served from `dist/zeta-pages`; no Next/Electron child is spawned
- The main `Bun.serve` proxy strips hop-by-hop headers and forwards requests to the appropriate backend
- All servers bind to `127.0.0.1` (localhost only) for security