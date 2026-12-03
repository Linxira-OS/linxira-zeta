// Copyright 2026, Linxira OS.
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { sha256Hex } from "./sha256";

const enc = new TextEncoder();

describe("sha256Hex", () => {
	it("matches the FIPS 180-4 vectors", () => {
		expect(sha256Hex(enc.encode(""))).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
		expect(sha256Hex(enc.encode("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
		expect(sha256Hex(enc.encode("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"))).toBe(
			"248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
		);
	});

	it("agrees with node:crypto across padding boundaries and a 2 MiB input", () => {
		for (const length of [1, 54, 55, 56, 57, 63, 64, 65, 119, 120, 1024, 2 * 1024 * 1024]) {
			const bytes = new Uint8Array(length);
			for (let i = 0; i < length; i++) bytes[i] = (i * 31 + 7) & 0xff;
			expect(sha256Hex(bytes)).toBe(createHash("sha256").update(bytes).digest("hex"));
		}
	});
});
