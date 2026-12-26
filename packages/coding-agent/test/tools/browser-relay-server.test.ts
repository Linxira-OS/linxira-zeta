import { afterEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import { TempDir } from "@linxiraos/pi-utils";
import { findFreeCdpPort } from "@linxiraos/zeta/tools/browser/attach";
import { extensionIdForPath } from "@linxiraos/zeta/tools/browser/relay/extension-files";
import { relayCdpClientsOf } from "@linxiraos/zeta/tools/browser/relay/probe";
import { type RelayServer, startRelayServer } from "@linxiraos/zeta/tools/browser/relay/server";

const EXTENSION_HELLO = {
	t: "hello",
	userAgent: "test",
	browserVersion: "Chrome/151.0.0.0",
	discardedTabsProtocol: 1,
	tabs: [],
	attachedTabIds: [],
} as const;

async function rawGet(port: number, requestBytes: string): Promise<string> {
	const { promise, resolve, reject } = Promise.withResolvers<string>();
	let response = "";
	await Bun.connect({
		hostname: "127.0.0.1",
		port,
		socket: {
			open(socket) {
				socket.write(requestBytes);
			},
			data(_socket, chunk) {
				response += chunk.toString("latin1");
			},
			error(_socket, error) {
				reject(error);
			},
			close() {
				resolve(response);
			},
		},
	});
	return promise;
}

function decodeChunkedBody(body: string): string {
	let decoded = "";
	let offset = 0;
	while (true) {
		const lineEnd = body.indexOf("\r\n", offset);
		if (lineEnd === -1) throw new Error("Invalid chunked response: missing chunk size");
		const lengthText = body.slice(offset, lineEnd).split(";", 1)[0]!;
		const length = Number.parseInt(lengthText, 16);
		if (!Number.isFinite(length) || length < 0) throw new Error("Invalid chunked response: invalid chunk size");
		offset = lineEnd + 2;
		if (length === 0) return decoded;
		if (body.length < offset + length + 2) throw new Error("Invalid chunked response: truncated chunk");
		decoded += body.slice(offset, offset + length);
		offset += length;
		if (body.slice(offset, offset + 2) !== "\r\n")
			throw new Error("Invalid chunked response: missing chunk terminator");
		offset += 2;
	}
}

function parseVersion(response: string): Record<string, string> {
	const boundary = response.indexOf("\r\n\r\n");
	if (boundary === -1) throw new Error("Invalid HTTP response: missing header boundary");
	const headers = response.slice(0, boundary);
	const body = response.slice(boundary + 4);
	expect(headers).toContain("200");
	return JSON.parse(/\r\ntransfer-encoding:\s*chunked\b/i.test(headers) ? decodeChunkedBody(body) : body) as Record<
		string,
		string
	>;
}

/**
 * Status of a raw `/ext` websocket upgrade. Only the response head is read: a 101 leaves the socket open, so the
 * request closes its own end as soon as the head arrived.
 */
async function extensionUpgradeStatus(port: number, origin: string): Promise<number> {
	const { promise, resolve, reject } = Promise.withResolvers<number>();
	const request = [
		"GET /ext HTTP/1.1",
		`Host: 127.0.0.1:${port}`,
		"Upgrade: websocket",
		"Connection: Upgrade",
		"Sec-WebSocket-Version: 13",
		"Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
		`Origin: ${origin}`,
		"",
		"",
	].join("\r\n");
	let head = "";
	let settled = false;
	const finish = (end: () => void) => {
		if (settled) return;
		settled = true;
		end();
		const boundary = head.indexOf("\r\n\r\n");
		const status = /^HTTP\/1\.[01] (\d{3})/.exec(boundary === -1 ? head : head.slice(0, boundary));
		if (status) resolve(Number(status[1]));
		else reject(new Error(`Invalid HTTP response: ${JSON.stringify(head.slice(0, 100))}`));
	};
	await Bun.connect({
		hostname: "127.0.0.1",
		port,
		socket: {
			open(socket) {
				socket.write(request);
			},
			data(socket, chunk) {
				head += chunk.toString("latin1");
				if (head.includes("\r\n\r\n")) finish(() => socket.end());
			},
			error(_socket, error) {
				if (settled) return;
				settled = true;
				reject(error);
			},
			close() {
				finish(() => {});
			},
		},
	});
	return promise;
}

async function connectExtension(port: number): Promise<WebSocket> {
	const { promise, resolve, reject } = Promise.withResolvers<WebSocket>();
	const ws = new WebSocket(`ws://127.0.0.1:${port}/ext`);
	ws.addEventListener(
		"open",
		() => {
			ws.send(JSON.stringify(EXTENSION_HELLO));
			resolve(ws);
		},
		{ once: true },
	);
	ws.addEventListener("error", () => reject(new Error("Extension socket failed to connect")), { once: true });
	return promise;
}

async function waitForDiscovery(port: number): Promise<void> {
	const deadline = Date.now() + 1_000;
	while (Date.now() < deadline) {
		const response = await fetch(`http://127.0.0.1:${port}/json/version`);
		if (response.status === 200) return;
	}
	throw new Error("Relay discovery endpoint did not become ready");
}

describe("browser relay discovery endpoint", () => {
	let relay: RelayServer | undefined;
	let extension: WebSocket | undefined;

	afterEach(() => {
		extension?.close();
		relay?.stop();
		extension = undefined;
		relay = undefined;
	});

	async function startReadyRelay(): Promise<number> {
		const port = await findFreeCdpPort();
		relay = startRelayServer({ port });
		extension = await connectExtension(port);
		await waitForDiscovery(port);
		return port;
	}

	it("advertises the requested Host authority so a remote Puppeteer client dials the relay", async () => {
		const port = await startReadyRelay();
		const response = await rawGet(
			port,
			"GET /json/version HTTP/1.1\r\nHost: 100.100.92.97:12803\r\nConnection: close\r\n\r\n",
		);
		expect(parseVersion(response).webSocketDebuggerUrl).toBe("ws://100.100.92.97:12803/cdp");
	});

	it("uses the loopback discovery URL when an HTTP/1.0 request has no Host header", async () => {
		const port = await startReadyRelay();
		const response = await rawGet(port, "GET /json/version HTTP/1.0\r\n\r\n");
		expect(parseVersion(response).webSocketDebuggerUrl).toBe(`ws://127.0.0.1:${port}/cdp`);
	});

	it("uses the loopback discovery URL when Host is empty", async () => {
		const port = await startReadyRelay();
		const response = await rawGet(port, "GET /json/version HTTP/1.1\r\nHost: \r\nConnection: close\r\n\r\n");
		expect(parseVersion(response).webSocketDebuggerUrl).toBe(`ws://127.0.0.1:${port}/cdp`);
	});

	it("uses the loopback discovery URL when Host would produce an unusable WebSocket authority", async () => {
		const port = await startReadyRelay();
		const response = await rawGet(
			port,
			"GET /json/version HTTP/1.1\r\nHost: bad/host@evil\r\nConnection: close\r\n\r\n",
		);
		expect(parseVersion(response).webSocketDebuggerUrl).toBe(`ws://127.0.0.1:${port}/cdp`);
	});

	it("reports how many CDP clients are connected, both while waiting for the extension and once ready", async () => {
		const port = await findFreeCdpPort();
		relay = startRelayServer({ port });
		const discovery = async () => {
			const response = await fetch(`http://127.0.0.1:${port}/json/version`);
			const body: unknown = await response.json();
			return {
				status: response.status,
				clients: typeof body === "object" && body !== null ? relayCdpClientsOf(body) : null,
			};
		};
		expect(await discovery()).toEqual({ status: 503, clients: 0 });
		const client = new WebSocket(`ws://127.0.0.1:${port}/cdp`);
		const opened = Promise.withResolvers<void>();
		client.addEventListener("open", () => opened.resolve(), { once: true });
		await opened.promise;
		expect(await discovery()).toEqual({ status: 503, clients: 1 });
		extension = await connectExtension(port);
		await waitForDiscovery(port);
		expect(await discovery()).toEqual({ status: 200, clients: 1 });
		client.close();
		const deadline = Date.now() + 1_000;
		let after = await discovery();
		while (after.clients !== 0 && Date.now() < deadline) after = await discovery();
		expect(after).toEqual({ status: 200, clients: 0 });
	});
});

describe("browser relay extension admission", () => {
	let home: TempDir | undefined;
	let relay: RelayServer | undefined;

	afterEach(async () => {
		relay?.stop();
		relay = undefined;
		await home?.remove();
		home = undefined;
	});

	/** A relay whose install registry names exactly one extension folder. */
	async function startRelayWithRegisteredInstall(): Promise<{
		port: number;
		registeredId: string;
		unregisteredId: string;
	}> {
		const dir = await TempDir.create("@omp-relay-admission-");
		home = dir;
		const installDir = dir.join("extension");
		await fs.mkdir(installDir, { recursive: true });
		const registryFile = dir.join("state", "installs.json");
		await fs.mkdir(dir.join("state"), { recursive: true });
		await Bun.write(
			registryFile,
			JSON.stringify({ installs: [{ dir: installDir, ompVersion: null, writtenAt: Date.now() }] }),
		);
		const port = await findFreeCdpPort();
		relay = startRelayServer({ port, group: false, installRegistryFile: registryFile });
		return {
			port,
			registeredId: extensionIdForPath(installDir),
			unregisteredId: extensionIdForPath(dir.join("someone else's extension")),
		};
	}

	it("refuses a chrome-extension upgrade from an extension zetacode never registered", async () => {
		const { port, registeredId, unregisteredId } = await startRelayWithRegisteredInstall();
		expect(unregisteredId).not.toBe(registeredId);
		expect(await extensionUpgradeStatus(port, `chrome-extension://${unregisteredId}`)).toBe(403);
	});

	it("upgrades a chrome-extension origin that names a registered install", async () => {
		const { port, registeredId } = await startRelayWithRegisteredInstall();
		expect(await extensionUpgradeStatus(port, `chrome-extension://${registeredId}`)).toBe(101);
	});

	it("refuses an origin that is not an extension at all", async () => {
		const { port } = await startRelayWithRegisteredInstall();
		expect(await extensionUpgradeStatus(port, "https://evil.example")).toBe(403);
	});
});
