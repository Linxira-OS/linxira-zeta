import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as path from "node:path";
import { TempDir } from "@linxiraos/pi-utils";
import { RoomService } from "../src/rooms/service";

let tempDir: TempDir;
let service: RoomService;

beforeEach(() => {
	tempDir = TempDir.createSync("@pi-local-room-forward-");
	service = new RoomService(path.join(tempDir.path(), "rooms.db"));
});

afterEach(() => {
	service.close();
	tempDir.removeSync();
});

describe("cross-repository room relay", () => {
	test("records source room, sequence, actor and repo provenance", () => {
		const sourceRoot = path.join(tempDir.path(), "source-repo");
		const targetRoot = path.join(tempDir.path(), "target-repo");
		fs.mkdirSync(sourceRoot);
		fs.mkdirSync(targetRoot);
		const source = service.createRoom({ kind: "repo", name: "source", repoRoot: sourceRoot });
		const target = service.createRoom({ kind: "repo", name: "target", repoRoot: targetRoot });
		service.addMember({ roomId: source.id, memberId: "Relay", role: "resident", displayName: "Relay" });
		service.addMember({ roomId: target.id, memberId: "Relay", role: "resident", displayName: "Relay" });
		const original = service.postMessage({
			roomId: source.id,
			body: "the parser needs the new field",
			actor: { kind: "agent", id: "Relay", name: "Relay" },
		});

		const forwarded = service.forwardMessage({
			sourceRoomId: source.id,
			sourceSeq: original.event.seq,
			roomId: target.id,
			actor: { kind: "agent", id: "Relay", name: "Relay" },
			note: "from the parser worktree",
		});

		expect(forwarded.event.body).toContain("from the parser worktree");
		expect(forwarded.event.body).toContain("[forwarded from source #1 by Relay]");
		expect(forwarded.event.body).toContain("the parser needs the new field");
		expect(forwarded.event.metadata?.forwardedFrom).toMatchObject({
			roomId: source.id,
			roomName: "source",
			repoRoot: fs.realpathSync.native(sourceRoot),
			seq: 1,
			actorId: "Relay",
			actorName: "Relay",
		});
		expect(service.log.getEvent(target.id, forwarded.event.seq)?.metadata).toEqual(forwarded.event.metadata);
	});

	test("requires destination membership and an existing source event", () => {
		const source = service.createRoom({ kind: "super", name: "source" });
		const target = service.createRoom({ kind: "super", name: "target" });
		const original = service.postMessage({ roomId: source.id, body: "evidence" });
		expect(() =>
			service.forwardMessage({
				sourceRoomId: source.id,
				sourceSeq: original.event.seq,
				roomId: target.id,
				actor: { kind: "agent", id: "Outsider", name: "Outsider" },
			}),
		).toThrow(/not a member/);
		service.addMember({ roomId: target.id, memberId: "Relay", role: "resident" });
		expect(() =>
			service.forwardMessage({
				sourceRoomId: source.id,
				sourceSeq: 99,
				roomId: target.id,
				actor: { kind: "agent", id: "Relay", name: "Relay" },
			}),
		).toThrow(/Unknown event/);
	});
});
