/**
 * Fake CDP browser for lifecycle tests (no real Chromium).
 *
 * Serves `/json/version` on `--remote-debugging-port`, prints the `DevTools
 * listening on …` line, spawns a long-lived child process that ignores
 * SIGTERM/SIGHUP (so tree termination is really exercised), and records both
 * pids in the JSON file named by `--pid-file=`. The parent also ignores
 * SIGTERM/SIGHUP, mirroring a browser that must be hard-killed.
 *
 * Invoked as `fakeBrowserScript` by a copied Bun executable:
 *   <bun> test/fixtures/fake-browser-app.ts --pid-file=<path> --remote-debugging-port=<port>
 */
import * as fs from "node:fs";

function argValue(name: string): string | undefined {
	const prefix = `${name}=`;
	for (const arg of process.argv.slice(2)) {
		if (arg.startsWith(prefix)) return arg.slice(prefix.length);
	}
	return undefined;
}

const port = Number(argValue("--remote-debugging-port") ?? "0");
const pidFile = argValue("--pid-file");
if (!Number.isSafeInteger(port) || port <= 0 || !pidFile) {
	console.error("fake-browser-app: --remote-debugging-port=<port> and --pid-file=<path> are required");
	process.exit(2);
}

const childScript = [
	'process.on("SIGTERM", () => {});',
	'process.on("SIGHUP", () => {});',
	'process.on("SIGINT", () => {});',
	"setInterval(() => {}, 1_000_000);",
].join("");

const child = Bun.spawn([process.execPath, "-e", childScript], {
	stdin: "ignore",
	stdout: "ignore",
	stderr: "ignore",
	detached: process.platform !== "win32",
});
child.unref();

// Ignore polite signals on the parent too; only hard tree termination stops it.
process.on("SIGTERM", () => {});
process.on("SIGHUP", () => {});
process.on("SIGINT", () => {});

const webSocketDebuggerUrl = `ws://127.0.0.1:${port}/devtools/browser/fake`;
const server = Bun.serve({
	hostname: "127.0.0.1",
	port,
	fetch(request) {
		const pathname = new URL(request.url).pathname;
		if (pathname === "/json/version") {
			return Response.json({
				Browser: "FakeChrome/1.0",
				"Protocol-Version": "1.3",
				webSocketDebuggerUrl,
			});
		}
		if (pathname === "/json/list" || pathname === "/json") return Response.json([]);
		return new Response("not found", { status: 404 });
	},
});

fs.writeFileSync(pidFile, JSON.stringify({ pid: process.pid, childPid: child.pid, port }));
console.log(`DevTools listening on ${webSocketDebuggerUrl}`);

// Keep serving until killed.
await new Promise<never>(() => {});
void server;
