/**
 * Serve endpoint registration (ADR-0201 S1): kind, fingerprint and the
 * registry projections. SSH rows must keep the ADR-0195 shape exactly.
 */
import { describe, expect, it } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { normalizeSpkiFingerprint } from "../../src/remote/fingerprint";
import {
	addRemoteSshHost,
	listRemoteSshHosts,
	mergeRemoteSshHosts,
	remoteHostId,
	remoteHostJson,
	remoteSshTunnelTarget,
	removeRemoteSshHost,
} from "../../src/remote/registry";
import { addSSHHost, type SSHConfigFile } from "../../src/ssh/config-writer";

async function tempDir(): Promise<string> {
	return fs.mkdtemp(path.join(os.tmpdir(), "zeta-remote-endpoints-"));
}

const DIGEST = Buffer.from(Array.from({ length: 32 }, (_, index) => index));
const HEX = DIGEST.toString("hex");
const BASE64 = DIGEST.toString("base64");
const CANONICAL = `sha256:${HEX}`;

describe("TLS SPKI fingerprint canonicalization", () => {
	it("accepts hex, SHA256:base64 and sha256/base64 in one canonical form", () => {
		expect(normalizeSpkiFingerprint(`sha256:${HEX}`)).toBe(CANONICAL);
		expect(normalizeSpkiFingerprint(`SHA256:${HEX.toUpperCase()}`)).toBe(CANONICAL);
		expect(normalizeSpkiFingerprint(`sha256:${BASE64}`)).toBe(CANONICAL);
		expect(normalizeSpkiFingerprint(`SHA256:${BASE64}`)).toBe(CANONICAL);
		expect(normalizeSpkiFingerprint(`sha256/${BASE64}`)).toBe(CANONICAL);
		expect(normalizeSpkiFingerprint(`  sha256/${BASE64.replace(/=+$/, "")}  `)).toBe(CANONICAL);
	});

	it("rejects other algorithms, malformed digests and wrong-length values", () => {
		const invalid = [
			"",
			HEX,
			"sha1:" + HEX,
			"sha512:" + HEX,
			"sha256:",
			"sha256:not-a-digest",
			"sha256:" + HEX.slice(0, 63),
			"sha256:" + "g".repeat(64),
			// 31-byte digest
			"sha256:" + Buffer.alloc(31).toString("base64"),
			// 33-byte digest
			"SHA256:" + Buffer.alloc(33).toString("base64"),
			"sha256/<64 hex chars is not 32 bytes of hex-prefixed base64 input>",
			"sha256:" + HEX.slice(0, 32) + "$" + HEX.slice(33),
		];
		for (const value of invalid) {
			expect(() => normalizeSpkiFingerprint(value)).toThrow(/Invalid TLS fingerprint/);
		}
	});
});

describe("serve endpoint registry", () => {
	it("round-trips a serve entry through ssh.json, list and JSON without SSH fields", async () => {
		const dir = await tempDir();
		const options = {
			userPath: path.join(dir, "user", "ssh.json"),
			projectPath: path.join(dir, "project", "ssh.json"),
		};
		try {
			const added = await addRemoteSshHost(
				"edge",
				{
					kind: "serve",
					host: "edge.example",
					remotePort: 443,
					fingerprint: `SHA256:${BASE64}`,
					cwd: "/srv/zeta",
					description: "LAN serve",
				},
				options,
			);
			expect(added).toEqual({
				id: expect.stringMatching(/^serve-/),
				kind: "serve",
				name: "edge",
				host: "edge.example",
				fingerprint: CANONICAL,
				remotePort: 443,
				cwd: "/srv/zeta",
				description: "LAN serve",
				scope: "user",
			});
			expect(added.id).toBe(remoteHostId("edge", { kind: "serve", host: "edge.example" }));

			const stored = JSON.parse(await fs.readFile(options.userPath, "utf8")) as SSHConfigFile;
			expect(stored.hosts?.edge).toEqual({
				kind: "serve",
				host: "edge.example",
				remotePort: 443,
				fingerprint: CANONICAL,
				remoteCwd: "/srv/zeta",
				description: "LAN serve",
				id: added.id,
			});

			expect(await listRemoteSshHosts(options)).toEqual([added]);
			expect(remoteHostJson(added)).toEqual({
				id: added.id,
				name: "edge",
				host: "edge.example",
				kind: "serve",
				fingerprint: CANONICAL,
				remotePort: 443,
				cwd: "/srv/zeta",
				description: "LAN serve",
				scope: "user",
			});
			expect(remoteHostJson(added)).not.toHaveProperty("username");
			expect(remoteHostJson(added)).not.toHaveProperty("port");
			expect(remoteHostJson(added)).not.toHaveProperty("keyPath");

			// Editing without --kind keeps the entry a serve endpoint and preserves its id.
			const edited = await addRemoteSshHost("edge", { fingerprint: `sha256/${BASE64}`, cwd: "/srv/other" }, options);
			expect(edited.id).toBe(added.id);
			expect(edited.kind).toBe("serve");
			expect(edited.host).toBe("edge.example");
			expect(edited.fingerprint).toBe(CANONICAL);
			expect(edited.cwd).toBe("/srv/other");

			await removeRemoteSshHost("edge", options);
			expect(await listRemoteSshHosts(options)).toEqual([]);
		} finally {
			await fs.rm(dir, { recursive: true, force: true });
		}
	});

	it("defaults a serve endpoint to the serve HTTPS listener port", async () => {
		const dir = await tempDir();
		const options = {
			userPath: path.join(dir, "user", "ssh.json"),
			projectPath: path.join(dir, "project", "ssh.json"),
		};
		try {
			const added = await addRemoteSshHost(
				"edge",
				{ kind: "serve", host: "edge.example", fingerprint: CANONICAL },
				options,
			);
			expect(added.remotePort).toBe(43141);
		} finally {
			await fs.rm(dir, { recursive: true, force: true });
		}
	});

	it("keeps plain SSH rows on the ADR-0195 wire shape without kind or fingerprint", async () => {
		const host = {
			id: "ssh-1",
			name: "prod",
			host: "prod.example",
			username: "lin",
			port: 2222,
			remotePort: 43143,
			scope: "user" as const,
		};
		const json = remoteHostJson(host);
		expect(json).toEqual({
			id: "ssh-1",
			name: "prod",
			host: "prod.example",
			username: "lin",
			port: 2222,
			remotePort: 43143,
			scope: "user",
		});
		expect(json).not.toHaveProperty("kind");
		expect(json).not.toHaveProperty("fingerprint");
	});

	it("rejects credentials and a missing fingerprint on serve entries", async () => {
		const dir = await tempDir();
		const options = {
			userPath: path.join(dir, "user", "ssh.json"),
			projectPath: path.join(dir, "project", "ssh.json"),
		};
		try {
			for (const field of [{ username: "lin" }, { port: 2222 }, { keyPath: "/keys/edge" }, { compat: true }]) {
				await expect(
					addRemoteSshHost(
						"bad",
						{ kind: "serve", host: "edge.example", fingerprint: CANONICAL, ...field },
						options,
					),
				).rejects.toThrow(/must not carry SSH account field/);
			}
			await expect(addRemoteSshHost("bad", { kind: "serve", host: "edge.example" }, options)).rejects.toThrow(
				/requires its TLS fingerprint/,
			);
			await expect(
				addRemoteSshHost("bad", { kind: "serve", host: "edge.example", fingerprint: "sha256:abc" }, options),
			).rejects.toThrow(/Invalid TLS fingerprint/);
			await expect(
				addRemoteSshHost("bad", { host: "edge.example", fingerprint: CANONICAL }, options),
			).rejects.toThrow(/only valid for serve endpoints/);
			expect(await fs.readdir(dir).catch(() => [] as string[])).not.toContain("user");
		} finally {
			await fs.rm(dir, { recursive: true, force: true });
		}
	});

	it("refuses SSH <-> serve conversion of an existing name", async () => {
		const dir = await tempDir();
		const userPath = path.join(dir, "user", "ssh.json");
		const options = { userPath, projectPath: path.join(dir, "project", "ssh.json") };
		try {
			await addSSHHost(userPath, "prod", { host: "prod.example", username: "lin", keyPath: "/keys/prod" });
			await expect(
				addRemoteSshHost("prod", { kind: "serve", host: "prod.example", fingerprint: CANONICAL }, options),
			).rejects.toThrow(/refusing to convert/);
			const afterServeAttempt = JSON.parse(await fs.readFile(userPath, "utf8")) as SSHConfigFile;
			expect(afterServeAttempt.hosts?.prod).toMatchObject({ username: "lin", keyPath: "/keys/prod" });

			await addRemoteSshHost("edge", { kind: "serve", host: "edge.example", fingerprint: CANONICAL }, options);
			await expect(
				addRemoteSshHost("edge", { kind: "ssh", host: "edge.example", username: "lin" }, options),
			).rejects.toThrow(/refusing to convert/);
			const afterSshAttempt = JSON.parse(await fs.readFile(userPath, "utf8")) as SSHConfigFile;
			expect(afterSshAttempt.hosts?.edge).toMatchObject({ kind: "serve", fingerprint: CANONICAL });
			expect(afterSshAttempt.hosts?.edge).not.toHaveProperty("username");

			// A project-scope serve entry must not license overwriting a user-scope
			// SSH account with the same name.
			await addRemoteSshHost(
				"shadow",
				{ kind: "serve", host: "shadow.example", fingerprint: CANONICAL },
				{ ...options, scope: "project" },
			);
			await addSSHHost(userPath, "shadow", { host: "user.example", username: "lin" });
			await expect(
				addRemoteSshHost(
					"shadow",
					{ kind: "serve", host: "shadow.example", fingerprint: CANONICAL },
					{ ...options, scope: "user" },
				),
			).rejects.toThrow(/refusing to convert/);
			const afterCrossScope = JSON.parse(await fs.readFile(userPath, "utf8")) as SSHConfigFile;
			expect(afterCrossScope.hosts?.shadow).toMatchObject({ host: "user.example", username: "lin" });
		} finally {
			await fs.rm(dir, { recursive: true, force: true });
		}
	});

	it("rejects tunnel targets for serve entries while SSH targets stay unchanged", () => {
		const serve = {
			id: "serve-1",
			kind: "serve" as const,
			name: "edge",
			host: "edge.example",
			remotePort: 443,
			fingerprint: CANONICAL,
			scope: "user" as const,
		};
		expect(() => remoteSshTunnelTarget(serve)).toThrow(/serve endpoint, not an SSH account/);
		expect(() => remoteSshTunnelTarget(serve)).toThrow(/direct-HTTPS transport/);

		const ssh = {
			id: "ssh-1",
			name: "prod",
			host: "prod.example",
			username: "lin",
			port: 2222,
			keyPath: "/keys/prod",
			remotePort: 43143,
			scope: "user" as const,
		};
		expect(remoteSshTunnelTarget(ssh)).toEqual({
			name: "prod",
			host: "prod.example",
			username: "lin",
			port: 2222,
			keyPath: "/keys/prod",
			remotePort: 43143,
		});
	});

	it("merges serve entries like SSH hosts and rejects malformed stored rows", () => {
		const user: SSHConfigFile = {
			hosts: {
				edge: {
					kind: "serve",
					host: "edge.example",
					remotePort: 443,
					fingerprint: CANONICAL,
					id: "serve-1",
					remoteCwd: "/srv/app",
				},
			},
		};
		const project: SSHConfigFile = {
			hosts: { edge: { kind: "serve", host: "edge2.example", remotePort: 8443, fingerprint: CANONICAL } },
		};
		expect(mergeRemoteSshHosts(project, user)).toEqual([
			{
				id: remoteHostId("edge", { kind: "serve", host: "edge2.example" }),
				kind: "serve",
				name: "edge",
				host: "edge2.example",
				remotePort: 8443,
				fingerprint: CANONICAL,
				scope: "project",
			},
		]);
		expect(() =>
			mergeRemoteSshHosts(
				{},
				{
					hosts: {
						bad: { kind: "serve", host: "h", remotePort: 443, fingerprint: CANONICAL, username: "lin" },
					},
				},
			),
		).toThrow(/must not carry SSH account field/);
		expect(() =>
			mergeRemoteSshHosts({}, { hosts: { bad: { host: "h", remotePort: 443, fingerprint: CANONICAL } } }),
		).toThrow(/serve fingerprint/);
		expect(() =>
			mergeRemoteSshHosts({}, { hosts: { bad: { host: "h", remotePort: 443, kind: "phone" as "serve" } } }),
		).toThrow(/unsupported kind/);
	});
});
